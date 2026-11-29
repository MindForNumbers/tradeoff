import { useCallback, useEffect, useRef, useState } from 'react';
import { ExtensionStatus, InstallSteps } from '../components/Onboarding';
import { Link, Logo, PageHeader } from '../components/ui';
import { watchExtension } from '../lib/extensionLink';
import { card, focusRing, primaryButton } from '../lib/format';
import { useTitle } from '../lib/router';

/**
 * The page the extension opens once, right after it's installed (and the checklist's "how to"):
 * what to do next. Works signed in (inside the dashboard) and signed out (with a sign-in button).
 */
export function WelcomeContent({ extension, onRecheck, signedIn, onSignIn, signInPending }) {
  useTitle('Welcome');
  return (
    <div className="space-y-6">
      <PageHeader title="Welcome to TradeOff" subtitle="A pause at checkout that shows what a purchase costs your goals. Here’s how to set it up." />
      <section aria-labelledby="welcome-ext" className={`${card} p-5 sm:p-6`}>
        <h2 id="welcome-ext" className="text-base font-semibold text-white">
          The extension
        </h2>
        <div className="mt-2">
          <ExtensionStatus extension={extension} onRecheck={onRecheck} />
        </div>
        <InstallSteps extension={extension} />
      </section>
      <section aria-labelledby="welcome-dash" className={`${card} p-5 sm:p-6`}>
        <h2 id="welcome-dash" className="text-base font-semibold text-white">
          The dashboard
        </h2>
        <p className="mt-1 text-sm text-zinc-400">Your goals and monthly savings live here; the extension compares every checkout with them.</p>
        <div className="mt-4">
          {signedIn ? (
            <Link to="/" className={primaryButton}>
              Go to your dashboard
            </Link>
          ) : (
            <button type="button" onClick={onSignIn} disabled={signInPending} className={primaryButton}>
              {signInPending ? 'Opening Google…' : 'Sign in with Google'}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

/** Signed out: the welcome page on its own, with its own extension check. */
export function StandaloneWelcome({ onSignIn, signInPending, error }) {
  const [extension, setExtension] = useState({ status: 'checking', installed: false, signedIn: null, version: null, signInCheck: 'checking' });
  const stopWatch = useRef(null);
  const recheck = useCallback(() => {
    stopWatch.current?.();
    stopWatch.current = watchExtension(setExtension);
  }, []);
  useEffect(() => {
    recheck();
    window.addEventListener('focus', recheck);
    return () => {
      window.removeEventListener('focus', recheck);
      stopWatch.current?.();
    };
  }, [recheck]);
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <a href="/" className={`inline-block rounded-xl ${focusRing}`}>
        <Logo />
      </a>
      <div className="mt-8">
        <WelcomeContent extension={extension} onRecheck={recheck} signedIn={false} onSignIn={onSignIn} signInPending={signInPending} />
        {error && (
          <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}
