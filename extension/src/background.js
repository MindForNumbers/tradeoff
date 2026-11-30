/*
 * TradeOff background service worker (MV3, module).
 *
 * Owns the single offscreen document (offscreen.html) that hosts the Opportunity
 * Cost Engine, so Gemini Nano stays warm across pages and tabs. Content scripts and
 * the overlay message the background; the background makes sure the offscreen
 * document exists and forwards the request to it with target: 'offscreen'.
 *
 * Sign-in (step 3.4): Firebase's Google popup can't open from an offscreen document,
 * so the overlay asks the background to open the hosted sign-in page (SIGN_IN_URL)
 * in a small window. After Google sign-in there, the page sends the Google ID token
 * to this extension (externally_connectable), and the offscreen document signs in to
 * Firebase with it. The Firebase session then lives in the offscreen document.
 *
 * Impulse score and Boss Mechanics (step 3.6): content scripts report impulse signals
 * (tradeoff:signal). The background keeps them per tab in chrome.storage.session, where
 * store pages can't read them, because only the background knows each sender's tab.
 * When the overlay asks (tradeoff:impulse), it scores this tab's visit, picks the
 * cooldown from Remote Config (via the offscreen document), and stores the result per tab
 * and checkout, so a refresh or a reopened overlay gets the same cooldown end time.
 * None of this is sent to Firestore or the cloud.
 *
 * Toolbar popup (step 3.7): tradeoff:status combines this tab's site (supported store?
 * paused?) with the offscreen document's engine and account status. "Pause TradeOff on
 * this site" is kept in chrome.storage.local (PAUSED_SITES_KEY); content scripts read it.
 * The site always comes from the active tab (activeTab, granted when the popup opens),
 * never from the message.
 *
 * Enabled sites (iteration R): besides the built-in stores (manifest content_scripts), the
 * user can enable TradeOff on any https site from the popup. The popup asks Chrome for that
 * one origin (optional_host_permissions); when it's granted, this worker registers the
 * content script there (chrome.scripting) and starts it in open tabs. The granted
 * permissions are the list of enabled sites. Messages from the overlay and content scripts
 * are only served for tabs on a built-in or enabled site, because the overlay page is
 * web-accessible on every https site.
 */
import { applyRules, matchRules } from '../../src/lib/coachRules.js';
import { nextCheckinTime } from '../../src/lib/checkin.js';
import {
  COOLDOWN_WINDOW_MS,
  WAITED_WINDOW_MS,
  computeImpulseScore,
  cooldownSeconds,
  impulseLevel,
  parseBossConfig,
} from '../../src/lib/impulseScore.js';
import {
  MAX_REASONS,
  MSG_BOSS_CONFIG,
  MSG_CONTEXT,
  MSG_CREDENTIAL,
  MSG_CONFIRM_DECISION,
  MSG_DECISION,
  MSG_DESCRIBE_URGENCY,
  MSG_DEVILS_ADVOCATE,
  MSG_GOAL_PREVIEW,
  MSG_RULES,
  MSG_CHECKIN_GET,
  MSG_CHECKIN_SETTINGS,
  DASHBOARD_URL,
  checkCheckinSettings,
  MSG_ORDER_CONFIRMED,
  MSG_DISABLE_SITE,
  MSG_IMPULSE,
  MSG_PAUSE_SITE,
  MSG_PICK_TOTAL,
  MSG_RUN,
  MSG_SET_TONE,
  MSG_SET_THEME,
  MSG_THEME_SETTINGS,
  MSG_DECISION_LOST,
  MSG_DECISION_STATUS,
  MSG_CHECKOUT_SKIPPED,
  MSG_DECISION_SETTLED,
  checkCheckoutSkipped,
  checkDecisionSettled,
  THEME_STORAGE_KEY,
  checkThemeRequest,
  checkThemeSettings,
  MSG_SIGNAL,
  MSG_SIGN_IN,
  MSG_SIGN_OUT,
  MSG_SITE_DISABLED,
  MSG_STATUS,
  MSG_ENGINE_STATUS,
  MSG_PING,
  DASHBOARD_ORIGINS,
  WELCOME_URL,
  MSG_AUTH_CHANGED,
  MSG_WARM,
  OFFSCREEN_PATH,
  OFFSCREEN_TARGET,
  OVERLAY_PATH,
  PAUSED_SITES_KEY,
  POPUP_PATH,
  SELECTED_GOAL_KEY,
  SIGN_IN_ORIGIN,
  SIGN_IN_URL,
  checkBareRequest,
  checkCredential,
  checkDecisionRecord,
  checkDescribeUrgency,
  checkDevilsAdvocateForward,
  parseRulesReply,
  checkOrderConfirmed,
  checkDisableSite,
  checkPauseRequest,
  checkPickTotal,
  checkRunPayload,
  checkSignal,
  checkToneRequest,
  formatRejection,
  parseEngineAccountStatus,
  serializeError,
} from './messages.js';
import { siteKey } from './engineStatus.js';
import {
  DECISION_LOG_KEY,
  addEntry,
  decisionOutcome,
  newEntryKey,
  publicEntry,
  settledOutcome,
  undeliveredFor,
  updateEntry,
} from './decisionOutcome.js';
import { enabledSitePageType, genericPageType, shopifyPageType } from './adapters.js';
import { canEnableUrl, enabledOriginsFrom, isBuiltInUrl, originFromPattern, originPattern, scriptIdFor } from './sites.js';
import { findStore, storeNameFor } from './stores.js';
import { VISIT_IDLE_MS, recordCheckout, recordHidden, recordPage, signalsFor } from './visit.js';

const LOG = '[TradeOff background]';

// No offscreen reason covers on-device AI directly. LOCAL_STORAGE is the closest:
// Firebase keeps Remote Config, App Check and Auth state in
// IndexedDB/localStorage, which a service worker can't provide for the Firebase web SDK.
const OFFSCREEN_REASONS = ['LOCAL_STORAGE'];
const OFFSCREEN_JUSTIFICATION =
  "Runs TradeOff's on-device AI (Gemini Nano) and Firebase (Auth, Firestore, Remote Config, App Check, " +
  'AI Logic) for the Opportunity Cost Engine, kept in one long-lived page so the model stays warm.';

const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
const popupUrl = chrome.runtime.getURL(POPUP_PATH);

/* ---------- the offscreen document ---------- */

let creating = null; // shared by concurrent ensureOffscreenDocument() calls

async function hasOffscreenDocument() {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl],
    });
    return contexts.length > 0;
  }
  return (await chrome.offscreen.hasDocument?.()) ?? false;
}

