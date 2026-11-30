/*
 * Firebase Auth + Firestore for the extension. Runs only in the offscreen document,
 * where the session persists (IndexedDB) across pages, tabs and browser restarts.
 *
 * Auth comes from firebase/auth/web-extension: the MV3 build, which never loads
 * remote code. It can't open the Google popup, so sign-in uses a Google ID token
 * from the hosted sign-in page (see background.js) with signInWithCredential.
 */
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithCredential,
  signOut,
} from 'firebase/auth/web-extension';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { app } from '../../src/lib/firebaseCore.js';
import { DEFAULT_MONTHLY_SAVINGS, sanitizeText } from '../../src/lib/opportunityMath.js';
import { computeStreak, normalizeDecision } from '../../src/lib/wrappedStats.js';
import { parseRules } from '../../src/lib/coachRules.js';
import { parseCheckin } from '../../src/lib/checkin.js';
import { MSG_CHECKIN_SETTINGS, MSG_DECISION_SETTLED, MSG_THEME_SETTINGS, THEMES, TONES } from '../src/messages.js';
import { pickDecisionToConfirm } from '../src/confirmations.js';
import { followQueuedWrite, reportLostDecision, writeErrorCode } from './decisionLog.js';
import { writeWithOneRetry } from './retry.js';

const auth = getAuth(app);
const db = getFirestore(app);

const LOG = '[TradeOff engine]';
const MAX_AMOUNT = 1e9;
const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_AMOUNT;

/** Resolves once Auth has restored the saved session (or found none). */
const authReady = auth.authStateReady();

/** Calls `listener(user | null)` on every sign-in or sign-out after the initial restore. */
export function onAuthChange(listener) {
  let initial = true;
  return onAuthStateChanged(auth, (user) => {
    if (initial) {
      initial = false;
      return;
    }
    listener(user);
  });
}

export async function signInWithGoogleIdToken(idToken) {
  let result;
  try {
    result = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
  } catch (err) {
    // Firebase's message can echo the whole ID token: pass on only the error code.
    const code = typeof err?.code === 'string' ? err.code : 'auth/unknown';
    throw Object.assign(new Error(`Firebase sign-in failed (${code}).`), { name: 'SignInError' });
  }
  return { displayName: displayNameOf(result.user) };
}

export async function signOutUser() {
  await signOut(auth);
  return { signedIn: false };
}

function displayNameOf(user) {
  return String(user.displayName || user.email || 'you').slice(0, 200);
}

/**
 * Everything the overlay needs: sign-in state, unfinished goals (newest first),
 * and monthly savings. Only fields the overlay uses leave this document.
 */
export async function loadContext() {
  await authReady;
  const user = auth.currentUser;
  if (!user) return { signedIn: false };

  const [goalsSnap, userSnap] = await Promise.all([
    getDocs(query(collection(db, 'users', user.uid, 'goals'), orderBy('createdAt', 'desc'))),
    getDoc(doc(db, 'users', user.uid)),
  ]);

  const goals = goalsSnap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .filter(
      (g) =>
        typeof g.goalName === 'string' &&
        g.goalName.trim() !== '' &&
        isAmount(g.goalTarget) &&
        isAmount(g.goalCurrent) &&
        g.goalTarget > g.goalCurrent // unfinished goals only
    )
    .slice(0, 200)
    .map((g) => ({
      id: g.id,
      goalName: g.goalName.slice(0, 200),
      goalTarget: g.goalTarget,
      goalCurrent: g.goalCurrent,
    }));

  const saved = userSnap.exists() ? userSnap.get('monthlySavings') : undefined;
  const hasSaved = isAmount(saved) && saved > 0;

  return {
    signedIn: true,
    user: { displayName: displayNameOf(user) },
    goals,
    monthlySavings: hasSaved ? saved : DEFAULT_MONTHLY_SAVINGS,
    monthlySavingsIsDefault: !hasSaved,
  };
}

/* ---------- tone (users/{uid}.tone, set in the popup) ---------- */

let userTone = null; // 'gentle' | 'direct' | 'tough', or null for the Remote Config default
let userRules = []; // the Coach rules (users/{uid}.rules), validated by parseRules
let userCheckin = null; // the weekly check-in reminder (users/{uid}.checkin), or null
let stopToneWatch = null;

