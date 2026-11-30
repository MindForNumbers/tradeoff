/*
 * Offscreen document: hosts the Opportunity Cost Engine for the whole extension.
 * It lives as long as the browser session, so Gemini Nano stays loaded across
 * pages and tabs. It only takes requests forwarded by the background service worker.
 *
 *   tradeoff:warm        -> preloadOnDevice()           (no user gesture needed in an extension page)
 *   tradeoff:run         -> runOpportunityCostEngine()  (existing routing rules unchanged)
 *   tradeoff:context     -> sign-in state, unfinished goals, monthly savings (Firestore)
 *   tradeoff:credential  -> Firebase sign-in with the Google ID token from the hosted page
 *   tradeoff:sign-out    -> Firebase sign-out
 *   tradeoff:decision    -> save one overlay decision to users/{uid}/intercepts (retry once)
 *   tradeoff:boss-config -> Boss Mechanics thresholds and cooldowns (Remote Config, code defaults)
 *   tradeoff:status      -> the popup's engine and account status (the background adds the site part)
 *   tradeoff:set-tone    -> save the user's tone to users/{uid}.tone (overrides the Remote Config default)
 *   tradeoff:set-theme   -> save light / dark to users/{uid}.theme ({ saved: false } when signed out)
 *   tradeoff:pick-total  -> Gemini Nano picks an unknown store's total from page snippets (on this device only)
 *   tradeoff:decision-lost -> the background couldn't pass a decision on: log why (decisionLog.js)
 *   tradeoff:confirm-decision -> an order confirmation page was seen: mark the matching
 *                           "Buy anyway" decision confirmed (confirmed: true, confirmedAt)
 *   tradeoff:goal-preview -> the hover goal bar's selected goal and monthly savings (read only;
 *                           reuses the last loaded context for a few minutes, so hovering
 *                           doesn't read Firestore again and again)
 *   tradeoff:checkin-get -> the weekly check-in reminder (I5), for the background at startup
 *   tradeoff:rules       -> the Coach rules (kept current by a watcher) and, if a daily cap is on,
 *                           today's confirmed purchases; read only
 *   tradeoff:devils-advocate -> one line from recent decisions, rephrased by Gemini Nano on this
 *                           device only (never the cloud)
 *   tradeoff:describe-urgency -> Gemini Nano confirms and describes urgency snippets (on this
 *                           device only; never the cloud, nothing written anywhere)
 * After a sign-in or sign-out it broadcasts tradeoff:auth-changed so an open overlay reloads.
 *
 * View the logs at chrome://extensions → TradeOff → Inspect views: offscreen.html
 */
import { devilsAdvocateFact } from '../../src/lib/devilsAdvocate.js';
import {
  describeUrgencyOnDevice,
  rephraseOnDevice,
  getOnDeviceState,
  getOnDeviceStatus,
  pickTotalOnDevice,
  preloadOnDevice,
  runOpportunityCostEngine,
} from '../../src/lib/opportunityCostEngine.js';
import { getBossConfig, getEngineConfig } from '../../src/lib/remoteConfig.js';
import { describeNano } from '../src/engineStatus.js';
import {
  MSG_AUTH_CHANGED,
  MSG_BOSS_CONFIG,
  MSG_CONFIRM_DECISION,
  MSG_CONTEXT,
  MSG_CREDENTIAL,
  MSG_DECISION,
  MSG_DESCRIBE_URGENCY,
  MSG_DEVILS_ADVOCATE,
  MSG_GOAL_PREVIEW,
  MSG_RULES,
  MSG_CHECKIN_GET,
  MSG_PICK_TOTAL,
  MSG_RUN,
  MSG_SET_TONE,
  MSG_SIGN_OUT,
  MSG_STATUS,
  MSG_ENGINE_STATUS,
  MSG_WARM,
  OFFSCREEN_TARGET,
  checkConfirmDecision,
  checkCredential,
  checkDecisionRecord,
  checkDescribeUrgency,
  checkDevilsAdvocateForward,
  checkGoalPreviewForward,
  checkPickTotal,
  checkRunPayload,
  checkToneRequest,
  checkThemeRequest,
  MSG_SET_THEME,
  MSG_DECISION_LOST,
  checkDecisionLost,
  formatRejection,
  serializeError,
} from '../src/messages.js';
import {
  confirmDecision,
  getCheckin,
  getUserRules,
  getUserTone,
  loadRecentDecisions,
  loadTodayConfirmedTotal,
  loadAccountStatus,
  loadContext,
  onAuthChange,
  recordDecision,
  saveUserTone,
  saveUserTheme,
  signInWithGoogleIdToken,
  signOutUser,
  isSignedIn,
} from './userData.js';
import { reportLostDecision } from './decisionLog.js';