/** Creates offscreen.html if it doesn't exist yet. Safe to call concurrently. */
async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  if (!creating) {
    console.info(`${LOG} creating the offscreen document`);
    creating = chrome.offscreen
      .createDocument({
        url: OFFSCREEN_PATH,
        reasons: OFFSCREEN_REASONS,
        justification: OFFSCREEN_JUSTIFICATION,
      })
      .catch((err) => {
        // Another call (e.g. from a service worker restart) won the race: that's fine.
        if (/single offscreen document|already exists/i.test(String(err?.message))) return;
        throw err;
      })
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Sends a message to the offscreen document and returns its reply. Retries briefly
 * if the document was just created and its listener isn't registered yet.
 */
async function sendToOffscreen(message) {
  await ensureOffscreenDocument();
  for (let attempt = 0; ; attempt += 1) {
    try {
      const reply = await chrome.runtime.sendMessage({ ...message, target: OFFSCREEN_TARGET });
      if (reply === undefined) throw new Error('No reply from the offscreen document');
      return reply;
    } catch (err) {
      const notReady = /Receiving end does not exist|No reply from the offscreen document/i.test(String(err?.message));
      if (!notReady || attempt >= 4) throw err;
      await wait(100 * (attempt + 1));
      await ensureOffscreenDocument(); // it may have been closed in the meantime
    }
  }
}

/* ---------- senders ---------- */

const fromOurExtension = (sender) => sender.id === chrome.runtime.id;
// Content scripts run in a tab and report the page's URL, not an extension URL.
// The overlay is a web-accessible page with use_dynamic_url (so pages can't probe for TradeOff):
// in a store's tab it's served from chrome-extension://<a per-session id>/, not the extension's
// own id. Only this extension's pages and content scripts can send with sender.id === our id
// (fromOurExtension, checked first), so a chrome-extension: page with either host is ours.
const SESSION_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function ownExtensionPage(sender) {
  try {
    const url = new URL(sender.url);
    if (url.protocol !== 'chrome-extension:') return null;
    return url.host === chrome.runtime.id || SESSION_ID_RE.test(url.host) ? url : null;
  } catch {
    return null;
  }
}
const fromContentScript = (sender) => Boolean(sender.tab) && !String(sender.url ?? '').startsWith('chrome-extension:');
const fromOverlay = (sender) => ownExtensionPage(sender)?.pathname === `/${OVERLAY_PATH}`;
// The toolbar popup: our popup.html, not in a tab.
const fromPopup = (sender) => !sender.tab && sender.url === popupUrl;
const fromOffscreen = (sender) => !sender.tab && sender.url === offscreenUrl;

const pageHost = (sender) => {
  try {
    return new URL(sender.url).host;
  } catch {
    return 'unknown';
  }
};

/* ---------- the sign-in window ---------- */

const SIGN_IN_WINDOW_KEY = 'signInWindowId'; // chrome.storage.session: survives service worker restarts

/** Opens the hosted sign-in page in a small window, or focuses it if it's already open. */
async function openSignInWindow() {
  const { [SIGN_IN_WINDOW_KEY]: existingId } = await chrome.storage.session.get(SIGN_IN_WINDOW_KEY);
  if (typeof existingId === 'number') {
    try {
      await chrome.windows.update(existingId, { focused: true });
      return { opened: false, focused: true };
    } catch {
      // It was closed: open a new one.
    }
  }
  const win = await chrome.windows.create({ url: SIGN_IN_URL, type: 'popup', width: 480, height: 640, focused: true });
  await chrome.storage.session.set({ [SIGN_IN_WINDOW_KEY]: win.id });
  console.info(`${LOG} opened the sign-in window`);
  return { opened: true, focused: true };
}

/** After a successful sign-in, close the window we opened (a tab the user opened stays). */
async function closeSignInWindow(sender) {
  const { [SIGN_IN_WINDOW_KEY]: id } = await chrome.storage.session.get(SIGN_IN_WINDOW_KEY);
  if (typeof id !== 'number' || sender.tab?.windowId !== id) return;
  await chrome.storage.session.remove(SIGN_IN_WINDOW_KEY);
  setTimeout(() => chrome.windows.remove(id).catch(() => {}), 1500); // let the page show "Signed in"
}

/* ---------- impulse signals and Boss Mechanics ---------- */

const visitKey = (tabId) => `visit:${tabId}`; // chrome.storage.session
const assessKey = (tabId) => `assess:${tabId}`; // chrome.storage.session: { [checkoutKey]: assessment }
const SAVED_KEY = 'savedCheckouts'; // chrome.storage.local: { [checkoutKey]: savedAt }, device only
const ASSESSMENT_TTL_MS = VISIT_IDLE_MS; // after this, reopening the checkout scores it again
const MAX_ASSESSMENTS_PER_TAB = 20;
const MAX_SAVED_CHECKOUTS = 200;
const BOSS_CONFIG_TIMEOUT_MS = 1500;

const senderTabId = (sender) => (Number.isInteger(sender.tab?.id) && sender.tab.id >= 0 ? sender.tab.id : null);

/**
 * The store and page type for a content script's page, from its URL (never from the message):
 * a built-in store, or a site the user enabled (its host is the store id).
 */
async function storePage(sender) {
  let url;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  const store = findStore(url);
  if (store) {
    const type = store.pageType(url);
    return { storeId: store.id, pageType: type === 'product' || type === 'checkout' ? type : 'other' };
  }
  if (!(await isEnabledOrigin(url.origin))) return null;
  return { storeId: url.host, pageType: enabledSitePageType(url) };
}

/**
 * The store name for a content script on an order confirmation page, or null if the sender's
 * page isn't one (by its URL: a built-in store's confirmation page, or Shopify's thank-you /
 * order status page on an enabled site). The site itself is checked by the onSite gate.
 */
function confirmationStore(sender) {
  let url;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  const store = findStore(url);
  const isConfirmation = store
    ? store.pageType(url) === 'confirmation'
    : shopifyPageType(url) === 'confirmation' || genericPageType(url) === 'confirmation';
  return isConfirmation ? storeNameFor(url) : null;
}

// Runs one task at a time per key, in arrival order, so a checkout signal is stored
// before the overlay (which loads after it) asks for the score.
const queues = new Map();
function serially(key, task) {
  const next = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(task);
  queues.set(key, next);
  next
    .catch(() => {})
    .finally(() => {
      if (queues.get(key) === next) queues.delete(key);
    });
  return next;
}

/** A short, one-way id for a checkout (store, total and items), so no cart text is stored. */
async function checkoutKeyFor(storeId, total, item) {
  const text = `${storeId}|${Math.round(total * 100)}|${item.replace(/\s+/g, ' ').trim().toLowerCase()}`;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function getOne(area, key, fallback) {
  const { [key]: value } = await chrome.storage[area].get(key);
  return value ?? fallback;
}

/** Remembers "Wait 24 hours" on this checkout (local only), for the return-within-cooldown signal. */
function rememberSave(checkoutKey, now) {
  return serially(SAVED_KEY, async () => {
    const saved = await getOne('local', SAVED_KEY, {});
    const kept = Object.entries(saved)
      .filter(([, at]) => typeof at === 'number' && now - at < WAITED_WINDOW_MS)
      .sort((a, b) => b[1] - a[1])
      .slice(0, MAX_SAVED_CHECKOUTS - 1);
    await chrome.storage.local.set({ [SAVED_KEY]: { ...Object.fromEntries(kept), [checkoutKey]: now } });
  });
}

async function savedAtFor(checkoutKey, now) {
  const at = (await getOne('local', SAVED_KEY, {}))[checkoutKey];
  return typeof at === 'number' && at <= now && now - at < WAITED_WINDOW_MS ? at : null;
}

async function handleSignal(tabId, page, signal) {
  return serially(tabId, async () => {
    const now = Date.now();
    const key = visitKey(tabId);
    const visit = await getOne('session', key, null);
    let next = visit;
    if (signal.signal === 'page') {
      next = recordPage(visit, { storeId: page.storeId, pageType: page.pageType, arrival: signal.arrival, now });
    } else if (signal.signal === 'checkout') {
      const checkoutKey = await checkoutKeyFor(page.storeId, signal.total, signal.item);
      next = recordCheckout(visit, { storeId: page.storeId, key: checkoutKey, now });
    } else if (signal.signal === 'hidden') {
      next = recordHidden(visit, { storeId: page.storeId, now });
    } else if (signal.signal === 'saved') {
      if (!visit?.checkoutKey) return { recorded: false };
      await rememberSave(visit.checkoutKey, now);
      return { recorded: true };
    }
    if (next !== visit) await chrome.storage.session.set({ [key]: next });
    return { recorded: next !== visit };
  });
}

/** Remote Config thresholds and cooldowns from the offscreen document; code defaults if slow or failing. */
async function loadBossConfig() {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), BOSS_CONFIG_TIMEOUT_MS);
  });
  try {
    const reply = await Promise.race([sendToOffscreen({ type: MSG_BOSS_CONFIG }), timeout]);
    if (!reply) console.info(`${LOG} Boss config is slow; using the code defaults`);
    return parseBossConfig(reply?.ok ? reply.result : null);
  } catch (err) {
    console.info(`${LOG} Boss config unavailable; using the code defaults`, err?.message ?? err);
    return parseBossConfig(null);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The user's Coach rules (I4b) from the offscreen document, kept current there by a watcher.
 * Null when it's slow or failing: a stored cooldown is then kept as it is, and a new one gets no
 * rules (they only ever add friction, so leaving them out never blocks).
 */
async function loadRules() {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), BOSS_CONFIG_TIMEOUT_MS);
  });
  try {
    const reply = await Promise.race([sendToOffscreen({ type: MSG_RULES }), timeout]);
    return reply?.ok ? parseRulesReply(reply.result) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Unpacked (development) installs also get the full signal breakdown, for the console.
let devInstall = null;
function isDevelopmentInstall() {
  devInstall ??= Promise.resolve()
    .then(() => chrome.management?.getSelf?.())
    .then((self) => self?.installType === 'development')
    .catch(() => false);
  return devInstall;
}

/**
 * The impulse score and Buy anyway cooldown for the checkout shown in this tab.
 * The first answer for a tab and checkout is stored, so refreshing the page or
 * reopening the overlay returns the same cooldown end time instead of a new one.
 */
async function handleImpulse(tabId, tabUrl = '') {
  const dev = await isDevelopmentInstall();
  return serially(tabId, async () => {
    const now = Date.now();
    const visit = await getOne('session', visitKey(tabId), null);
    const checkoutKey = visit?.checkoutKey ?? null;
    const stored = await getOne('session', assessKey(tabId), {});
    let assessment = checkoutKey ? stored[checkoutKey] : null;

    // Coach rules that apply to this checkout right now. Checked on every request, so a rule that
    // was applied, switched or started to match since the cooldown was stored (the same checkout
    // visited again within 30 minutes) is never missed.
    // Both in parallel, so the answer comes well within the overlay's 4 seconds.
    const [coach, config] = await Promise.all([loadRules(), loadBossConfig()]);
    let store = '';
    try {
      store = storeNameFor(new URL(tabUrl)) ?? '';
    } catch {
      // no tab URL: store rules don't apply
    }
    const matched = coach
      ? matchRules(coach.rules, { now: new Date(now), arrival: visit?.arrival ?? {}, store, todayConfirmedTotal: coach.todayConfirmedTotal })
      : null;
    const rulesKey = matched ? matched.map((m) => `${m.rule.id}:${m.kind}:${m.seconds}`).join(',') : null;
    // The stored cooldown is reused (a refresh doesn't reset it) only while the matching rules are
    // the same. When they changed, the checkout is scored again from now. Rules unknown (the
    // offscreen document is slow): keep the stored cooldown as it is.
    const reused = Boolean(
      assessment &&
        now - assessment.assessedAt < ASSESSMENT_TTL_MS &&
        assessment.assessedAt <= now &&
        (rulesKey === null || assessment.rulesKey === rulesKey)
    );

    if (!reused) {
      const savedAt = checkoutKey ? await savedAtFor(checkoutKey, now) : null;
      const signals = signalsFor(visit, { now, localHour: new Date(now).getHours(), savedAt });
      const { score, reasons, breakdown } = computeImpulseScore(signals);
      const level = impulseLevel(score, config);
      // Coach rules add to the Boss Mechanics cooldown (never lower it; Save is never locked).
      const { seconds, applied } = applyRules(cooldownSeconds(level, config), matched ?? [], config.maxCooldownSeconds);
      assessment = {
        score,
        level,
        reasons: reasons.slice(0, MAX_REASONS).map(({ label, points }) => ({ label, points })),
        cooldownSeconds: seconds,
        cooldownEndsAt: seconds > 0 ? now + seconds * 1000 : 0,
        rules: applied,
        rulesKey: rulesKey ?? '',
        assessedAt: now,
        debug: { signals, breakdown, config, savedWithin24h: savedAt !== null && now - savedAt < COOLDOWN_WINDOW_MS },
      };
      if (checkoutKey) {
        const kept = Object.entries(stored)
          .filter(([key, a]) => key !== checkoutKey && now - a?.assessedAt < ASSESSMENT_TTL_MS)
          .slice(-(MAX_ASSESSMENTS_PER_TAB - 1));
        await chrome.storage.session.set({
          [assessKey(tabId)]: { ...Object.fromEntries(kept), [checkoutKey]: assessment },
        });
      }
    }

    const { debug, assessedAt, rulesKey: _key, ...answer } = assessment; // eslint-disable-line no-unused-vars
    if (dev) {
      console.info(`${LOG} impulse ${answer.score} (${answer.level})${reused ? ', stored earlier' : ''}`, debug);
      return { ...answer, debug: { ...debug, assessedAt, reused } };
    }
    return answer;
  });
}

// Forget a tab's signals and cooldowns when it closes (session storage also clears on quit).
chrome.tabs?.onRemoved?.addListener((tabId) => {
  chrome.storage.session.remove([visitKey(tabId), assessKey(tabId)]).catch(() => {});
});

/* ---------- enabled sites ---------- */

let enabledCache = null; // Promise<string[]> of origins; reset when permissions change

/** Sites the user enabled: explicitly granted https origins (not wildcards, not built-in stores). */
function enabledOrigins() {
  enabledCache ??= chrome.permissions
    .getAll()
    .then(({ origins }) => enabledOriginsFrom(origins))
    .catch(() => []);
  return enabledCache;
}

async function isEnabledOrigin(origin) {
  return (await enabledOrigins()).includes(origin);
}

/** True if a tab's page is a built-in store or a site the user enabled. */
async function siteAllowed(pageUrl) {
  let url;
  try {
    url = new URL(pageUrl);
  } catch {
    return false;
  }
  if (isBuiltInUrl(url)) return true;
  return url.protocol === 'https:' && isEnabledOrigin(url.origin);
}

/** Registers the content script on an enabled site and starts it in that site's open tabs. */
async function registerSite(origin) {
  const id = scriptIdFor(new URL(origin).host);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] }).catch(() => []);
  if (existing.length === 0) {
    await chrome.scripting.registerContentScripts([
      { id, matches: [originPattern(origin)], js: ['content.js'], runAt: 'document_idle', persistAcrossSessions: true },
    ]);
    console.info(`${LOG} enabled on ${origin}`);
  }
  // No reload needed: start it in tabs already open there (it runs once per page).
  const tabs = await chrome.tabs.query({ url: originPattern(origin) }).catch(() => []);
  for (const tab of tabs) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] }).catch(() => {});
  }
}