/** Tells the background users/{uid}.theme changed, so it stores it on this device. */
let userTheme = null;
function announceTheme(next) {
  if (!THEMES.includes(next) || next === userTheme) return;
  userTheme = next;
  chrome.runtime.sendMessage({ type: MSG_THEME_SETTINGS, theme: next }).catch(() => {});
}

/** Saves light / dark to users/{uid}.theme. `theme` was checked (checkThemeRequest). Signed out: not saved. */
export async function saveUserTheme(theme) {
  await authReady;
  const user = auth.currentUser;
  if (!user) return { saved: false };
  userTheme = theme; // the popup already stored it on this device: no need to announce it back
  await withTimeout(setDoc(doc(db, 'users', user.uid), { theme, updatedAt: serverTimestamp() }, { merge: true }), 8000);
  return { saved: true };
}

/** Tells the background the weekly check-in changed, so it can set or clear the alarm. */
function announceCheckin(next) {
  if (JSON.stringify(next) === JSON.stringify(userCheckin)) return;
  userCheckin = next;
  chrome.runtime.sendMessage({ type: MSG_CHECKIN_SETTINGS, checkin: next }).catch(() => {});
}

// Keep the signed-in user's tone and Coach rules current, so a run or a checkout never waits
// for a Firestore read.
onAuthStateChanged(auth, (user) => {
  stopToneWatch?.();
  stopToneWatch = null;
  userTone = null;
  userRules = [];
  userTheme = null;
  if (!user) {
    announceCheckin(null);
    return;
  }
  stopToneWatch = onSnapshot(
    doc(db, 'users', user.uid),
    (snap) => {
      const tone = snap.exists() ? snap.get('tone') : null;
      userTone = TONES.includes(tone) ? tone : null;
      userRules = parseRules(snap.exists() ? snap.get('rules') : undefined);
      announceCheckin(parseCheckin(snap.exists() ? snap.get('checkin') : null));
      announceTheme(snap.exists() ? snap.get('theme') : null);
    },
    (err) => console.info(`${LOG} couldn't watch the user settings (${err?.code ?? err?.message})`)
  );
});

/** The weekly check-in for the background at startup (read once), or null. */
export async function getCheckin() {
  await authReady;
  const user = auth.currentUser;
  if (!user) return { checkin: null };
  const snap = await getDoc(doc(db, 'users', user.uid));
  return { checkin: parseCheckin(snap.exists() ? snap.get('checkin') : null) };
}

/** The signed-in user's Coach rules (already validated), or [] when signed out. */
export function getUserRules() {
  return auth.currentUser ? userRules : [];
}

/**
 * Today's confirmed purchases in dollars (the daily cap rule): "Buy anyway" decisions made
 * today that an order confirmation page confirmed. Read only. Null when signed out.
 */
export async function loadTodayConfirmedTotal() {
  await authReady;
  const user = auth.currentUser;
  if (!user) return null;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const snap = await getDocs(query(collection(db, 'users', user.uid, 'intercepts'), where('createdAt', '>=', Timestamp.fromDate(start))));
  let cents = 0;
  for (const d of snap.docs) {
    if (d.get('decision') === 'continued' && d.get('confirmed') === true && isAmount(d.get('amount'))) cents += Math.round(d.get('amount') * 100);
  }
  return cents / 100;
}

/** The newest decisions as normalizeDecision() records (the devil's advocate line). Read only. */
export async function loadRecentDecisions(max = 60) {
  await authReady;
  const user = auth.currentUser;
  if (!user) return null;
  const snap = await getDocs(query(collection(db, 'users', user.uid, 'intercepts'), orderBy('createdAt', 'desc'), limit(max)));
  return snap.docs.map((d) => {
    const data = d.data({ serverTimestamps: 'estimate' });
    return normalizeDecision({ ...data, createdAt: data.createdAt?.toDate?.() ?? null });
  });
}

/** The signed-in user's tone, or null (use the Remote Config default). */
export function getUserTone() {
  return auth.currentUser ? userTone : null;
}

