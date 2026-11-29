import { Timestamp, collection, count, getAggregateFromServer, limit, onSnapshot, orderBy, query, sum, where } from 'firebase/firestore';
import { CONFIRM_WINDOW_MS } from './decisionStatus.js';
import { readRoute } from './decisionRoutes.js';
import { db } from './firebase.js';
import { normalizeDecision } from './wrappedStats.js';

/*
 * Checkout decisions saved by the Chrome extension: users/{uid}/intercepts/{id}
 *   decision ('saved' | 'continued'; 'bought' in records from before R2), amount, goalId,
 *   goalName, store, itemName, route ('on-device' | 'cloud' | 'pending' | 'fallback'),
 *   validated, daysDelayed, percentOfRemaining, createdAt, revisitAfter (saved only),
 *   confirmed and confirmedAt (continued only: set once, when an order confirmation was seen),
 *   intent and impulseLevel (I4a, optional: the overlay's tag and the impulse score's label)
 * Written only by the extension; the dashboard reads them. What became of each decision
 * (bought, continued, didn't buy) is worked out in decisionStatus.js.
 *
 * The dashboard has ONE listener on this collection (the newest HISTORY_LIMIT decisions).
 * Money held back, "Changed your mind", Recent decisions, Wrapped, the streak and the agent are all
 * derived from it (deriveDecisionViews in decisionStatus.js), so a page load reads each
 * decision once.
 */

export const HISTORY_LIMIT = 500;

const interceptsRef = (uid) => collection(db, 'users', uid, 'intercepts');

/**
 * Live decision history: the newest `max` decisions as normalizeDecision() records
 * (wrappedStats.js) plus id, goalName and a known route, newest first.
 */
export function subscribeToDecisions(uid, onData, onError, max = HISTORY_LIMIT) {
  return onSnapshot(
    query(interceptsRef(uid), orderBy('createdAt', 'desc'), limit(max)),
    (snapshot) => {
      onData(
        snapshot.docs.map((d) => {
          const data = d.data({ serverTimestamps: 'estimate' });
          return {
            ...normalizeDecision({ ...data, createdAt: data.createdAt?.toDate?.() ?? null }),
            id: d.id,
            goalName: typeof data.goalName === 'string' ? data.goalName : null,
            route: readRoute(data.route),
          };
        })
      );
    },
    onError
  );
}

const toCents = (n) => Math.round((Number(n) || 0) * 100);

/**
 * All-time totals with Firestore aggregation queries (sum and count on the server: one read per
 * 1,000 decisions, not the decisions themselves), so they aren't limited to the newest 500:
 *   heldBack     { amount, count }  "Wait 24 hours" (stored 'saved')
 *   wentAhead    count               "Buy anyway" (stored 'continued')
 *   bought       count               confirmed orders, plus old 'bought' records
 *   changedMind  { amount, count }  went ahead, no order confirmation within 24 hours
 *   waitingForOrder count            went ahead in the last 24 hours, not confirmed yet
 * The filtered queries need the composite indexes in firestore.indexes.json; a query with
 * sum('amount') needs amount in its index as well, or Firestore answers "The query requires an index".
 */
export async function loadAllTimeTotals(uid, now = Date.now()) {
  const ref = interceptsRef(uid);
  const cutoff = Timestamp.fromMillis(now - CONFIRM_WINDOW_MS);
  const continued = where('decision', '==', 'continued');
  const confirmed = where('confirmed', '==', true);
  const old = where('createdAt', '<', cutoff);
  const amountAndCount = { amount: sum('amount'), count: count() };
  const [held, ahead, aheadConfirmed, legacy, oldAhead, oldConfirmed] = (
    await Promise.all([
      getAggregateFromServer(query(ref, where('decision', '==', 'saved')), amountAndCount),
      getAggregateFromServer(query(ref, continued), { count: count() }),
      getAggregateFromServer(query(ref, continued, confirmed), { count: count() }),
      getAggregateFromServer(query(ref, where('decision', '==', 'bought')), { count: count() }),
      getAggregateFromServer(query(ref, continued, old), amountAndCount),
      getAggregateFromServer(query(ref, continued, confirmed, old), amountAndCount),
    ])
  ).map((snap) => snap.data());
  const changedCount = oldAhead.count - oldConfirmed.count;
  return {
    heldBack: { amount: toCents(held.amount) / 100, count: held.count },
    wentAhead: ahead.count,
    bought: aheadConfirmed.count + legacy.count,
    changedMind: { amount: Math.max(0, toCents(oldAhead.amount) - toCents(oldConfirmed.amount)) / 100, count: changedCount },
    waitingForOrder: Math.max(0, ahead.count - aheadConfirmed.count - changedCount),
  };
}
