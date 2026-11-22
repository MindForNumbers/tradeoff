import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';

/*
 * Per-user settings on users/{uid}. The Chrome extension reads monthlySavings
 * from the same document (extension/offscreen/userData.js).
 */

const userRef = (uid) => doc(db, 'users', uid);

/** Live-subscribe to the user's settings. Calls onData({ monthlySavings: number | null }). */
export function subscribeToSettings(uid, onData, onError) {
  return onSnapshot(
    userRef(uid),
    (snap) => {
      const value = snap.exists() ? snap.get('monthlySavings') : undefined;
      onData({ monthlySavings: typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null });
    },
    onError
  );
}

export function saveMonthlySavings(uid, monthlySavings) {
  return setDoc(userRef(uid), { monthlySavings, updatedAt: serverTimestamp() }, { merge: true });
}
