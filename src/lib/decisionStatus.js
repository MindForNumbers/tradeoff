/*
 * What became of a checkout decision, for the dashboard:
 *   'saved'       "Wait 24 hours"
 *   'bought'      the order was confirmed (an order confirmation page was seen after
 *                 "Buy anyway"), or an old record from before R2 that says 'bought'
 *   'continued'   "Buy anyway", waiting for an order confirmation (within 24 hours)
 *   'didnt-buy'   "Buy anyway", but no order confirmation within 24 hours: changed their mind
 * "Changed your mind" (status 'didnt-buy') is counted on its own, never in Money held back.
 */

export const CONFIRM_WINDOW_MS = 24 * 60 * 60 * 1000;

const millis = (date) => (date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : null);

/** The status of one decision ({ decision, confirmed, createdAt: Date | null }) at `now`. */
export function decisionStatus({ decision, confirmed, createdAt }, now = Date.now()) {
  if (decision === 'saved') return 'saved';
  if (decision !== 'continued') return 'bought'; // 'bought' (before R2)
  if (confirmed === true) return 'bought';
  if (confirmed === false) return 'didnt-buy';
  const at = millis(createdAt);
  // Not yet stamped by the server (just written): still waiting.
  if (at === null || now - at < CONFIRM_WINDOW_MS) return 'continued';
  return 'didnt-buy';
}

/** "Changed your mind" ('didnt-buy') decisions among `records`: { count, total } (summed in cents). */
export function summarizeDidntBuy(records, now = Date.now()) {
  let cents = 0;
  let count = 0;
  for (const r of records) {
    if (decisionStatus(r, now) !== 'didnt-buy') continue;
    if (typeof r.amount !== 'number' || !Number.isFinite(r.amount) || r.amount <= 0) continue;
    cents += Math.round(r.amount * 100);
    count += 1;
  }
  return { count, total: cents / 100 };
}

/**
 * Everything the dashboard shows from its one decision listener (newest first):
 *   saved:     { total, count } of "Wait 24 hours" decisions (summed in cents)
 *   continued: the "Buy anyway" decisions, for summarizeDidntBuy
 *   recent:    the newest `recentMax`
 */
export function deriveDecisionViews(items, recentMax = 10) {
  let cents = 0;
  let count = 0;
  const continued = [];
  for (const r of items) {
    if (r.decision === 'saved' && typeof r.amount === 'number' && Number.isFinite(r.amount) && r.amount > 0) {
      cents += Math.round(r.amount * 100);
      count += 1;
    } else if (r.decision === 'continued') {
      continued.push(r);
    }
  }
  return { saved: { total: cents / 100, count }, continued, recent: items.slice(0, recentMax) };
}
