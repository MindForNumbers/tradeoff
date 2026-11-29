import { deleteField, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { parseCheckin } from './checkin';
import { MAX_RULES, parseRules } from './coachRules';
import { db } from './firebase';
import { parseTheme } from './theme.js';

/*
 * Per-user settings on users/{uid}. The Chrome extension reads monthlySavings and the Coach
 * rules from the same document (extension/offscreen/userData.js).
 */

const userRef = (uid) => doc(db, 'users', uid);

/**
 * Live-subscribe to the user's settings. Calls onData({ monthlySavings: number | null, rules,
 * agentCloudStores (I5, off by default), checkin (I5: { day, time, enabled } | null) }).
 */
export function subscribeToSettings(uid, onData, onError) {
  return onSnapshot(
    userRef(uid),
    (snap) => {
      const value = snap.exists() ? snap.get('monthlySavings') : undefined;
      onData({
        monthlySavings: typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null,
        rules: parseRules(snap.exists() ? snap.get('rules') : undefined),
        agentCloudStores: snap.exists() && snap.get('agentCloudStores') === true,
        checkin: parseCheckin(snap.exists() ? snap.get('checkin') : null),
        tone: snap.exists() && ['gentle', 'direct', 'tough'].includes(snap.get('tone')) ? snap.get('tone') : null,
        // Light / dark (shared with the extension), or null when it was never set.
        theme: snap.exists() ? parseTheme(snap.get('theme')) : null,
        // Onboarding: the first-sign-in setup was finished or skipped; the Home checklist was dismissed.
        setupDone: snap.exists() && snap.get('setupDone') === true,
        checklistDismissed: snap.exists() && snap.get('checklistDismissed') === true,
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

/** "Let the cloud coach see store names" (I5): off unless the user turns it on. */
export function saveAgentCloudStores(uid, on) {
  if (typeof on !== 'boolean') return Promise.reject(new Error('expected on or off'));
  return setDoc(userRef(uid), { agentCloudStores: on, updatedAt: serverTimestamp() }, { merge: true });
}

/** The weekly check-in reminder (I5): a valid { day, time, enabled }, or null to remove it. */
export function saveCheckin(uid, checkin) {
  if (checkin === null) return setDoc(userRef(uid), { checkin: deleteField(), updatedAt: serverTimestamp() }, { merge: true });
  const clean = parseCheckin(checkin);
  if (!clean) return Promise.reject(Object.assign(new Error('That reminder isn’t valid.'), { code: 'invalid-checkin' }));
  return setDoc(userRef(uid), { checkin: clean, updatedAt: serverTimestamp() }, { merge: true });
}

/** The reality check's tone (the extension popup sets the same field). */
export function saveTone(uid, tone) {
  if (!['gentle', 'direct', 'tough'].includes(tone)) return Promise.reject(new Error('unknown tone'));
  return setDoc(userRef(uid), { tone, updatedAt: serverTimestamp() }, { merge: true });
}

/** Onboarding flags: { setupDone?: true, checklistDismissed?: boolean }. */
export function saveOnboarding(uid, flags) {
  const clean = {};
  if (flags.setupDone === true) clean.setupDone = true;
  if (typeof flags.checklistDismissed === 'boolean') clean.checklistDismissed = flags.checklistDismissed;
  return setDoc(userRef(uid), { ...clean, updatedAt: serverTimestamp() }, { merge: true });
}

/** Light / dark: 'system', 'light' or 'dark' (the extension popup sets the same field). */
export function saveTheme(uid, theme) {
  if (!parseTheme(theme)) return Promise.reject(new Error('unknown theme'));
  return setDoc(userRef(uid), { theme, updatedAt: serverTimestamp() }, { merge: true });
}
