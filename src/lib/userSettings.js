import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { MAX_RULES, parseRules } from './coachRules';
import { db } from './firebase';

/*
 * Per-user settings on users/{uid}. The Chrome extension reads monthlySavings and the Coach
 * rules from the same document (extension/offscreen/userData.js).
 */

const userRef = (uid) => doc(db, 'users', uid);

/** Live-subscribe to the user's settings. Calls onData({ monthlySavings: number | null, rules }). */
export function subscribeToSettings(uid, onData, onError) {
  return onSnapshot(
    userRef(uid),
    (snap) => {
      const value = snap.exists() ? snap.get('monthlySavings') : undefined;
      onData({
        monthlySavings: typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null,
        rules: parseRules(snap.exists() ? snap.get('rules') : undefined),
      });
    },
    onError
  );
}

export function saveMonthlySavings(uid, monthlySavings) {
  return setDoc(userRef(uid), { monthlySavings, updatedAt: serverTimestamp() }, { merge: true });
}

/**
 * Saves the Coach rules (users/{uid}.rules). Every rule must pass parseRules (the same bounds as
 * firestore.rules); anything else is refused here before it reaches Firestore.
 */
export function saveRules(uid, rules) {
  const clean = parseRules(rules);
  if (clean.length !== rules.length || rules.length > MAX_RULES) {
    return Promise.reject(Object.assign(new Error('That rule isn’t valid.'), { code: 'invalid-rule' }));
  }
  return setDoc(userRef(uid), { rules: clean, updatedAt: serverTimestamp() }, { merge: true });
}
