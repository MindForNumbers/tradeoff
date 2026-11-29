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