const LOG = '[TradeOff engine]';
const extensionOrigin = chrome.runtime.getURL('').replace(/\/$/, '');

/** The latest warm-up, so a run can tell whether Nano became ready. */
let lastWarm = null;

/* ---------- tradeoff:warm ---------- */

async function warm(meta) {
  const before = await getOnDeviceStatus();
  console.info(`${LOG} warm-up requested by ${meta?.from ?? 'unknown page'}. Nano status: ${before}`);

  const started = performance.now();
  getBossConfig(); // fetch Remote Config now, so the checkout overlay's cooldown settings are ready
  lastWarm = preloadOnDevice(); // returns the running or finished preload if there is one
  const result = await lastWarm;
  const after = await getOnDeviceStatus();

  if (result?.ok) {
    console.info(`${LOG} warm-up finished: Nano is warm (preload ${result.ms} ms). Nano status: ${after}`);
  } else if (result?.reason === 'not-available') {
    console.info(`${LOG} warm-up skipped: Nano status is "${result.status}". Runs will use the cloud.`);
  } else if (result?.reason === 'busy') {
    console.info(`${LOG} warm-up skipped: another Nano generation is still running. Nano status: ${after}`);
  } else if (result?.reason === 'timeout') {
    // Normal on a slow device or a first load: runs use the cloud until Nano is ready.
    console.info(`${LOG} warm-up still loading after ${result.ms} ms; runs use the cloud until Nano is ready.`);
  } else {
    console.warn(
      `${LOG} warm-up failed (${result?.reason ?? 'unknown'}) after ${Math.round(performance.now() - started)} ms:`,
      result?.error,
      `Nano status: ${after}`
    );
  }
  return result ?? { ok: false, reason: 'error', error: 'No preload result' };
}

/* ---------- tradeoff:run ---------- */

async function run(payload) {
  console.info(`${LOG} run requested`, { cartTotal: payload.cartTotal, goal: payload.goal.goalName });
  const input = { ...payload, tone: getUserTone() }; // the user's tone from the popup, if they picked one
  let result;
  try {
    result = await runOpportunityCostEngine(input);
  } catch (err) {
    // The cloud failed (e.g. offline) while Nano was warming up. If that warm-up
    // worked, Nano can answer now: try once more before giving up.
    const warmResult = lastWarm ? await lastWarm : null;
    if (!warmResult?.ok) throw err;
    console.info(`${LOG} engine failed (${err?.message ?? err}); Nano is warm now, so retrying once.`);
    result = await runOpportunityCostEngine(input);
  }
  console.info(`${LOG} answered via ${result.route} in ${result.latencyMs} ms`, {
    route: result.route,
    validated: result.validated,
    fallbackReason: result.fallbackReason,
  });
  return result;
}

/* ---------- tradeoff:status (popup) ---------- */

async function status({ engineOnly = false } = {}) {
  const config = await getEngineConfig();
  const nanoState = await getOnDeviceState();
  const nano = describeNano({ ...nanoState, enabled: config.onDeviceEnabled });
  // Opening the popup is a good moment to load Nano if it isn't yet (no-op if warm or loading).
  if (config.onDeviceEnabled && nanoState.status === 'available' && !nanoState.warm && !nanoState.preloading) {
    lastWarm = preloadOnDevice();
  }
  return {
    engine: { nano: nano.state, nanoDetail: nano.detail, cloud: navigator.onLine ? 'available' : 'offline' },
    // engineOnly: the background has the rest cached; say only whether someone is signed in.
    account: engineOnly ? { signedIn: await isSignedIn(), defaultTone: config.tone } : await loadAccountStatus(config.tone),
  };
}

