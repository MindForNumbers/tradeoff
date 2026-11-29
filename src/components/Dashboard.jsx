import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { useAuth } from '../hooks/useAuth';
import { auth, googleProvider } from '../lib/firebase';
import { focusRing } from '../lib/format';
import { friendlyAuthError, logRawError } from '../lib/friendlyErrors';
import { useRoute } from '../lib/router';
import { StandaloneWelcome } from '../pages/Welcome';
import AppShell from './AppShell';
import DashboardProvider from './DashboardData';
import { Backdrop, FullScreenLoader, Logo, Spinner } from './ui';

/*
 * The dashboard: signed out, the sign-in screen (or the welcome page the extension opens after it's
 * installed); signed in, the app shell with its pages (components/AppShell.jsx), all reading one
 * set of live data (components/DashboardData.jsx).
 */
export default function Dashboard() {
  const user = useAuth();
  const route = useRoute();
  const signIn = useSignIn();

  if (user === undefined) return <FullScreenLoader />;
  if (!user) {
    return route === '/welcome' ? (
      <Backdrop>
        <StandaloneWelcome onSignIn={signIn.run} signInPending={signIn.pending} error={signIn.error} />
      </Backdrop>
    ) : (
      <SignInScreen signIn={signIn} />
    );
  }
  return (
    <DashboardProvider key={user.uid} user={user}>
      <AppShell />
    </DashboardProvider>
  );
}

function useSignIn() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function run() {
    setError('');
    setPending(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const silent = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request'];
      if (!silent.includes(err?.code)) {
        logRawError('sign-in', err);
        setError(friendlyAuthError(err));
      }
    } finally {
      setPending(false);
    }
  }
  return { run, pending, error };
}

function SignInScreen({ signIn }) {
  return (
    <Backdrop>
      <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <div className="mb-10 flex justify-center">
          <Logo />
        </div>
        <div className="rounded-3xl border border-white/10 bg-zinc-900/60 p-8 shadow-2xl backdrop-blur-xl">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Calculate your true opportunity cost.</h1>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">
            Set the goals that matter to you. Right before you check out, TradeOff shows what that impulse buy really costs: in days, dollars and plans delayed.
          </p>
          <button
            type="button"
            onClick={signIn.run}
            disabled={signIn.pending}
            className={`mt-8 flex w-full items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 text-sm font-medium text-zinc-900 shadow-sm transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`}
          >
            {signIn.pending ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                <path d="M10 17l5-5-5-5" />
                <path d="M15 12H3" />
              </svg>
            )}
            {signIn.pending ? 'Opening Google…' : 'Continue with Google'}
          </button>
          {signIn.error && (
            <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {signIn.error}
            </p>
          )}
          <p className="mt-6 text-center text-xs text-zinc-500">
            New here? After you sign in you can explore with sample data.{' '}
            <a href="/welcome" className={`rounded text-zinc-300 underline decoration-dotted underline-offset-2 hover:text-white ${focusRing}`}>
              How to set up the extension
            </a>
          </p>
        </div>
      </main>
    </Backdrop>
  );
}
