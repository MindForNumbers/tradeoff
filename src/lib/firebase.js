import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { app } from './firebaseCore';

// The app and App Check are set up in firebaseCore.js (also used by the Chrome
// extension). This file adds the dashboard-only services: Auth and Firestore.
export { app, appCheck } from './firebaseCore';

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const db = getFirestore(app);
