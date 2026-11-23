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
 * After a sign-in or sign-out it broadcasts tradeoff:auth-changed so an open overlay reloads.
 *
 * View the logs at chrome://extensions → TradeOff → Inspect views: offscreen.html
 */
import {
  getOnDeviceStatus,
  preloadOnDevice,
  runOpportunityCostEngine,
} from '../../src/lib/opportunityCostEngine.js';
import { getBossConfig } from '../../src/lib/remoteConfig.js';
import {
  MSG_AUTH_CHANGED,
  MSG_BOSS_CONFIG,
  MSG_CONTEXT,
  MSG_CREDENTIAL,
  MSG_DECISION,
  MSG_RUN,
  MSG_SIGN_OUT,
  MSG_WARM,
  OFFSCREEN_TARGET,
  parseCredential,
  parseDecisionRecord,
  parseRunPayload,
  serializeError,
} from '../src/messages.js';
import { loadContext, onAuthChange, recordDecision, signInWithGoogleIdToken, signOutUser } from './userData.js';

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
  let result;
  try {
    result = await runOpportunityCostEngine(payload);
  } catch (err) {
    // The cloud failed (e.g. offline) while Nano was warming up. If that warm-up
    // worked, Nano can answer now: try once more before giving up.
    const warmResult = lastWarm ? await lastWarm : null;
    if (!warmResult?.ok) throw err;
    console.info(`${LOG} engine failed (${err?.message ?? err}); Nano is warm now, so retrying once.`);
    result = await runOpportunityCostEngine(payload);
  }
  console.info(`${LOG} answered via ${result.route} in ${result.latencyMs} ms`, {
    route: result.route,
    validated: result.validated,
    fallbackReason: result.fallbackReason,
  });
  return result;
}

/* ---------- sign-in ---------- */

onAuthChange((user) => {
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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message === null || typeof message !== 'object' || message.target !== OFFSCREEN_TARGET) return false;
  if (!fromBackground(sender)) {
    console.warn(`${LOG} ignored a message that did not come from the background`, { url: sender.url });
    return false;
  }

  let work;
  if (message.type === MSG_WARM) {
    work = warm(message.meta);
  } else if (message.type === MSG_RUN) {
    const payload = parseRunPayload(message.payload); // validated again: never trust the hop
    if (!payload) {
      sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Invalid run payload' } });
      return false;
    }
    work = run(payload);
  } else if (message.type === MSG_CONTEXT) {
    work = loadContext();
  } else if (message.type === MSG_BOSS_CONFIG) {
    work = getBossConfig();
  } else if (message.type === MSG_DECISION) {
    const record = parseDecisionRecord(message.payload); // validated again: never trust the hop
    if (!record) {
      sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Invalid decision' } });
      return false;
    }
    work = recordDecision(record);
  } else if (message.type === MSG_SIGN_OUT) {
    work = signOutUser();
  } else if (message.type === MSG_CREDENTIAL) {
    const credential = parseCredential(message); // validated again: never trust the hop
    if (!credential) {
      sendResponse({ ok: false, error: { name: 'InvalidMessage', message: 'Invalid credential' } });
      return false;
    }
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