async function unregisterSite(host) {
  await chrome.scripting.unregisterContentScripts({ ids: [scriptIdFor(host)] }).catch(() => {});
}

/** Makes the registered scripts match the granted sites (after an update or a browser restart). */
async function reconcileSites() {
  enabledCache = null;
  const origins = await enabledOrigins();
  const registered = await chrome.scripting.getRegisteredContentScripts().catch(() => []);
  const wanted = new Set(origins.map((o) => scriptIdFor(new URL(o).host)));
  for (const script of registered) {
    if (script.id.startsWith('site-') && !wanted.has(script.id)) await unregisterSite(script.id.slice(5));
  }
  for (const origin of origins) await registerSite(origin).catch((err) => console.warn(`${LOG} couldn't enable ${origin}`, err?.message));
}

chrome.permissions?.onAdded?.addListener(({ origins = [] }) => {
  enabledCache = null;
  for (const origin of enabledOriginsFrom(origins)) {
    registerSite(origin).catch((err) => console.warn(`${LOG} couldn't enable ${origin}`, err?.message));
  }
});
chrome.permissions?.onRemoved?.addListener(({ origins = [] }) => {
  enabledCache = null;
  for (const pattern of origins) {
    const origin = originFromPattern(pattern);
    if (origin) unregisterSite(new URL(origin).host);
  }
});
chrome.runtime.onStartup?.addListener(() => reconcileSites().catch(() => {}));
chrome.runtime.onInstalled?.addListener(() => reconcileSites().catch(() => {}));