/* ---------- tradeoff:context and tradeoff:goal-preview ---------- */

const CONTEXT_CACHE_MS = 5 * 60 * 1000;
let cachedContext = null; // { at, value }

/** Loads the context (Firestore) and keeps it for the goal preview. */
async function freshContext() {
  const value = await loadContext();
  cachedContext = { at: Date.now(), value };
  return value;
}

/**
 * The hover goal bar's data: the selected goal (the overlay's choice, else the newest) and
 * monthly savings. No page data comes in; nothing is written.
 */
async function goalPreview({ selectedGoalId }) {
  const ctx = cachedContext && Date.now() - cachedContext.at < CONTEXT_CACHE_MS ? cachedContext.value : await freshContext();
  if (!ctx.signedIn) return { signedIn: false };
  const goal = ctx.goals.find((g) => g.id === selectedGoalId) ?? ctx.goals[0] ?? null;
  return {
    signedIn: true,
    goal: goal ? { goalName: goal.goalName, goalTarget: goal.goalTarget, goalCurrent: goal.goalCurrent } : null,
    monthlySavings: ctx.monthlySavings,
  };
}

/* ---------- Coach rules and the devil's advocate line (I4b) ---------- */

const RULES_READ_TIMEOUT_MS = 1500;
const timeoutAfter = (ms) => new Promise((resolve) => setTimeout(() => resolve(null), ms));

/** The rules for Boss Mechanics; today's confirmed total only when a daily cap is switched on. */
async function rules() {
  const list = getUserRules();
  const needsTotal = list.some((r) => r.type === 'daily_cap' && r.enabled);
  const todayConfirmedTotal = needsTotal ? await Promise.race([loadTodayConfirmedTotal().catch(() => null), timeoutAfter(RULES_READ_TIMEOUT_MS)]) : null;
  return { rules: list, todayConfirmedTotal };
}

/** One line from recent decisions; facts from code, Gemini Nano may only rephrase (on this device). */
async function devilsAdvocate({ store }) {
  const records = await Promise.race([loadRecentDecisions().catch(() => null), timeoutAfter(2500)]);
  if (!records) return { text: null, source: null };
  const fact = devilsAdvocateFact(records, { store, now: new Date() });
  if (!fact) return { text: null, source: null };
  return rephraseOnDevice(fact);
}

/* ---------- sign-in ---------- */

onAuthChange((user) => {
  cachedContext = null; // another user's goals (or none)
  console.info(`${LOG} ${user ? 'signed in' : 'signed out'}`);
  // Tell an open overlay to reload its goals. Nobody listening is fine.
  chrome.runtime.sendMessage({ type: MSG_AUTH_CHANGED }).catch(() => {});
});

/* ---------- messaging ---------- */

/** Only the background service worker may talk to this document: our extension, not a tab. */
function fromBackground(sender) {
  return (
    sender.id === chrome.runtime.id &&
    !sender.tab &&
    (sender.url === undefined || String(sender.url).startsWith(`${extensionOrigin}/`))
  );
}

