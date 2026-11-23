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
 */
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
  MSG_DECISION,
  MSG_IMPULSE,
  MSG_RUN,
  MSG_SIGNAL,
  MSG_SIGN_IN,
  MSG_SIGN_OUT,
  MSG_WARM,
  OFFSCREEN_PATH,
  OFFSCREEN_TARGET,
  OVERLAY_PATH,
  SIGN_IN_ORIGIN,
  SIGN_IN_URL,
  parseCredential,
  parseDecisionRecord,
  parseRunPayload,
  parseSignal,
  serializeError,
} from './messages.js';
import { findStore } from './stores.js';
import { VISIT_IDLE_MS, recordCheckout, recordHidden, recordPage, signalsFor } from './visit.js';

const LOG = '[TradeOff background]';

// No offscreen reason covers on-device AI directly. LOCAL_STORAGE is the closest:
// Firebase keeps Remote Config, App Check and Auth state in
// IndexedDB/localStorage, which a service worker can't provide for the Firebase web SDK.
const OFFSCREEN_REASONS = ['LOCAL_STORAGE'];
const OFFSCREEN_JUSTIFICATION =
  "Runs TradeOff's on-device AI (Gemini Nano) and Firebase (Auth, Firestore, Remote Config, App Check, " +
  'AI Logic) for the Opportunity Cost Engine, kept in one long-lived page so the model stays warm.';

const extensionOrigin = chrome.runtime.getURL('').replace(/\/$/, '');
const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
const overlayUrl = chrome.runtime.getURL(OVERLAY_PATH);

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
const fromContentScript = (sender) => Boolean(sender.tab) && !String(sender.url ?? '').startsWith(extensionOrigin);
const fromOverlay = (sender) => String(sender.url ?? '').startsWith(`${overlayUrl}?`) || sender.url === overlayUrl;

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