/* ---------- the weekly check-in reminder (I5) ---------- */

export const CHECKIN_ALARM = 'tradeoff-checkin';
// The check-in setting last scheduled (chrome.storage.local, this device only): { day, time, enabled }.
const CHECKIN_KEY = 'checkinSchedule';

/**
 * Sets a ONE-SHOT alarm for the next check-in (users/{uid}.checkin, applied from the agent's
 * card), or clears it when there's none or it's switched off. Each time it fires, the next one is
 * worked out again with nextCheckinTime, in local time, so a daylight saving change never moves
 * it (a weekly periodInMinutes would drift by an hour). Returns { scheduled, when }.
 */
async function scheduleCheckin(checkin, after = new Date()) {
  if (!chrome.alarms) return { scheduled: false };
  if (!checkin?.enabled) {
    await chrome.alarms.clear(CHECKIN_ALARM);
    await chrome.storage.local.remove(CHECKIN_KEY);
    return { scheduled: false };
  }
  const when = nextCheckinTime(checkin, after);
  await chrome.alarms.create(CHECKIN_ALARM, { when });
  await chrome.storage.local.set({ [CHECKIN_KEY]: checkin });
  console.info(`${LOG} weekly check-in set for ${new Date(when).toString()}`);
  return { scheduled: true, when };
}

/**
 * Alarms may not survive a browser restart or an extension update: ask the offscreen document
 * for the setting again (at startup and after install or update).
 */
async function syncCheckin() {
  const reply = await sendToOffscreen({ type: MSG_CHECKIN_GET });
  const checked = reply?.ok ? checkCheckinSettings({ checkin: reply.result?.checkin ?? null }) : null;
  if (checked?.ok) await scheduleCheckin(checked.value.checkin);
}
chrome.runtime.onStartup?.addListener(() => syncCheckin().catch(() => {}));
chrome.runtime.onInstalled?.addListener(() => syncCheckin().catch(() => {}));

// First install (not updates or reloads): open the dashboard's welcome page once.
chrome.runtime.onInstalled?.addListener(({ reason } = {}) => {
  if (reason === 'install') chrome.tabs.create({ url: WELCOME_URL }).catch(() => {});
});

chrome.alarms?.onAlarm.addListener((alarm) => {
  if (alarm.name !== CHECKIN_ALARM) return;
  // The next one, from the setting it was scheduled with (a minute on, so it's never this one again).
  getOne('local', CHECKIN_KEY, null)
    .then((stored) => {
      const checked = checkCheckinSettings({ checkin: stored });
      if (!checked.ok || !checked.value.checkin) return null;
      return scheduleCheckin(checked.value.checkin, new Date(Math.max(Date.now(), alarm.scheduledTime ?? 0) + 60_000));
    })
    .catch(() => {});
  chrome.notifications?.create(CHECKIN_ALARM, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title: 'Your weekly TradeOff check-in',
    message: 'See this week’s win and one idea for next week.',
    priority: 0,
  });
});

