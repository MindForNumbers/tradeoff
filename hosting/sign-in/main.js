/*
 * Hosted sign-in page for the TradeOff Chrome extension (Firebase Hosting:
 * https://<project>.web.app/extension-sign-in.html).
 *
 * The extension opens this page in a small window. The user signs in with Google
 * here (a normal web page, so the Firebase popup works), and the page sends only the
 * Google ID token to the TradeOff extension, by its fixed ID. The extension accepts
 * it only from this page (externally_connectable + sender checks) and signs in to
 * Firebase with it. This page keeps no session: Auth state is in memory and is
 * signed out right after the hand-off.
 */
import './sign-in.css';
import {
  browserPopupRedirectResolver,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import { app } from '../../src/lib/firebaseCore.js';
import { EXTENSION_ID, MSG_CREDENTIAL } from '../../extension/src/messages.js';

const auth = initializeAuth(app, {
  persistence: inMemoryPersistence,
  popupRedirectResolver: browserPopupRedirectResolver,
});
const provider = new GoogleAuthProvider();
provider.setCustomParameters({ prompt: 'select_account' });

const button = document.getElementById('sign-in');
const status = document.getElementById('status');

function show(text, tone = 'muted') {
  status.textContent = text;
  status.className = `mt-4 text-sm ${{ muted: 'text-zinc-400', ok: 'text-emerald-300', error: 'text-rose-300' }[tone]}`;
}

// chrome.runtime.sendMessage only exists here if an installed extension lists this
// site in externally_connectable, i.e. TradeOff is installed and enabled.
const extensionApi = globalThis.chrome?.runtime?.sendMessage ? globalThis.chrome.runtime : null;
if (!extensionApi) {
  button.disabled = true;
  show('Open this page from the TradeOff extension in Chrome. The extension isn’t installed or is turned off.', 'error');
}

function friendlyError(err) {
  switch (err?.code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google window. Allow pop-ups for this page and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is turned off for this project.';
    default:
      return err?.message || 'Sign-in failed. Please try again.';
  }
}

button.addEventListener('click', async () => {
  button.disabled = true;
  show('Waiting for Google…');
  try {
    const result = await signInWithPopup(auth, provider);
    const idToken = GoogleAuthProvider.credentialFromResult(result)?.idToken;
    if (!idToken) throw new Error('Google didn’t return a sign-in token. Please try again.');

    show('Signing in the extension…');
    const reply = await extensionApi.sendMessage(EXTENSION_ID, { type: MSG_CREDENTIAL, idToken });
    if (!reply?.ok) throw new Error(reply?.error?.message || 'The extension didn’t accept the sign-in.');

    show(`Signed in as ${reply.result?.displayName ?? 'you'}. You can close this window.`, 'ok');
    button.hidden = true;
  } catch (err) {
    const silent = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request'];
    if (silent.includes(err?.code)) show('');
    else show(friendlyError(err), 'error');
    button.disabled = false;
  } finally {
    await signOut(auth).catch(() => {}); // this page keeps no session
  }
});
