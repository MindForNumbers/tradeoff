/*
 * Friendly error lines for the dashboard. Raw Firebase messages ("FirebaseError: Missing or
 * insufficient permissions.") never reach the screen: unknown errors get a plain sentence, and
 * the raw error is logged only in development builds (npm run dev).
 */

const GENERIC = {
  auth: 'Sign-in didn’t work. Please try again.',
  firestore: 'Something went wrong while saving or loading your data. Please try again.',
  engine: 'The reality check couldn’t run just now. Please try again.',
};

/** Logs the raw error in development builds only. */
export function logRawError(context, err) {
  if (import.meta.env?.DEV) console.warn(`[TradeOff] ${context}:`, err);
}

export function friendlyAuthError(err) {
  switch (err?.code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'Sign-in isn’t allowed on this address yet. Open TradeOff from its usual address.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in isn’t switched on for TradeOff yet.';
    case 'auth/firebase-app-check-token-is-invalid':
      return 'TradeOff couldn’t verify this browser. Reload the page and try again.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Wait a minute and try again.';
    default:
      return GENERIC.auth;
  }
}

export function friendlyFirestoreError(err) {
  switch (err?.code) {
    case 'permission-denied':
      return 'TradeOff couldn’t access your data. Sign out and back in, then try again.';
    case 'unavailable':
      return 'Can’t reach TradeOff right now. Check your connection.';
    case 'failed-precondition':
      return 'Your data isn’t ready yet. Reload the page in a moment.';
    case 'resource-exhausted':
      return 'TradeOff is busy right now. Try again in a few minutes.';
    case 'unauthenticated':
      return 'You’ve been signed out. Sign in again to continue.';
    default:
      return GENERIC.firestore;
  }
}

/** The Engine Lab's errors: known engine failures by name, else a plain sentence. */
export function friendlyEngineError(err) {
  switch (err?.name) {
    case 'CloudUnavailableError':
      return 'The cloud route isn’t available on this page, and Gemini Nano couldn’t answer.';
    case 'TimeoutError':
      return 'The reality check took too long. Please try again.';
    default:
      return err?.code ? friendlyFirestoreError(err) : GENERIC.engine;
  }
}