// The notification opens the dashboard's agent (Ask TradeOff).
chrome.notifications?.onClicked.addListener((id) => {
  if (id !== CHECKIN_ALARM) return;
  chrome.notifications.clear(id);
  chrome.tabs.create({ url: `${DASHBOARD_URL.replace(/#.*$/, '')}#ask` });
});

/** Turns TradeOff off on a site the user enabled (popup "Remove"). */
async function handleDisableSite({ host }) {
  const origin = `https://${host}`;
  if (!(await isEnabledOrigin(origin))) {
    throw Object.assign(new Error('TradeOff isn’t enabled on that site.'), { name: 'NotEnabled' });
  }
  // Tell open tabs first (no permission is needed for that, but finding them is).
  const tabs = await chrome.tabs.query({ url: originPattern(origin) }).catch(() => []);
  for (const tab of tabs) chrome.tabs.sendMessage(tab.id, { type: MSG_SITE_DISABLED }).catch(() => {});
  await unregisterSite(host);
  await chrome.permissions.remove({ origins: [originPattern(origin)] });
  enabledCache = null;
  await serially(PAUSED_SITES_KEY, async () => {
    const paused = { ...(await getOne('local', PAUSED_SITES_KEY, {})) };
    delete paused[host];
    await chrome.storage.local.set({ [PAUSED_SITES_KEY]: paused });
  });
  console.info(`${LOG} disabled on ${origin}`);
  return { host, enabled: false };
}

/* ---------- toolbar popup ---------- */

const STATUS_TIMEOUT_MS = 6000;

const NO_SITE = { host: null, origin: null, supported: false, builtIn: false, enabled: false, canEnable: false, paused: false };

/** The active tab's site (see parseStatus). host is null for chrome:// pages and the like. */
async function activeSite() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const host = siteKey(tab?.url ?? '');
  if (!host) return NO_SITE;
  const url = new URL(tab.url);
  const builtIn = isBuiltInUrl(url);
  const enabled = !builtIn && url.protocol === 'https:' && (await isEnabledOrigin(url.origin));
  const paused = Boolean((await getOne('local', PAUSED_SITES_KEY, {}))[host]);
  return {
    host,
    origin: url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null,
    supported: builtIn || enabled,
    builtIn,
    enabled,
    canEnable: !builtIn && !enabled && canEnableUrl(url),
    paused,
  };
}

/** The enabled sites for the popup's list. */
async function enabledSiteList() {
  const paused = await getOne('local', PAUSED_SITES_KEY, {});
  return (await enabledOrigins()).map((origin) => {
    const host = new URL(origin).host;
    return { host, paused: paused[host] === true };
  });
}

/*
 * The popup's account part (saves, streak, goals count, tone) costs Firestore reads, so it's
 * kept for 5 minutes in chrome.storage.session (this browser session only, never on disk).
 * While it's fresh, the offscreen document is asked only for the engine state and whether
 * someone is signed in. Cleared on sign-in or sign-out, a tone change, and every new decision
 * or order confirmation.
 */
const POPUP_CACHE_KEY = 'popupAccount';
export const POPUP_CACHE_MS = 5 * 60 * 1000;
const clearPopupCache = () => chrome.storage.session.remove(POPUP_CACHE_KEY).catch(() => {});

/** Asks the offscreen document, with the status timeout. null if it didn't answer. */
async function askOffscreenForStatus(type) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), STATUS_TIMEOUT_MS);
  });
  return Promise.race([sendToOffscreen({ type }), timeout])
    .catch((err) => {
      console.warn(`${LOG} status: the offscreen document didn't answer`, err?.message ?? err);
      return null;
    })
    .finally(() => clearTimeout(timer));
}

/** The engine and account parts: from the cache plus the engine, or read in full (then cached). */
async function engineAndAccount() {
  const cached = await getOne('session', POPUP_CACHE_KEY, null);
  const fresh = cached && typeof cached.at === 'number' && Date.now() - cached.at < POPUP_CACHE_MS && cached.account?.signedIn === true;
  if (fresh) {
    const reply = await askOffscreenForStatus(MSG_ENGINE_STATUS);
    // { engine, account: { signedIn, defaultTone } }: checked as a signed-out reply, plus the flag.
    const signedIn = reply?.ok ? reply.result?.account?.signedIn : undefined;
    const quick =
      typeof signedIn === 'boolean'
        ? parseEngineAccountStatus({ engine: reply.result.engine, account: { signedIn: false, defaultTone: reply.result.account.defaultTone } })
        : null;
    if (quick && !signedIn) {
      await clearPopupCache(); // signed out since: nothing to keep
      return quick;
    }
    if (quick) return { engine: quick.engine, account: { ...cached.account, defaultTone: quick.account.defaultTone } };
    // No usable answer: fall through and ask in full.
  }
  const reply = await askOffscreenForStatus(MSG_STATUS);
  const rest = reply?.ok ? parseEngineAccountStatus(reply.result) : null;
  if (!rest && reply) console.warn(`${LOG} status: unexpected reply from the offscreen document`, reply?.error);
  if (rest?.account.signedIn) await chrome.storage.session.set({ [POPUP_CACHE_KEY]: { at: Date.now(), account: rest.account } });
  return rest;
}

/** Sign-in, engine, saves and tone from the offscreen document (or the cache), plus this tab's site. */
async function handleStatus() {
  const [site, sites, rest, log] = await Promise.all([activeSite(), enabledSiteList(), engineAndAccount(), readDecisionLog()]);
  return { site, sites, decisions: log.map(publicEntry), ...(rest ?? { engine: null, account: null }) };
}

// What changes the popup's account part: the cache is cleared when one of these is accepted.
const CLEARS_POPUP_CACHE = new Set([MSG_DECISION, MSG_ORDER_CONFIRMED, MSG_SET_TONE, MSG_SIGN_OUT]);

/** Pauses or resumes TradeOff on the active tab's site (built-in or enabled sites only). */
async function handlePauseSite({ paused }) {
  const site = await activeSite();
  if (!site.host || !site.supported) {
    throw Object.assign(new Error('TradeOff doesn’t run on this site.'), { name: 'UnsupportedSite' });
  }
  await serially(PAUSED_SITES_KEY, async () => {
    const sites = { ...(await getOne('local', PAUSED_SITES_KEY, {})) };
    if (paused) sites[site.host] = true;
    else delete sites[site.host];
    await chrome.storage.local.set({ [PAUSED_SITES_KEY]: sites });
  });
  console.info(`${LOG} TradeOff ${paused ? 'paused' : 'resumed'} on ${site.host}`);
  return { ...site, paused };
}

/* ---------- what became of each decision (store-page toast, popup) ---------- */

/*
 * The last 5 decisions and skipped checkouts (decisionOutcome.js), in chrome.storage.session:
 * this browser session only, never on disk, and no amounts or names. Each outcome is also sent
 * to the tab it was made in, for the store-page toast; a tab that was navigating gets it from
 * its next page (tradeoff:decision-status from the content script).
 */