/** Saves the user's tone. `tone` comes from parseToneRequest() (already validated). */
export async function saveUserTone(tone) {
  await authReady;
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error('Sign in to choose a tone.'), { name: 'SignedOut' });
  await withTimeout(
    setDoc(doc(db, 'users', user.uid), { tone, updatedAt: serverTimestamp() }, { merge: true }),
    8000
  );
  userTone = tone;
  return { tone };
}

/* ---------- popup status ---------- */

const SAVES_TIMEOUT_MS = 4000;

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error(`No answer in ${ms} ms`), { name: 'Timeout' })), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Today's and all-time "saved" decisions: { today: { count, amount }, total: { count, amount } }. */
/**
 * The calm-day streak for the popup (wrappedStats.js computeStreak): read only, from the newest
 * 500 decisions. { current, best, started }.
 */
async function loadStreak(uid) {
  const snap = await getDocs(query(collection(db, 'users', uid, 'intercepts'), orderBy('createdAt', 'desc'), limit(500)));
  const records = snap.docs.map((d) => {
    const data = d.data({ serverTimestamps: 'estimate' });
    return normalizeDecision({ ...data, createdAt: data.createdAt?.toDate?.() ?? null });
  });
  return computeStreak(records, new Date());
}

async function loadSaves(uid) {
  const snap = await getDocs(query(collection(db, 'users', uid, 'intercepts'), where('decision', '==', 'saved')));
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  let todayCents = 0;
  let todayCount = 0;
  let totalCents = 0;
  let totalCount = 0;
  for (const d of snap.docs) {
    const amount = d.get('amount');
    if (!isAmount(amount) || amount === 0) continue;
    const cents = Math.round(amount * 100); // sum in cents: no floating-point drift
    totalCents += cents;
    totalCount += 1;
    const at = d.get('createdAt')?.toDate?.();
    if (at && at >= startOfToday) {
      todayCents += cents;
      todayCount += 1;
    }
  }
  return {
    today: { count: todayCount, amount: todayCents / 100 },
    total: { count: totalCount, amount: totalCents / 100 },
  };
}

/** Whether someone is signed in (no Firestore reads), once Firebase Auth has settled. */
export async function isSignedIn() {
  await authReady;
  return Boolean(auth.currentUser);
}

/**
 * The account part of the popup's status. `defaultTone` is the Remote Config tone.
 * Saves are null if Firestore is slow or failing; the rest still shows.
 */
export async function loadAccountStatus(defaultTone) {
  await authReady;
  const user = auth.currentUser;
  if (!user) return { signedIn: false, defaultTone };

  const [goals, saves, tone, streak] = await Promise.all([
    withTimeout(loadContext(), SAVES_TIMEOUT_MS)
      .then((ctx) => (ctx.signedIn ? ctx.goals.length : 0))
      .catch(() => 0),
    withTimeout(loadSaves(user.uid), SAVES_TIMEOUT_MS).catch((err) => {
      console.info(`${LOG} popup: couldn't load saves (${err?.code ?? err?.message})`);
      return null;
    }),
    withTimeout(getDoc(doc(db, 'users', user.uid)), SAVES_TIMEOUT_MS)
      .then((snap) => (snap.exists() ? snap.get('tone') : null))
      .catch(() => userTone),
    withTimeout(loadStreak(user.uid), SAVES_TIMEOUT_MS).catch((err) => {
      console.info(`${LOG} popup: couldn't load the streak (${err?.code ?? err?.message})`);
      return null;
    }),
  ]);

  return {
    signedIn: true,
    streak,
    displayName: displayNameOf(user),
    goalsCount: goals,
    defaultTone,
    tone: TONES.includes(tone) ? tone : null,
    saves,
  };
}

/* ---------- decisions ---------- */

const REVISIT_AFTER_MS = 24 * 60 * 60 * 1000;

/**
 * Saves one overlay decision to users/{uid}/intercepts/{id}. `record` comes from
 * parseDecisionRecord() (already validated); the uid always comes from Auth, never
 * from the message. Retries once, then logs. Never throws: the overlay doesn't wait.
 */
