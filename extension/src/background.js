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
 */
import {
  MSG_CONTEXT,
  MSG_CREDENTIAL,
  MSG_DECISION,
  MSG_RUN,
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
  serializeError,
} from './messages.js';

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
