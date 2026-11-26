import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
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
 * Routes: see decisionRoutes.js ('pending' is new in step 3.7).
 */

const interceptsRef = (uid) => collection(db, 'users', uid, 'intercepts');

const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Live total of "saved" decisions: calls onData({ total, count }). */
export function subscribeToSavedTotal(uid, onData, onError) {
  return onSnapshot(
    query(interceptsRef(uid), where('decision', '==', 'saved')),
    (snapshot) => {
      let cents = 0;
      let count = 0;
      for (const d of snapshot.docs) {
        const amount = d.get('amount');
        if (!isAmount(amount)) continue;
        cents += Math.round(amount * 100); // sum in cents: no floating-point drift
        count += 1;
      }
      onData({ total: cents / 100, count });
    },
    onError
  );
}

/** Live list of the most recent decisions (newest first). */
export function subscribeToRecentDecisions(uid, onData, onError, max = 10) {
  return onSnapshot(
    query(interceptsRef(uid), orderBy('createdAt', 'desc'), limit(max)),
    (snapshot) => {
      onData(
        snapshot.docs.map((d) => {
          const data = d.data({ serverTimestamps: 'estimate' });
          return {
            id: d.id,
            decision: data.decision === 'saved' || data.decision === 'continued' ? data.decision : 'bought',
            confirmed: typeof data.confirmed === 'boolean' ? data.confirmed : null,
            amount: isAmount(data.amount) ? data.amount : 0,
            itemName: typeof data.itemName === 'string' ? data.itemName : '',
            store: typeof data.store === 'string' ? data.store : '',
            goalName: typeof data.goalName === 'string' ? data.goalName : null,
            route: readRoute(data.route),
            createdAt: data.createdAt?.toDate?.() ?? null,
          };
        })
      );
    },
    onError
  );
}

/**
 * Live list of "Ignore & Buy" decisions (decision 'continued'): { amount, confirmed,
 * createdAt }, for counting "Didn't buy" (no order confirmation within 24 hours).
 */
export function subscribeToContinued(uid, onData, onError) {
  return onSnapshot(
    query(interceptsRef(uid), where('decision', '==', 'continued')),
    (snapshot) => {
      onData(
        snapshot.docs.map((d) => {
          const data = d.data({ serverTimestamps: 'estimate' });
          return {
            decision: 'continued',
            amount: isAmount(data.amount) ? data.amount : 0,
            confirmed: typeof data.confirmed === 'boolean' ? data.confirmed : null,
            createdAt: data.createdAt?.toDate?.() ?? null,
          };
        })
      );
    },
    onError
  );
}


/**
 * Live decision history for the Wrapped card and the calm-day streak: the newest `max`
 * decisions as normalizeDecision() records (wrappedStats.js), newest first.
 */
export function subscribeToDecisionHistory(uid, onData, onError, max = 500) {
  return onSnapshot(
    query(interceptsRef(uid), orderBy('createdAt', 'desc'), limit(max)),
    (snapshot) => {
      onData(
        snapshot.docs.map((d) => {
          const data = d.data({ serverTimestamps: 'estimate' });
          return normalizeDecision({ ...data, createdAt: data.createdAt?.toDate?.() ?? null });
        })
      );
    },
    onError
  );
}
