import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { readRoute } from './decisionRoutes';
import { db } from './firebase';

/*
 * Checkout decisions saved by the Chrome extension: users/{uid}/intercepts/{id}
 *   decision ('saved' | 'bought'), amount, goalId, goalName, store, itemName,
 *   route ('on-device' | 'cloud' | 'pending' | 'fallback'), validated, daysDelayed,
 *   percentOfRemaining, createdAt, revisitAfter (saved only)
 * Written only by the extension (create-only rules); the dashboard reads them.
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
            decision: data.decision === 'saved' ? 'saved' : 'bought',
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