export async function recordDecision(record) {
  await authReady;
  const user = auth.currentUser;
  if (!user) {
    reportLostDecision('offscreen', `signed out in the extension (${record.decision})`);
    return { saved: false, reason: 'signed-out' };
  }

  const data = {
    decision: record.decision,
    amount: Math.round(record.amount * 100) / 100,
    goalId: record.goalId,
    goalName: record.goalName === null ? null : sanitizeText(record.goalName, 200) || 'your goal',
    store: sanitizeText(record.store, 120),
    itemName: sanitizeText(record.itemName, 200),
    route: record.route,
    validated: record.validated,
    daysDelayed: record.daysDelayed,
    percentOfRemaining: record.percentOfRemaining,
    intent: record.intent ?? null,
    impulseLevel: record.impulseLevel ?? null,
    createdAt: serverTimestamp(),
    // "Wait 24 hours": when to check back. No money moved, so goalCurrent is unchanged.
    ...(record.decision === 'saved' ? { revisitAfter: Timestamp.fromMillis(Date.now() + REVISIT_AFTER_MS) } : {}),
  };

  // One document id for both attempts, so a retry can never create a second record.
  const ref = doc(collection(db, 'users', user.uid, 'intercepts'));
  const result = await writeWithOneRetry(() => setDoc(ref, data));

  if (result.ok) {
    console.info(`${LOG} decision saved (${data.decision}, ${data.amount})`, { id: ref.id, attempts: result.attempts });
    return { saved: true, id: ref.id };
  }
  if (result.queued) {
    // Still queued in this document: it's sent when Firestore answers, and lost if this document
    // closes first. How it ends is logged (saved late, or lost).
    console.warn(`${LOG} decision queued (${data.decision}): Firestore hasn't answered yet; it will be sent when back online.`, { id: ref.id });
    // The background shows how it ended (store-page toast, popup): tradeoff:decision-settled.
    followQueuedWrite(result.pending, { id: ref.id, decision: data.decision }).then(({ saved, code }) =>
      chrome.runtime.sendMessage({ type: MSG_DECISION_SETTLED, id: ref.id, saved, code }).catch(() => {})
    );
    return { saved: false, reason: 'queued', id: ref.id };
  }
  const code = writeErrorCode(result.error);
  reportLostDecision('Firestore', `refused after ${result.attempts} attempts (${code}, ${data.decision})`, { log: console.error, detail: { id: ref.id } });
  return { saved: false, reason: 'error', error: code };
}

/* ---------- order confirmations ---------- */

const RECENT_FOR_CONFIRMATION = 30;

/**
 * An order confirmation page was seen on `store` with this order total (or null): marks the
 * matching "Buy anyway" decision (see pickDecisionToConfirm) as confirmed. Writes only
 * confirmed: true and confirmedAt, once per decision (the rules allow nothing else).
 * Returns { confirmed: true } or { confirmed: false, reason }.
 */
export async function confirmDecision({ store, total }) {
  await authReady;
  const user = auth.currentUser;
  if (!user) return { confirmed: false, reason: 'signed out' };
  const name = sanitizeText(store, 120); // stored the same way in recordDecision()
  const snap = await getDocs(
    query(collection(db, 'users', user.uid, 'intercepts'), orderBy('createdAt', 'desc'), limit(RECENT_FOR_CONFIRMATION))
  );
  const records = snap.docs.map((d) => ({
    id: d.id,
    decision: d.get('decision'),
    store: d.get('store'),
    amount: d.get('amount'),
    confirmed: d.get('confirmed'),
    // 'estimate': a decision whose server timestamp hasn't come back yet (just made with Buy
    // anyway, moments before the confirmation page opened) still counts, at its local time.
    createdAt: d.get('createdAt', { serverTimestamps: 'estimate' })?.toMillis?.() ?? null,
  }));
  const pick = pickDecisionToConfirm(records, { store: name, total });
  if (!pick.id) {
    console.info(`${LOG} order confirmation: nothing marked (${pick.reason})`);
    return { confirmed: false, reason: pick.reason };
  }
  const ref = doc(db, 'users', user.uid, 'intercepts', pick.id);
  const result = await writeWithOneRetry(() => updateDoc(ref, { confirmed: true, confirmedAt: serverTimestamp() }));
  if (result.ok || result.queued) {
    console.info(`${LOG} order confirmation: decision marked as bought`, { id: pick.id });
    return { confirmed: true };
  }
  console.warn(`${LOG} order confirmation: couldn't mark the decision`, result.error);
  return { confirmed: false, reason: 'error' };
}

