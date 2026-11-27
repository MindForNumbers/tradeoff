/*
 * Order confirmations: which "Ignore & Buy" decision (decision 'continued') an order
 * confirmation page belongs to. Pure, unit-tested; the offscreen document applies it to the
 * user's recent decisions and sets confirmed: true and confirmedAt on the match.
 */

/** A continued decision can be confirmed for this long after it was made. */
export const CONFIRM_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Without an order total on the page, only a decision this recent is matched. */
export const CONFIRM_WINDOW_NO_TOTAL_MS = 2 * 60 * 60 * 1000;

/**
 * True if an order total is close enough to the amount seen at checkout. The order can add
 * shipping and tax, or a protection add-on, and a discount can lower it: from 10% (and $1)
 * below to 30% (and $20) above.
 */
export function similarAmount(decisionAmount, orderTotal) {
  if (!(decisionAmount > 0) || !(orderTotal > 0)) return false;
  return orderTotal >= decisionAmount * 0.9 - 1 && orderTotal <= decisionAmount * 1.3 + 20;
}

/**
 * The decision to confirm, from `records` ({ id, decision, store, amount, createdAt (ms),
 * confirmed }): the most recent 'continued' one for this store, not yet confirmed, made
 * within 24 hours, with a similar amount. Without a total: only the most recent continued
 * decision for the store, and only within 2 hours. Returns { id } or { id: null, reason }.
 */
export function pickDecisionToConfirm(records, { store, total, now = Date.now() }) {
  const window = total === null ? CONFIRM_WINDOW_NO_TOTAL_MS : CONFIRM_WINDOW_MS;
  const forStore = records
    .filter((r) => r && r.decision === 'continued' && r.store === store && typeof r.createdAt === 'number')
    .filter((r) => r.createdAt <= now + 60_000 && now - r.createdAt < window)
    .sort((a, b) => b.createdAt - a.createdAt);
  if (forStore.length === 0) return { id: null, reason: 'no "Ignore & Buy" decision for this store in the time window' };
  if (total === null) {
    const latest = forStore[0];
    return latest.confirmed === true || latest.confirmed === false
      ? { id: null, reason: 'the latest decision for this store was already confirmed' }
      : { id: latest.id };
  }
  const open = forStore.filter((r) => r.confirmed !== true && r.confirmed !== false);
  const match = open.find((r) => similarAmount(r.amount, total));
  if (match) return { id: match.id };
  return { id: null, reason: open.length ? 'no decision with a similar amount' : 'already confirmed' };
}

/* ---------- which confirmation pages to report (content script) ---------- */

/** A reported confirmation page is remembered (as a hash of its address) for this long. */
export const CONFIRMATION_MEMORY_MS = 24 * 60 * 60 * 1000;

/**
 * The key a confirmation page is remembered by: a SHA-256 hash of its address (origin, path and
 * query). Only the hash is kept, never the address. Two orders have two addresses (Shopify's
 * thank-you page carries the checkout's token; the demo store adds an order id), so a second
 * order with the same total at the same store is still reported.
 */
export async function confirmationPageKey(href) {
  const url = new URL(href);
  const bytes = new TextEncoder().encode(`${url.origin}${url.pathname}${url.search}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

/** The remembered pages still within CONFIRMATION_MEMORY_MS: { key: reportedAt }. */
export function rememberedPages(raw, now = Date.now()) {
  const seen = {};
  if (raw && typeof raw === 'object') {
    for (const [k, at] of Object.entries(raw)) {
      if (/^[0-9a-f]{32}$/.test(k) && Number.isInteger(at) && at <= now && now - at < CONFIRMATION_MEMORY_MS) seen[k] = at;
    }
  }
  return seen;
}

/**
 * Whether to report this confirmation page: not when it was reloaded or reopened from the
 * browser's history (the order was already reported when it first opened), and not when this
 * same page was reported in the last 24 hours. Returns { report: true } or { report: false, reason }.
 */
export function shouldReportConfirmation({ navigationType, key, seen }) {
  if (navigationType === 'reload' || navigationType === 'back_forward') {
    return { report: false, reason: 'the page was reloaded or reopened from history' };
  }
  if (seen[key]) return { report: false, reason: 'this confirmation page was already reported' };
  return { report: true };
}