/** Validated again here (never trust the hop). On failure, logs which check failed and replies. */
function checked(result, type, sendResponse) {
  if (result.ok) return result.value;
  if (type === MSG_DECISION) reportLostDecision('offscreen', `failed the checks (${formatRejection(result)})`);
  else console.warn(`${LOG} rejected ${type} (${formatRejection(result)})`);
  sendResponse({ ok: false, error: { name: 'InvalidMessage', message: `Rejected ${type} (${formatRejection(result)})` } });
  return null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message === null || typeof message !== 'object' || message.target !== OFFSCREEN_TARGET) return false;
  if (!fromBackground(sender)) {
    console.warn(`${LOG} ignored ${String(message.type).slice(0, 40)} (sender: not the background service worker)`);
    return false;
  }

  let work;
  if (message.type === MSG_WARM) {
    work = warm(message.meta);
  } else if (message.type === MSG_RUN) {
    const payload = checked(checkRunPayload(message.payload), message.type, sendResponse);
    if (!payload) return false;
    work = run(payload);
  } else if (message.type === MSG_CONTEXT) {
    work = freshContext();
  } else if (message.type === MSG_GOAL_PREVIEW) {
    const request = checked(checkGoalPreviewForward(message), message.type, sendResponse);
    if (!request) return false;
    work = goalPreview(request);
  } else if (message.type === MSG_CHECKIN_GET) {
    work = getCheckin(); // takes no fields; read only
  } else if (message.type === MSG_RULES) {
    work = rules(); // takes no fields; only the background can send it
  } else if (message.type === MSG_DEVILS_ADVOCATE) {
    const request = checked(checkDevilsAdvocateForward(message), message.type, sendResponse);
    if (!request) return false;
    work = devilsAdvocate(request).then((result) => {
      console.info(`${LOG} devil's advocate line: ${result.text ? result.source : 'nothing relevant'}`); // the text stays unlogged
      return result;
    });
  } else if (message.type === MSG_DESCRIBE_URGENCY) {
    const request = checked(checkDescribeUrgency(message), message.type, sendResponse);
    if (!request) return false;
    work = describeUrgencyOnDevice(request.candidates).then((result) => {
      console.info(`${LOG} urgency messages described on this device: ${result.reason}`); // the snippets stay unlogged
      return result;
    });
  } else if (message.type === MSG_BOSS_CONFIG) {
    work = getBossConfig();
  } else if (message.type === MSG_DECISION) {
    const record = checked(checkDecisionRecord(message.payload), message.type, sendResponse);
    if (!record) return false;
    work = recordDecision(record);
  } else if (message.type === MSG_DECISION_LOST) {
    const note = checked(checkDecisionLost(message), message.type, sendResponse);
    if (!note) return false;
    reportLostDecision('background', note.reason);
    work = Promise.resolve({ logged: true });
  } else if (message.type === MSG_CONFIRM_DECISION) {
    const request = checked(checkConfirmDecision(message), message.type, sendResponse);
    if (!request) return false;
    work = confirmDecision(request);
  } else if (message.type === MSG_STATUS) {
    work = status(); // takes no fields; the background checked the popup's request
  } else if (message.type === MSG_ENGINE_STATUS) {
    work = status({ engineOnly: true }); // takes no fields; only the background sends it
  } else if (message.type === MSG_SET_TONE) {
    const request = checked(checkToneRequest(message), message.type, sendResponse);
    if (!request) return false;
    work = saveUserTone(request.tone);
  } else if (message.type === MSG_SET_THEME) {
    const request = checked(checkThemeRequest(message), message.type, sendResponse);
    if (!request) return false;
    work = saveUserTheme(request.theme);
  } else if (message.type === MSG_PICK_TOTAL) {
    const request = checked(checkPickTotal(message), message.type, sendResponse);
    if (!request) return false;
    work = pickTotalOnDevice(request.candidates).then((result) => {
      console.info(`${LOG} total picked on this device: ${result.reason}`); // the snippets and answer stay unlogged
      return result;
    });
  } else if (message.type === MSG_SIGN_OUT) {
    work = signOutUser();
  } else if (message.type === MSG_CREDENTIAL) {
    const credential = checked(checkCredential(message), message.type, sendResponse);
    if (!credential) return false;
    work = signInWithGoogleIdToken(credential.idToken);
  } else {
    return false;
  }

  work
    .then((result) => sendResponse({ ok: true, result }))
    .catch((err) => {
      console.warn(`${LOG} ${message.type} failed`, err);
      sendResponse({ ok: false, error: serializeError(err) });
    });
  return true; // reply asynchronously
});

console.info(`${LOG} offscreen document ready. Nano status will be logged on the first warm-up.`);
