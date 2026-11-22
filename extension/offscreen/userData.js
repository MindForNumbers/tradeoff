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
import { collection, doc, getDoc, getDocs, getFirestore, orderBy, query } from 'firebase/firestore';
import { app } from '../../src/lib/firebaseCore.js';
import { DEFAULT_MONTHLY_SAVINGS } from '../../src/lib/opportunityMath.js';

const auth = getAuth(app);
const db = getFirestore(app);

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