const readDecisionLog = () => getOne('session', DECISION_LOG_KEY, []);
const changeDecisionLog = (change) =>
  serially(DECISION_LOG_KEY, async () => {
    const next = change(await readDecisionLog());
    await chrome.storage.session.set({ [DECISION_LOG_KEY]: next });
    return next;
  });

/** Adds an entry; returns its key. */
async function logDecisionEntry({ kind, status, reason = null, tabId = null }) {
  const key = newEntryKey();
  await changeDecisionLog((log) => addEntry(log, { key, at: Date.now(), kind, status, reason, tabId, id: null, delivered: false }));
  return key;
}

/** Sends entry `key` to its tab (top frame) if it can; remembers whether it arrived. */
async function notifyTab(key) {
  const entry = (await readDecisionLog()).find((e) => e.key === key);
  if (!entry || entry.tabId === null) return;
  try {
    await chrome.tabs.sendMessage(entry.tabId, { type: MSG_DECISION_STATUS, entry: publicEntry(entry) }, { frameId: 0 });
    await changeDecisionLog((log) => updateEntry(log, key, { delivered: true }));
  } catch {
    // the tab is navigating (or closed): its next page asks for it
  }
}

/** tradeoff:decision from the overlay: saved by the offscreen document; the outcome is shown. */
async function handleDecision(payload, sender) {
  const key = await logDecisionEntry({ kind: payload.decision, status: 'pending', tabId: senderTabId(sender) });
  let reply = null;
  let sendError = null;
  try {
    reply = await sendToOffscreen({ type: MSG_DECISION, payload });
  } catch (err) {
    sendError = err;
    console.warn(`${LOG} ${MSG_DECISION} failed`, err);
    decisionLost(`couldn't reach the offscreen document (${String(err?.name ?? 'Error').slice(0, 60)})`);
  }
  const { status, reason, id } = decisionOutcome(reply, sendError);
  await changeDecisionLog((log) => updateEntry(log, key, { status, reason, id }));
  await notifyTab(key);
  if (sendError) throw sendError;
  return reply.ok ? reply.result : Promise.reject(Object.assign(new Error(reply.error?.message ?? 'not saved'), { name: reply.error?.name ?? 'Error' }));
}

/** A decision the background rejected: shown as "Not saved: rejected by checks". */
async function logRejectedDecision(message, sender) {
  const kind = message?.payload?.decision === 'saved' || message?.payload?.decision === 'continued' ? message.payload.decision : 'unknown';
  const key = await logDecisionEntry({ kind, status: 'not-saved', reason: 'checks', tabId: senderTabId(sender) });
  await notifyTab(key);
}

/** A queued write ended (offscreen): the entry with that document id is updated and re-sent. */
async function handleDecisionSettled({ id, saved, code }) {
  const entry = (await readDecisionLog()).find((e) => e.id === id);
  if (!entry) return { updated: false };
  await changeDecisionLog((log) => updateEntry(log, entry.key, { ...settledOutcome({ saved, code }), delivered: false }));
  await notifyTab(entry.key);
  return { updated: true };
}

/** This tab's outcomes it missed while navigating (marked as delivered now). */
async function handleDecisionStatusRequest(tabId) {
  const missed = undeliveredFor(await readDecisionLog(), tabId);
  if (missed.length) {
    const keys = new Set(missed.map((e) => e.key));
    await changeDecisionLog((log) => log.map((e) => (keys.has(e.key) ? { ...e, delivered: true, repeated: true } : e)));
  }
  return { entries: missed.map(publicEntry) };
}

/* ---------- routing ---------- */

/** What kind of extension context sent a message (for rejection logs: no URLs or ids). */
export function describeSender(sender) {
  if (fromOverlay(sender)) return 'the overlay';
  if (fromPopup(sender)) return 'the popup';
  if (!sender.tab && sender.url === offscreenUrl) return 'the offscreen document';
  if (fromContentScript(sender)) return 'a content script';
  if (sender.tab && String(sender.url ?? '').startsWith('chrome-extension:')) return 'an extension page in a tab';
  return 'an unknown context';
}

/** The hover goal bar: the offscreen document's preview for the goal picked in the overlay. */
async function handleGoalPreview() {
  const stored = await getOne('local', SELECTED_GOAL_KEY, null);
  const reply = await sendToOffscreen({ type: MSG_GOAL_PREVIEW, selectedGoalId: typeof stored === 'string' && stored.length <= 200 && stored ? stored : null });
  if (!reply?.ok) throw Object.assign(new Error(reply?.error?.message ?? 'no goal preview'), { name: reply?.error?.name ?? 'Error' });
  return reply.result;
}

/** Marks an action as allowed only for tabs on a built-in or enabled site (checked in the listener). */
const onSite = (action) => ({ ...action, site: true });

const wrongSender = (expected, sender) => ({
  reject: { field: 'sender', reason: `expected ${expected}, got ${describeSender(sender)}` },
});
// A check*() result: forward or handle its clean value, or reject with its field and reason.
const orReject = (result, onPass) => (result.ok ? onPass(result.value) : { reject: result });

/**
 * Each route checks who sent the message and returns one of
 *   { forward: message }                to send to the offscreen document
 *   { handle: () => Promise<result> }   to answer here
 *   { reject: { field, reason } }       which check failed (logged; values are never logged)
 */
