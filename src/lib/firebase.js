import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  CustomProvider,
} from 'firebase/app-check';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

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

/**
 * App Check is mandatory for Firebase AI Logic, so it is wired in from day one.
 * - Dev: debug provider. A registered debug token from .env.local is used if
 *   present; otherwise the SDK generates one and logs it to the console.
 * - Prod: reCAPTCHA Enterprise.
 */
function setupAppCheck() {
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
    provider = new CustomProvider({
      getToken: () =>
        Promise.reject(new Error('No reCAPTCHA site key: dev uses the App Check debug token.')),
    });
  } else {
    console.error(
      '[firebase] VITE_RECAPTCHA_ENTERPRISE_SITE_KEY is missing. App Check is disabled, ' +
        'so enforced services (AI Logic, Firestore) will reject requests.'
    );
    return null;
  }

  return initializeAppCheck(app, {
    provider,
    isTokenAutoRefreshEnabled: true,
  });
}

export const appCheck = isFirstInit ? setupAppCheck() : null;

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const db = getFirestore(app);