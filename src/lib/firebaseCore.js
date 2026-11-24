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
 * App Check is mandatory for Firebase AI Logic, so it is wired in from day one.
 * - Chrome extension pages: always the debug provider with VITE_APPCHECK_DEBUG_TOKEN.
 *   reCAPTCHA can't run in an extension page; debug tokens are allowed for the hackathon.
 * - Dev: debug provider. A registered debug token from .env.local is used if
 *   present; otherwise the SDK generates one and logs it to the console.
 * - Prod: reCAPTCHA Enterprise.
 */
function setupAppCheck() {
  // MODE is replaced at build time, so in the dashboard build this whole branch
  // (including the debug token) is removed by the minifier.
  const onExtensionPage =
    import.meta.env.MODE === 'extension' && globalThis.location?.protocol === 'chrome-extension:';
  if (onExtensionPage) {
    // Must be set BEFORE initializeAppCheck() is called.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
    return initializeAppCheck(app, {
      provider: debugOnlyProvider('Extension pages use the App Check debug token.'),
      isTokenAutoRefreshEnabled: true,
    });
  }

  const siteKey = import.meta.env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;

  if (import.meta.env.DEV) {
    // Must be set BEFORE initializeAppCheck() is called.
    self.FIREBASE_APPCHECK_DEBUG_TOKEN =
      import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
  }

  let provider;
  if (siteKey) {
    provider = new ReCaptchaEnterpriseProvider(siteKey);
  } else if (import.meta.env.DEV) {
    // In debug mode the SDK uses the debug token and never calls this provider.
    provider = debugOnlyProvider('No reCAPTCHA site key: dev uses the App Check debug token.');
  } else {
    // The hosted dashboard until reCAPTCHA is added (S2). Firestore and Auth don't enforce
    // App Check, so they work; AI Logic does, so the engine skips the cloud route here.
    console.info(
      '[firebase] No reCAPTCHA site key, so App Check is off on this site. Firestore and sign-in work; ' +
        'the AI Logic cloud route is unavailable here.'
    );
    return null;
  }

  return initializeAppCheck(app, {
    provider,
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
