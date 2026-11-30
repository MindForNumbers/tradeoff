/*
 * What became of each checkout decision, shown on screen (the store-page toast and the popup's
 * "Last 5 decisions"), so a lost decision is visible without opening the offscreen console.
 * Pure: background.js keeps the log in chrome.storage.session (this browser session, never on
 * disk); content.js and the popup only display it.
 *
 * An entry: { at, kind, status, reason }
 *   at      ms since 1970
 *   kind    'saved' (Wait 24 hours) | 'continued' (Buy anyway) | 'skipped' (no overlay on a
 *           Place order click) | 'unknown' (a decision too malformed to tell)
 *   status  'pending' | 'saved' | 'not-saved' | 'skipped'
 *   reason  a NOT_SAVED_REASONS or SKIP_REASONS code, or null
 * No amounts, items, stores or goal names: ever.
 */

export const DECISION_LOG_KEY = 'decisionLog';
export const DECISION_LOG_SIZE = 5;
/** A status the tab couldn't receive (it was navigating) is handed to its next page this long. */
export const UNDELIVERED_MS = 2 * 60 * 1000;

export const KINDS = ['saved', 'continued', 'skipped', 'unknown'];
export const STATUSES = ['pending', 'saved', 'not-saved', 'skipped'];

/** Why a decision isn't (yet) in Firestore. */
export const NOT_SAVED_REASONS = {
  'signed-out': 'signed out',
  checks: 'rejected by checks',
  rules: 'Firestore rules refused it',
  timeout: "Firestore didn't answer in time (still trying)",
  error: 'Firestore error',
  unreachable: "the extension's background couldn't reach its engine",
  'no-answer': 'no answer from the extension',
};

/** Why a Place order click went through without the overlay. */
export const SKIP_REASONS = {
  'no-total': "couldn't read the order total",
  paused: 'paused on this site',
  'overlay-failed': "the overlay didn't load on this page",
  'overlay-busy': 'another TradeOff overlay is already on this page',
  'extension-updated': 'the extension was updated (refresh the page)',
};

export const isReason = (r) => Object.hasOwn(NOT_SAVED_REASONS, r) || Object.hasOwn(SKIP_REASONS, r);

/**
 * The offscreen document's reply to tradeoff:decision (or the error sending it) as
 * { status, reason, id }. id: the Firestore document id, when there is one.
 */
export function decisionOutcome(reply, sendError = null) {
  if (sendError) return { status: 'not-saved', reason: 'unreachable', id: null };
  if (!reply || typeof reply !== 'object') return { status: 'not-saved', reason: 'unreachable', id: null };
  if (!reply.ok) return { status: 'not-saved', reason: reply.error?.name === 'InvalidMessage' ? 'checks' : 'error', id: null };
  const r = reply.result ?? {};
  const id = typeof r.id === 'string' && r.id.length <= 64 ? r.id : null;
  if (r.saved === true) return { status: 'saved', reason: null, id };
  if (r.reason === 'signed-out') return { status: 'not-saved', reason: 'signed-out', id: null };
  if (r.reason === 'queued') return { status: 'pending', reason: 'timeout', id };
  if (r.reason === 'error') return { status: 'not-saved', reason: r.error === 'permission-denied' ? 'rules' : 'error', id };
  return { status: 'not-saved', reason: 'error', id };
}

/** A queued write ended (offscreen tradeoff:decision-settled): { status, reason }. */
export function settledOutcome({ saved, code }) {
  if (saved) return { status: 'saved', reason: null };
  return { status: 'not-saved', reason: code === 'permission-denied' ? 'rules' : 'error' };
}

let counter = 0;
/** A key for one entry (internal to the background). */
export const newEntryKey = (now = Date.now()) => `${now.toString(36)}-${(counter++).toString(36)}`;

/** The log with `entry` added (newest first, at most DECISION_LOG_SIZE). */
export function addEntry(log, entry) {
  return [entry, ...(Array.isArray(log) ? log : [])].slice(0, DECISION_LOG_SIZE);
}

/** The log with entry `key` changed by `patch` (an unknown key changes nothing). */
export function updateEntry(log, key, patch) {
  return (Array.isArray(log) ? log : []).map((e) => (e.key === key ? { ...e, ...patch } : e));
}

/** What leaves the background: no key, tab, document id or delivery flag. */
export function publicEntry(e) {
  return { at: e.at, kind: e.kind, status: e.status, reason: e.reason ?? null };
}

/** Validates an entry from the background (content script and popup). Returns a clean copy or null. */
export function parseEntry(e) {
  if (!e || typeof e !== 'object') return null;
  if (typeof e.at !== 'number' || !Number.isFinite(e.at) || e.at < 0) return null;
  if (!KINDS.includes(e.kind) || !STATUSES.includes(e.status)) return null;
  if (!(e.reason === null || isReason(e.reason))) return null;
  return { at: e.at, kind: e.kind, status: e.status, reason: e.reason };
}

/** "Buy anyway" is usually followed by Place order at once: the next page shows its status again. */
export const REPEAT_MS = 60 * 1000;

/**
 * Statuses for this tab's new page: those it hasn't shown yet (its page was navigating), and a
 * "Buy anyway" from the last minute once more (its checkout page left for the order
 * confirmation a moment after showing it). Finished decisions only.
 */
export function undeliveredFor(log, tabId, now = Date.now()) {
  return (Array.isArray(log) ? log : []).filter(
    (e) =>
      e.tabId === tabId &&
      e.kind !== 'skipped' &&
      e.status !== 'pending' &&
      ((!e.delivered && now - e.at < UNDELIVERED_MS) || (e.kind === 'continued' && !e.repeated && now - e.at < REPEAT_MS))
  );
}

export const KIND_LABEL = { saved: 'Wait 24 hours', continued: 'Buy anyway', skipped: 'Checkout skipped', unknown: 'Decision' };

/** "Saved ✓" | "Saving…" | "Not saved: signed out" | "Skipped: couldn't read the order total" */
export function statusText(entry) {
  if (entry.status === 'saved') return 'Saved ✓';
  if (entry.status === 'pending') return entry.reason === 'timeout' ? `Not saved yet: ${NOT_SAVED_REASONS.timeout}` : 'Saving…';
  if (entry.status === 'skipped') return `Skipped: ${SKIP_REASONS[entry.reason] ?? 'no reason given'}`;
  return `Not saved: ${NOT_SAVED_REASONS[entry.reason] ?? SKIP_REASONS[entry.reason] ?? 'unknown reason'}`;
}