const ROUTES = {
  [MSG_WARM]: (message, sender) =>
    fromContentScript(sender)
      ? onSite({ forward: { type: MSG_WARM, meta: { from: pageHost(sender) } } })
      : wrongSender('a content script', sender),
  [MSG_RUN]: (message, sender) =>
    fromOverlay(sender)
      ? orReject(checkRunPayload(message.payload), (payload) => onSite({ forward: { type: MSG_RUN, payload } }))
      : wrongSender('the overlay', sender),
  [MSG_CONTEXT]: (message, sender) =>
    fromOverlay(sender) ? onSite({ forward: { type: MSG_CONTEXT } }) : wrongSender('the overlay', sender),
  [MSG_SIGN_OUT]: (message, sender) => {
    if (fromPopup(sender)) return { forward: { type: MSG_SIGN_OUT } };
    return fromOverlay(sender) ? onSite({ forward: { type: MSG_SIGN_OUT } }) : wrongSender('the overlay or popup', sender);
  },
  [MSG_SIGN_IN]: (message, sender) => {
    if (fromPopup(sender)) return { handle: openSignInWindow };
    return fromOverlay(sender) ? onSite({ handle: openSignInWindow }) : wrongSender('the overlay or popup', sender);
  },
  [MSG_DISABLE_SITE]: (message, sender) =>
    fromPopup(sender)
      ? orReject(checkDisableSite(message), (request) => ({ handle: () => handleDisableSite(request) }))
      : wrongSender('the popup', sender),
  [MSG_PICK_TOTAL]: (message, sender) =>
    fromContentScript(sender)
      ? orReject(checkPickTotal(message), (request) => onSite({ forward: { type: MSG_PICK_TOTAL, ...request } }))
      : wrongSender('a content script', sender),
  // Hover goal bar: no fields come in (no page data, no price); the reply is the selected goal.
  [MSG_GOAL_PREVIEW]: (message, sender) =>
    fromContentScript(sender)
      ? orReject(checkBareRequest(message, MSG_GOAL_PREVIEW), () => onSite({ handle: handleGoalPreview }))
      : wrongSender('a content script', sender),
  // Urgency snippets: described by Gemini Nano on this device only (never the cloud).
  [MSG_DESCRIBE_URGENCY]: (message, sender) =>
    fromContentScript(sender)
      ? orReject(checkDescribeUrgency(message), ({ candidates }) => onSite({ forward: { type: MSG_DESCRIBE_URGENCY, candidates } }))
      : wrongSender('a content script', sender),
  [MSG_STATUS]: (message, sender) =>
    fromPopup(sender)
      ? orReject(checkBareRequest(message, MSG_STATUS), () => ({ handle: handleStatus }))
      : wrongSender('the popup', sender),
  [MSG_SET_TONE]: (message, sender) =>
    fromPopup(sender)
      ? orReject(checkToneRequest(message), (request) => ({ forward: { type: MSG_SET_TONE, ...request } }))
      : wrongSender('the popup', sender),
  [MSG_PAUSE_SITE]: (message, sender) =>
    fromPopup(sender)
      ? orReject(checkPauseRequest(message), (request) => ({ handle: () => handlePauseSite(request) }))
      : wrongSender('the popup', sender),
  [MSG_DECISION]: (message, sender) =>
    fromOverlay(sender)
      ? orReject(checkDecisionRecord(message.payload), (payload) => onSite({ handle: () => handleDecision(payload, sender) }))
      : wrongSender('the overlay', sender),
  // A Place order click went through without the overlay: logged for the popup.
  [MSG_CHECKOUT_SKIPPED]: (message, sender) =>
    fromContentScript(sender)
      ? orReject(checkCheckoutSkipped(message), ({ reason }) =>
          onSite({ handle: () => logDecisionEntry({ kind: 'skipped', status: 'skipped', reason, tabId: senderTabId(sender) }).then(() => ({ logged: true })) })
        )
      : wrongSender('a content script', sender),
  // A new page in a tab asks for the decision status it missed while the tab was navigating.
  [MSG_DECISION_STATUS]: (message, sender) => {
    if (!fromContentScript(sender)) return wrongSender('a content script', sender);
    const tabId = senderTabId(sender);
    if (tabId === null) return { reject: { field: 'sender.tab', reason: 'no tab id' } };
    return orReject(checkBareRequest(message, MSG_DECISION_STATUS), () => onSite({ handle: () => handleDecisionStatusRequest(tabId) }));
  },
  [MSG_DECISION_SETTLED]: (message, sender) =>
    fromOffscreen(sender)
      ? orReject(checkDecisionSettled(message), (settled) => ({ handle: () => handleDecisionSettled(settled) }))
      : wrongSender('the offscreen document', sender),
  [MSG_ORDER_CONFIRMED]: (message, sender) => {
    if (!fromContentScript(sender)) return wrongSender('a content script', sender);
    const store = confirmationStore(sender);
    if (!store) return { reject: { field: 'sender.url', reason: 'not an order confirmation page' } };
    return orReject(checkOrderConfirmed(message), ({ total }) =>
      onSite({ forward: { type: MSG_CONFIRM_DECISION, store, total } })
    );
  },
  // The devil's advocate line (I4b): no fields; the store comes from the tab, not the message.
  [MSG_DEVILS_ADVOCATE]: (message, sender) => {
    if (!fromOverlay(sender)) return wrongSender('the overlay', sender);
    const bare = checkBareRequest(message, MSG_DEVILS_ADVOCATE);
    if (!bare.ok) return { reject: bare };
    let store;
    try {
      store = storeNameFor(new URL(sender.tab?.url ?? '')) ?? '';
    } catch {
      return { reject: { field: 'sender.tab', reason: 'no tab URL' } };
    }
    return orReject(checkDevilsAdvocateForward({ store }), (request) => onSite({ forward: { type: MSG_DEVILS_ADVOCATE, ...request } }));
  },
  // Light / dark: the popup already stored it on this device; save it to users/{uid}.theme too
  // (signed out, the offscreen document answers { saved: false }).
  [MSG_SET_THEME]: (message, sender) =>
    fromPopup(sender)
      ? orReject(checkThemeRequest(message), ({ theme }) => ({ forward: { type: MSG_SET_THEME, theme } }))
      : wrongSender('the popup', sender),
  // The offscreen document saw users/{uid}.theme change (the dashboard, another device): keep the
  // copy on this device current; the popup, the overlay and the store-page widgets follow it.
  [MSG_THEME_SETTINGS]: (message, sender) =>
    fromOffscreen(sender)
      ? orReject(checkThemeSettings(message), ({ theme }) => ({ handle: () => storeTheme(theme) }))
      : wrongSender('the offscreen document', sender),
  // The offscreen document saw the weekly check-in change (I5): set or clear the alarm.
  [MSG_CHECKIN_SETTINGS]: (message, sender) =>
    fromOffscreen(sender)
      ? orReject(checkCheckinSettings(message), ({ checkin }) => ({ handle: () => scheduleCheckin(checkin) }))
      : wrongSender('the offscreen document', sender),
  [MSG_SIGNAL]: (message, sender) => {
    if (!fromContentScript(sender)) return wrongSender('a content script', sender);
    const tabId = senderTabId(sender);
    if (tabId === null) return { reject: { field: 'sender.tab', reason: 'no tab id' } };
    return orReject(checkSignal(message), (signal) =>
      onSite({
        handle: async () => {
          const page = await storePage(sender);
          if (!page) throw Object.assign(new Error('sender.url: not a supported store page'), { name: 'InvalidMessage' });
          return handleSignal(tabId, page, signal);
        },
      })
    );
  },
  [MSG_IMPULSE]: (message, sender) => {
    if (!fromOverlay(sender)) return wrongSender('the overlay', sender);
    const tabId = senderTabId(sender);
    return tabId !== null
      ? onSite({ handle: () => handleImpulse(tabId, sender.tab?.url ?? '') })
      : { reject: { field: 'sender.tab', reason: 'no tab id' } };
  },
};

