/*
 * Does this browser have the TradeOff extension, and is it signed in? The hosted dashboard is in
 * the extension's externally_connectable list, so it can send the extension one message,
 * tradeoff:ping (no fields), and get back { installed, version, signedIn }. Nothing else is asked
 * or told. Without the extension, chrome.runtime is missing or the send fails: "missing".
 */

// Fixed by the "key" in extension/manifest.json.
export const EXTENSION_ID = 'kcegoipihmgmfdcpflnlbafjcbgbkgnm';
export const MSG_PING = 'tradeoff:ping';
export const CHROME_WEB_STORE_NOTE = 'TradeOff isn’t in the Chrome Web Store yet: load it unpacked (steps below).';

/** Resolves { installed: false } or { installed: true, version, signedIn: true | false | null }. Never rejects. */
export function pingExtension({ runtime = globalThis.chrome?.runtime, timeoutMs = 1500 } = {}) {
  if (!runtime || typeof runtime.sendMessage !== 'function') return Promise.resolve({ installed: false });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish({ installed: false }), timeoutMs);
    try {
      runtime.sendMessage(EXTENSION_ID, { type: MSG_PING }, (reply) => {
        void runtime.lastError; // reading it clears Chrome's "unchecked lastError" warning
        finish(parsePingReply(reply));
      });
    } catch {
      finish({ installed: false });
    }
  });
}

/** Only the expected shape counts as "installed". */
export function parsePingReply(reply) {
  const r = reply?.ok === true ? reply.result : null;
  if (!r || r.installed !== true) return { installed: false };
  return {
    installed: true,
    version: typeof r.version === 'string' ? r.version.slice(0, 20) : null,
    signedIn: typeof r.signedIn === 'boolean' ? r.signedIn : null,
  };
}

export const SIGN_IN_RETRY_MS = 1000;
export const SIGN_IN_RETRY_FOR_MS = 10_000;

/**
 * Pings the extension and reports every answer to onUpdate(state):
 *   { status: 'checking' }                                         before the first answer
 *   { status: 'done', installed: false }                           no extension
 *   { status: 'done', installed: true, version, signedIn: null,
 *     signInCheck: 'checking' }                                    installed; sign-in not known yet
 *   { status: 'done', installed: true, version, signedIn,
 *     signInCheck: 'done' }                                        installed, signed in or not
 * On a cold start the extension answers "installed" at once and the sign-in state as null, so this
 * asks again every second for up to 10 s. After that, signedIn stays null ("couldn't check").
 * Returns a stop function.
 */
export function watchExtension(onUpdate, { ping = pingExtension, retryMs = SIGN_IN_RETRY_MS, retryForMs = SIGN_IN_RETRY_FOR_MS, now = () => Date.now() } = {}) {
  let stopped = false;
  let timer = null;
  const started = now();
  onUpdate({ status: 'checking', installed: false, signedIn: null, version: null, signInCheck: 'checking' });
  const round = async () => {
    const r = await ping();
    if (stopped) return;
    const known = !r.installed || typeof r.signedIn === 'boolean';
    const giveUp = now() - started >= retryForMs;
    onUpdate({ status: 'done', ...r, signInCheck: known || giveUp ? 'done' : 'checking' });
    if (!known && !giveUp) timer = setTimeout(round, retryMs);
  };
  round();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
