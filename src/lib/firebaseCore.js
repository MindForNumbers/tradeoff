import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  CustomProvider,
} from 'firebase/app-check';

/*
 * Firebase app + App Check only. Shared by the dashboard and the Chrome extension.
 * Auth and Firestore live in firebase.js, so the extension (which imports this file
 * through the engine and remoteConfig.js) never bundles firebase/auth or Firestore.
 */

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

// Fail early with a readable message instead of an opaque Firebase error.
const REQUIRED_KEYS = ['apiKey', 'authDomain', 'projectId', 'appId'];
const missing = REQUIRED_KEYS.filter((key) => !firebaseConfig[key]);
if (missing.length > 0) {
  throw new Error(
    `[firebase] Missing config: ${missing.join(', ')}. ` +
      'Copy your web app config into .env.local and restart `npm run dev`.'
  );
}

// Guard against double initialization during Vite hot reloads.
const isFirstInit = getApps().length === 0;
export const app = isFirstInit ? initializeApp(firebaseConfig) : getApp();

/** Provider for debug-token mode: the SDK uses the debug token and never calls it. */
const debugOnlyProvider = (reason) =>
  new CustomProvider({ getToken: () => Promise.reject(new Error(reason)) });

/**
 * App Check is mandatory for Firebase AI Logic (enforced), so it is wired in from day one.
 * Firestore and Auth don't enforce it yet.
 * - Chrome extension pages: the debug provider with VITE_APPCHECK_DEBUG_TOKEN. reCAPTCHA
 *   can't run in an extension page; debug tokens are allowed for the hackathon. MODE is
 *   replaced at build time, so the extension build contains only this branch (no reCAPTCHA).
 * - Local development (npm run dev, localhost): the debug provider. The reCAPTCHA key only
 *   allows the hosted domains.
 * - Production (the hosted dashboard): reCAPTCHA Enterprise with VITE_RECAPTCHA_ENTERPRISE_SITE_KEY.
 *   That build never contains the debug token (vite.guard.js checks the output).
 */
function setupAppCheck() {
  if (import.meta.env.MODE === 'extension') {
    if (globalThis.location?.protocol !== 'chrome-extension:') return null;
    // Must be set BEFORE initializeAppCheck() is called.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
    return initializeAppCheck(app, {
      provider: debugOnlyProvider('Extension pages use the App Check debug token.'),
      isTokenAutoRefreshEnabled: true,
    });
  }

  if (import.meta.env.DEV) {
    // A registered debug token from .env.local, or one the SDK generates and logs.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
    return initializeAppCheck(app, {
      provider: debugOnlyProvider('Local development uses the App Check debug token.'),
      isTokenAutoRefreshEnabled: true,
    });
  }

  const siteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;
  if (!siteKey) {
    // Firestore and Auth don't enforce App Check, so they work; AI Logic does, so the
    // engine skips the cloud route (see cloudAvailable).
    console.info(
      '[firebase] No reCAPTCHA site key, so App Check is off on this site. Firestore and sign-in work; ' +
        'the AI Logic cloud route is unavailable here.'
    );
    return null;
  }
  return initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(siteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

export const appCheck = isFirstInit ? setupAppCheck() : null;

/**
 * False when this page has no App Check provider (a production build without a reCAPTCHA
 * key, like the hosted dashboard for now). AI Logic enforces App Check, so cloud calls
 * would be rejected; the engine doesn't attempt them.
 */
export const cloudAvailable = !isFirstInit || appCheck !== null;