/** The store and page type for a content script's page, from its URL (never from the message). */
function storePage(sender) {
  let url;
  try {
    url = new URL(sender.url);
  } catch {
    return null;
  }
  const store = findStore(url);
  if (!store) return null;
  const type = store.pageType(url);
  return { storeId: store.id, pageType: type === 'product' || type === 'checkout' ? type : 'other' };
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

/** Remembers "Save for 24 hours" on this checkout (local only), for the return-within-cooldown signal. */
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
 * The impulse score and Ignore & Buy cooldown for the checkout shown in this tab.
 * The first answer for a tab and checkout is stored, so refreshing the page or
 * reopening the overlay returns the same cooldown end time instead of a new one.
 */
async function handleImpulse(tabId) {
  const dev = await isDevelopmentInstall();
  return serially(tabId, async () => {
    const now = Date.now();
    const visit = await getOne('session', visitKey(tabId), null);
    const checkoutKey = visit?.checkoutKey ?? null;
    const stored = await getOne('session', assessKey(tabId), {});
    let assessment = checkoutKey ? stored[checkoutKey] : null;
    const reused = Boolean(assessment && now - assessment.assessedAt < ASSESSMENT_TTL_MS && assessment.assessedAt <= now);

    if (!reused) {
      const config = await loadBossConfig();
      const savedAt = checkoutKey ? await savedAtFor(checkoutKey, now) : null;
      const signals = signalsFor(visit, { now, localHour: new Date(now).getHours(), savedAt });
      const { score, reasons, breakdown } = computeImpulseScore(signals);
      const level = impulseLevel(score, config);
      const seconds = cooldownSeconds(level, config);
      assessment = {
        score,
        level,
        reasons: reasons.slice(0, MAX_REASONS).map(({ label, points }) => ({ label, points })),
        cooldownSeconds: seconds,
        cooldownEndsAt: seconds > 0 ? now + seconds * 1000 : 0,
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

    const { debug, assessedAt, ...answer } = assessment;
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

/* ---------- routing ---------- */

/**
 * Each route checks who sent the message and returns either
 *   { forward: message }   to send to the offscreen document, or
 *   { handle: () => Promise<result> } to answer here,
 * or null to reject it.
 */
const ROUTES = {
  [MSG_WARM]: (message, sender) =>
    fromContentScript(sender) ? { forward: { type: MSG_WARM, meta: { from: pageHost(sender) } } } : null,
  [MSG_RUN]: (message, sender) => {
    if (!fromOverlay(sender)) return null;
    const payload = parseRunPayload(message.payload);
    return payload ? { forward: { type: MSG_RUN, payload } } : null;
  },
  [MSG_CONTEXT]: (message, sender) => (fromOverlay(sender) ? { forward: { type: MSG_CONTEXT } } : null),
  [MSG_SIGN_OUT]: (message, sender) => (fromOverlay(sender) ? { forward: { type: MSG_SIGN_OUT } } : null),
  [MSG_SIGN_IN]: (message, sender) => (fromOverlay(sender) ? { handle: openSignInWindow } : null),
  [MSG_DECISION]: (message, sender) => {
    if (!fromOverlay(sender)) return null;
    const payload = parseDecisionRecord(message.payload);
    return payload ? { forward: { type: MSG_DECISION, payload } } : null;
  },
  [MSG_SIGNAL]: (message, sender) => {
    if (!fromContentScript(sender)) return null;
    const tabId = senderTabId(sender);
    const page = storePage(sender);
    const signal = parseSignal(message);
    return tabId !== null && page && signal ? { handle: () => handleSignal(tabId, page, signal) } : null;
  },
  [MSG_IMPULSE]: (message, sender) => {
    if (!fromOverlay(sender)) return null;
    const tabId = senderTabId(sender);
    return tabId !== null ? { handle: () => handleImpulse(tabId) } : null;
  },
};

function reply(sendResponse, work, type) {
  work
    .then(sendResponse)
    .catch((err) => {
      console.warn(`${LOG} ${type} failed`, err);
      sendResponse({ ok: false, error: serializeError(err, 'OffscreenUnavailable') });
    });
  return true; // reply asynchronously
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // Only our own extension can reach this listener (onMessageExternal is separate), but check anyway.
  if (!fromOurExtension(sender)) return false;
  if (message === null || typeof message !== 'object' || Array.isArray(message)) return false;
  if (message.target === OFFSCREEN_TARGET) return false; // meant for the offscreen document

  const route = Object.hasOwn(ROUTES, message.type) ? ROUTES[message.type] : null;
  if (!route) return false;

  const action = route(message, sender);
  if (!action) {
    console.warn(`${LOG} rejected ${message.type}: unexpected sender or payload`, { url: sender.url });
    sendResponse({ ok: false, error: { name: 'InvalidMessage', message: `Rejected ${message.type}` } });
    return false;
  }

  const work = action.handle
    ? action.handle().then((result) => ({ ok: true, result }))
    : sendToOffscreen(action.forward);
  return reply(sendResponse, work, message.type);
});

/* ---------- the hosted sign-in page ---------- */

// The hosted page is a top-level tab on SIGN_IN_ORIGIN; content scripts and other sites can't use this.
const fromSignInPage = (sender) =>
  sender.origin === SIGN_IN_ORIGIN &&
  Boolean(sender.tab) &&
  String(sender.url ?? '').split(/[?#]/)[0] === SIGN_IN_URL;

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  if (!fromSignInPage(sender)) {
    console.warn(`${LOG} rejected an external message from an unexpected sender`, { origin: sender.origin });
    return false;
  }
  if (message === null || typeof message !== 'object' || message.type !== MSG_CREDENTIAL) {
    sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Unexpected message' } });
    return false;
  }
  const credential = parseCredential(message);
  if (!credential) {
    sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Invalid credential' } });
    return false;
  }

  const work = sendToOffscreen({ type: MSG_CREDENTIAL, ...credential }).then(async (result) => {
    if (result?.ok) await closeSignInWindow(sender).catch(() => {});
    return result;
  });
  return reply(sendResponse, work, MSG_CREDENTIAL);
});