/** Stores the synced theme on this device (only when it changed, so there's no write loop). */
async function storeTheme(theme) {
  const current = (await chrome.storage.local.get(THEME_STORAGE_KEY))?.[THEME_STORAGE_KEY];
  if (current !== theme) await chrome.storage.local.set({ [THEME_STORAGE_KEY]: theme });
  return { theme };
}

/** Picks the route's action. Never throws: a check that throws becomes a rejection. */
export function routeMessage(message, sender) {
  const route = Object.hasOwn(ROUTES, message.type) ? ROUTES[message.type] : null;
  if (!route) return { reject: { field: 'type', reason: 'not a message the background handles' } };
  try {
    return route(message, sender);
  } catch (err) {
    return { reject: { field: 'check', reason: `a check threw ${String(err?.name ?? 'Error').slice(0, 60)}` } };
  }
}

/**
 * The overlay page can be framed on any https site (web_accessible_resources), so its
 * messages, and content scripts', are served only for tabs on a built-in or enabled site.
 * Returns null if allowed, else the rejection reply.
 */
async function checkSite(sender, type) {
  if (await siteAllowed(sender.tab?.url ?? '')) return null;
  const reason = sender.tab?.url ? 'the tab is not on a built-in or enabled site' : 'the tab URL is not visible';
  console.warn(`${LOG} rejected ${type} (sender.tab.url: ${reason})`);
  return { ok: false, error: { name: 'InvalidMessage', message: `Rejected ${type} (sender.tab.url: ${reason})` } };
}

function reply(sendResponse, work, type) {
  work
    .then(sendResponse)
    .catch((err) => {
      console.warn(`${LOG} ${type} failed`, err);
      sendResponse({ ok: false, error: serializeError(err, 'OffscreenUnavailable') });
    });
  return true; // reply asynchronously
}

/**
 * A checkout decision the background rejected or couldn't pass on: the offscreen console, where
 * every lost decision is logged (decisionLog.js), says why. Only the field and reason, no values.
 */
function decisionLost(reason) {
  const text = String(reason).slice(0, 300) || 'no reason given';
  console.warn(`${LOG} decision lost: ${text}`);
  sendToOffscreen({ type: MSG_DECISION_LOST, reason: text }).catch(() => {
    // the offscreen document can't be reached: this background log is all there is
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only our own extension can reach this listener (onMessageExternal is separate), but check anyway.
  if (!fromOurExtension(sender)) return false;
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return false;
  if (message.target === OFFSCREEN_TARGET) return false; // meant for the offscreen document
  // The offscreen document's sign-in / sign-out broadcast: the popup's cached account is stale.
  if (message.type === MSG_AUTH_CHANGED && fromOffscreen(sender)) {
    clearPopupCache();
    return false;
  }
  // Broadcasts between other extension pages (e.g. auth-changed) aren't for the background.
  if (typeof message.type !== 'string' || !Object.hasOwn(ROUTES, message.type)) return false;

  const action = routeMessage(message, sender);
  if (action.reject) {
    const { field, reason } = action.reject;
    console.warn(`${LOG} rejected ${message.type} (${field}: ${reason})`);
    if (message.type === MSG_DECISION) {
      decisionLost(`rejected by the background (${field}: ${reason})`);
      logRejectedDecision(message, sender).catch(() => {});
    }
    sendResponse({ ok: false, error: { name: 'InvalidMessage', message: `Rejected ${message.type} (${field}: ${reason})` } });
    return false;
  }
  if (CLEARS_POPUP_CACHE.has(message.type)) clearPopupCache();

  const run = () =>
    action.handle
      ? Promise.resolve().then(action.handle).then((result) => ({ ok: true, result }))
      : sendToOffscreen(action.forward);
  const work = action.site
    ? checkSite(sender, message.type).then((rejection) => {
        if (rejection && message.type === MSG_DECISION) {
          decisionLost(`rejected by the background (${rejection.error.message})`);
          logRejectedDecision(message, sender).catch(() => {});
        }
        return rejection ?? run();
      })
    : run();
  return reply(sendResponse, work, message.type);
});

/* ---------- the hosted sign-in page ---------- */

// The hosted page is a top-level tab on SIGN_IN_ORIGIN; content scripts and other sites can't use this.
const fromSignInPage = (sender) =>
  sender.origin === SIGN_IN_ORIGIN &&
  Boolean(sender.tab) &&
  String(sender.url ?? '').split(/[?#]/)[0] === SIGN_IN_URL;

// The dashboard (hosted, or the dev server) in a tab: it may only ask tradeoff:ping.
const fromDashboard = (sender) => DASHBOARD_ORIGINS.includes(sender.origin) && Boolean(sender.tab);

// How long the ping waits for the offscreen document's sign-in state before answering without it.
export const PING_SIGN_IN_WAIT_MS = 300;

/**
 * { installed, version, signedIn } for the dashboard's ping: no account details, no Firestore reads.
 * "Installed" never waits for the offscreen document: on a cold start (creating it, starting
 * Firebase) the sign-in state isn't known yet, so it comes back as null ("checking") and the page
 * asks again. The check keeps running, so the offscreen document is ready for the next ping.
 */
async function handlePing() {
  const version = chrome.runtime.getManifest?.().version ?? null;
  const check = askOffscreenForStatus(MSG_ENGINE_STATUS).then(
    (reply) => (reply?.ok && typeof reply.result?.account?.signedIn === 'boolean' ? reply.result.account.signedIn : null),
    () => null
  );
  const signedIn = await Promise.race([check, wait(PING_SIGN_IN_WAIT_MS).then(() => null)]);
  return { installed: true, version, signedIn };
}

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  if (message?.type === MSG_PING && fromDashboard(sender)) {
    if (!checkBareRequest(message, MSG_PING).ok) {
      sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Unexpected message' } });
      return false;
    }
    return reply(sendResponse, handlePing().then((result) => ({ ok: true, result })), MSG_PING);
  }
  if (!fromSignInPage(sender)) {
    console.warn(`${LOG} rejected an external message (sender: not the hosted sign-in page)`);
    return false;
  }
  if (message === null || typeof message !== 'object' || message.type !== MSG_CREDENTIAL) {
    sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Unexpected message' } });
    return false;
  }
  const checked = checkCredential(message);
  if (!checked.ok) {
    console.warn(`${LOG} rejected ${MSG_CREDENTIAL} (${formatRejection(checked)})`);
    sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Invalid credential' } });
    return false;
  }
  const credential = checked.value;

  const work = sendToOffscreen({ type: MSG_CREDENTIAL, ...credential }).then(async (result) => {
    if (result?.ok) await closeSignInWindow(sender).catch(() => {});
    return result;
  });
  return reply(sendResponse, work, MSG_CREDENTIAL);
});
