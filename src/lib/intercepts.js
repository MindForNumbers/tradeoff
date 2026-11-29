import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { readRoute } from './decisionRoutes';
import { db } from './firebase';
import { normalizeDecision } from './wrappedStats';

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
