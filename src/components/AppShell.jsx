import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { auth } from '../lib/firebase';
import { useDashboard } from '../lib/dashboardContext';
import { focusRing } from '../lib/format';
import { logRawError } from '../lib/friendlyErrors';
import { needsSetup } from '../lib/onboarding';
import { setThemePreference, useThemePreference } from '../lib/themeStore';
import { saveTheme } from '../lib/userSettings';
import { ROUTES, useRoute } from '../lib/router';
import Activity from '../pages/Activity';
import Coach from '../pages/Coach';
import Goals from '../pages/Goals';
import Home from '../pages/Home';
import HowItWorks from '../pages/HowItWorks';
import { WelcomeContent } from '../pages/Welcome';
import Wrapped from '../pages/Wrapped';
import SetupWizard from './SetupWizard';
import { Backdrop, Link, Logo, Spinner, ThemePicker } from './ui';
import { StreakChip } from './WrappedCard';

// Ask TradeOff loads on demand (with the AI engine and firebase/ai), after the first paint.
const AgentPanel = lazy(() => import('./AgentPanel'));

/** The signed-in dashboard: top nav, the page, and Ask TradeOff as a right rail (a panel on narrow screens). */
export default function AppShell() {
  const d = useDashboard();
  const route = useRoute();
  const [askOpen, setAskOpen] = useState(() => window.location.hash === '#ask');
  const openAsk = () => {
    setAskOpen(true);
    setTimeout(() => document.getElementById('agent-input')?.focus(), 50);
  };
  // Opened from the weekly reminder (dashboard#ask): focus the question box.
  useEffect(() => {
    if (window.location.hash === '#ask') setTimeout(() => document.getElementById('agent-input')?.focus({ preventScroll: true }), 400);
  }, []);
  // Escape closes the panel on narrow screens.
  useEffect(() => {
    if (!askOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && setAskOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [askOpen]);

  const showSetup = !d.isSample && needsSetup({ settingsLoading: d.account.loading, goalsLoading: d.goalsLoading, setupDone: d.account.setupDone, goals: d.goals });
  let page;
  if (route === '/activity') page = <Activity />;
  else if (route === '/goals') page = <Goals />;
  else if (route === '/coach') page = <Coach />;
  else if (route === '/wrapped') page = <Wrapped />;
  else if (route === '/how-it-works') page = <HowItWorks />;
  else if (route === '/welcome') page = <WelcomeContent extension={d.extension} onRecheck={d.recheckExtension} signedIn />;
  else page = <Home onAsk={openAsk} />;

  return (
    <Backdrop>
      <a href="#main" className={`sr-only z-50 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-semibold text-zinc-950 focus:not-sr-only focus:fixed focus:left-3 focus:top-3 ${focusRing}`}>
        Skip to content
      </a>
      <TopNav route={route} />
      {d.isSample && <SampleBanner />}
      <ErrorBanner errors={d.errors} />

      <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:grid lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <main id="main" tabIndex={-1} className="min-w-0 py-6 pb-24 focus:outline-none lg:pb-10">
          {page}
        </main>
        <aside
          aria-label="Ask TradeOff"
          className={`${askOpen ? 'fixed inset-0 z-40 flex bg-zinc-950' : 'hidden'} lg:sticky lg:top-[4.5rem] lg:z-auto lg:my-6 lg:flex lg:h-[calc(100dvh-6rem)] lg:bg-transparent`}
        >
          <div className="flex w-full min-h-0 flex-col overflow-hidden lg:rounded-3xl lg:border lg:border-white/10 lg:bg-zinc-900/60 lg:backdrop-blur-xl">
            <Suspense
              fallback={
                <div role="status" className="flex flex-1 items-center justify-center gap-2 text-sm text-zinc-500">
                  <Spinner className="h-4 w-4" />
                  Loading Ask TradeOff…
                </div>
              }
            >
              <AgentPanel
                key={d.view}
                uid={d.uid}
                history={d.history}
                goals={d.goals}
                settings={d.settings}
                now={d.now}
                sample={d.isSample}
                onAsked={d.markAsked}
                onClose={() => setAskOpen(false)}
              />
            </Suspense>
          </div>
        </aside>
      </div>

      {!askOpen && (
        <button type="button" onClick={openAsk} className={`fixed bottom-5 right-5 z-30 inline-flex items-center gap-2 rounded-full bg-emerald-500 px-5 py-3 text-sm font-semibold text-zinc-950 shadow-xl shadow-emerald-950/50 hover:bg-emerald-400 lg:hidden ${focusRing}`}>
          <span aria-hidden="true">✦</span> Ask TradeOff
        </button>
      )}
      {showSetup && <SetupWizard />}
    </Backdrop>
  );
}

function TopNav({ route }) {
  const d = useDashboard();
  return (
    <header className="sticky top-0 z-30 border-b border-white/10 bg-zinc-950/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center gap-4 px-4 sm:px-6">
        <Link to="/" aria-label="TradeOff home" className={`shrink-0 rounded-xl ${focusRing}`}>
          <Logo compact />
        </Link>
        <nav aria-label="Main" className="hidden min-w-0 flex-1 md:block">
          <NavLinks route={route} />
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-3">
          <StreakChip streak={d.streak} className="hidden sm:inline-flex" />
          <AccountMenu />
        </div>
      </div>
      <nav aria-label="Main" className="border-t border-white/5 md:hidden">
        <div className="overflow-x-auto px-2">
          <NavLinks route={route} />
        </div>
      </nav>
    </header>
  );
}

function NavLinks({ route }) {
  return (
    <ul className="flex items-center gap-1 whitespace-nowrap">
      {ROUTES.filter((r) => r.nav).map((r) => {
        const current = route === r.path;
        return (
          <li key={r.path}>
            <Link
              to={r.path}
              aria-current={current ? 'page' : undefined}
              className={`block rounded-lg px-3 py-2 text-sm font-medium transition ${focusRing} ${current ? 'bg-emerald-500/15 text-emerald-200' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-100'}`}
            >
              {r.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function AccountMenu() {
  const d = useDashboard();
  const ref = useRef(null);
  const [imgFailed, setImgFailed] = useState(false);
  const theme = useThemePreference();
  // Applies at once on this device, then syncs to users/{uid}.theme for the extension.
  const chooseTheme = (t) => {
    if (setThemePreference(t)) saveTheme(d.uid, t).catch((err) => logRawError('saving the theme', err));
  };
  const close = () => ref.current?.removeAttribute('open');
  useEffect(() => {
    const onClick = (e) => ref.current && !ref.current.contains(e.target) && close();
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
  const initials = (d.user.displayName || d.user.email || '?').split(/[\s@]/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('');
  const item = `block w-full rounded-lg px-3 py-2 text-left text-sm text-zinc-200 hover:bg-white/5 disabled:opacity-60 ${focusRing}`;
  return (
    <details ref={ref} className="relative">
      <summary aria-label="Account menu" className={`list-none rounded-full marker:hidden [&::-webkit-details-marker]:hidden ${focusRing} cursor-pointer`}>
        {d.user.photoURL && !imgFailed ? (
          <img src={d.user.photoURL} alt="" referrerPolicy="no-referrer" onError={() => setImgFailed(true)} className="h-9 w-9 rounded-full ring-2 ring-white/10" />
        ) : (
          <span className="grid h-9 w-9 place-items-center rounded-full bg-zinc-800 text-xs font-semibold text-zinc-300 ring-2 ring-white/10">{initials}</span>
        )}
      </summary>
      <div className="absolute right-0 top-11 z-40 w-64 rounded-2xl border border-white/10 bg-zinc-900 p-2 shadow-2xl">
        <p className="truncate px-3 pb-2 pt-1 text-xs text-zinc-500">{d.user.displayName || d.user.email}</p>
        {d.isSample ? (
          <button type="button" className={item} onClick={() => (d.setView('real'), close())}>
            Back to my data
          </button>
        ) : d.sample.exists ? (
          <button type="button" className={item} onClick={() => (d.setView('sample'), close())}>
            View the sample data
          </button>
        ) : (
          <button type="button" className={item} disabled={d.sample.busy} onClick={() => d.sample.create().then(close)}>
            Explore with sample data
          </button>
        )}
        {d.sample.exists && (
          <button type="button" className={item} disabled={d.sample.busy} onClick={() => d.sample.remove().then(close)}>
            Remove the sample data
          </button>
        )}
        <Link to="/welcome" className={item} onClick={close}>
          Set up the extension
        </Link>
        <ThemePicker value={theme} onChange={chooseTheme} className="my-2 border-y border-white/10 py-2" />
        <button type="button" className={item} onClick={() => signOut(auth)}>
          Sign out
        </button>
      </div>
    </details>
  );
}

function SampleBanner() {
  const { sample, setView } = useDashboard();
  return (
    <div role="region" aria-label="Sample data" className="border-b border-amber-300/20 bg-amber-400/10">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 text-sm sm:px-6">
        <p className="text-amber-100">
          <span className="font-semibold">Sample data.</span> Made-up checkouts, goals and rules: nothing here is yours or counted in your totals.
        </p>
        <div className="ml-auto flex gap-2">
          <button type="button" onClick={() => setView('real')} className={`rounded-lg border border-amber-200/30 px-3 py-1 text-xs font-medium text-amber-100 hover:bg-amber-200/10 ${focusRing}`}>
            Back to my data
          </button>
          <button type="button" onClick={sample.remove} disabled={sample.busy} className={`rounded-lg px-3 py-1 text-xs font-medium text-amber-200 hover:text-amber-100 disabled:opacity-60 ${focusRing}`}>
            {sample.busy ? 'Removing…' : 'Remove sample data'}
          </button>
        </div>
      </div>
    </div>
  );
}

function ErrorBanner({ errors }) {
  const messages = [...new Set(Object.values(errors))];
  if (!messages.length) return null;
  return (
    <div role="alert" className="mx-auto mt-4 max-w-[1440px] px-4 sm:px-6">
      <div className="space-y-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
        {messages.map((m) => (
          <p key={m}>{m}</p>
        ))}
      </div>
    </div>
  );
}
