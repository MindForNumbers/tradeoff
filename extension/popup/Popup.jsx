import { KIND_LABEL, statusText } from '../src/decisionOutcome.js';
import { useEffect, useRef, useState } from 'react';
import { money } from '../../src/lib/opportunityMath.js';
import { streakCopy } from '../../src/lib/wrappedStats.js';
import { NANO_DETAIL_COPY, NANO_HELP_URL, NANO_STATE_LABEL, TONE_HINT, TONE_LABEL } from '../src/engineStatus.js';
import { DASHBOARD_URL, MSG_SET_THEME, THEME_STORAGE_KEY, TONES } from '../src/messages.js';
import { THEMES, THEME_LABELS, readLocalTheme } from '../../src/lib/theme.js';
import { followExtensionTheme } from '../ui/theme.js';
import Logo from '../ui/Logo.jsx';
import { useOnline, usePopupStatus } from './usePopupStatus.js';

const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950';
const card = 'rounded-2xl border border-white/10 bg-zinc-900/70 p-4';
const sectionTitle = 'text-xs font-medium text-zinc-400';

function openDashboard() {
  chrome.tabs.create({ url: DASHBOARD_URL }).catch(() => {});
  window.close();
}

export default function Popup() {
  const popup = usePopupStatus();
  const online = useOnline();
  const { status, data } = popup;

  return (
    <div className="relative overflow-hidden p-4">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-48 w-[28rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl"
      />
      <div className="relative space-y-3">
        <header className="flex items-center justify-between gap-3">
          <Logo size="sm" />
          {data?.account?.signedIn && (
            <button
              type="button"
              onClick={popup.signOut}
              className={`rounded-lg px-2 py-1 text-xs text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200 ${focusRing}`}
            >
              Sign out
            </button>
          )}
        </header>

        {!online && (
          <p role="status" className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            You&apos;re offline. TradeOff still pauses checkouts and writes reality checks on this device; your choices sync when
            you reconnect.
          </p>
        )}

        <main aria-busy={status === 'loading'} className="space-y-3">
          {status === 'loading' && <Loading />}
          {status === 'error' && <NotResponding onRetry={popup.reload} />}
          {status === 'ready' && (
            <>
              <Account popup={popup} />
              {data.engine ? <Engine engine={data.engine} online={online} /> : <NotResponding onRetry={popup.reload} compact />}
              {data.account?.signedIn && <Tone popup={popup} />}
              <RecentDecisions decisions={data.decisions} />
              <Site popup={popup} />
              <EnabledSites popup={popup} />
            </>
          )}
        </main>

        <Appearance />

        <button
          type="button"
          onClick={openDashboard}
          className={`flex w-full items-center justify-center gap-1.5 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/5 ${focusRing}`}
        >
          Open dashboard <span aria-hidden="true">↗</span>
        </button>
      </div>
    </div>
  );
}

/* ---------- the last 5 decisions (this browser session; no amounts or names) ---------- */

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function RecentDecisions({ decisions }) {
  if (!decisions?.length) return null;
  return (
    <section aria-labelledby="popup-decisions" className={card}>
      <h2 id="popup-decisions" className="text-sm font-medium text-white">
        Last {decisions.length === 1 ? 'decision' : `${decisions.length} decisions`}
      </h2>
      <ul className="mt-2 space-y-1.5">
        {decisions.map((d, i) => {
          const ok = d.status === 'saved';
          const pending = d.status === 'pending';
          return (
            <li key={`${d.at}-${i}`} className="flex items-baseline gap-2 text-xs">
              <time dateTime={new Date(d.at).toISOString()} className="w-14 shrink-0 tabular-nums text-zinc-500">
                {timeFormat.format(d.at)}
              </time>
              <span className="w-24 shrink-0 text-zinc-200">{KIND_LABEL[d.kind] ?? 'Decision'}</span>
              <span className={`min-w-0 ${ok ? 'text-emerald-300' : pending ? 'text-zinc-400' : 'text-amber-200'}`}>{statusText(d)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- states ---------- */

function Loading() {
  return (
    <div aria-hidden="true" className="space-y-3">
      {[72, 88, 64].map((h) => (
        <div key={h} style={{ height: h }} className="rounded-2xl border border-white/10 bg-white/5 motion-safe:animate-pulse" />
      ))}
      <p className="sr-only">Loading…</p>
    </div>
  );
}

function NotResponding({ onRetry, compact = false }) {
  return (
    <section className={card}>
      <h2 className="text-sm font-medium text-white">TradeOff&apos;s engine isn&apos;t responding</h2>
      {!compact && <p className="mt-1 text-xs text-zinc-400">Checkouts still work as usual. Try again in a moment.</p>}
      <p className="mt-1 text-xs text-zinc-500">
        If this keeps happening, reload TradeOff on the chrome://extensions page.
      </p>
      <button
        type="button"
        onClick={onRetry}
        className={`mt-3 rounded-xl border border-white/10 px-3 py-1.5 text-sm text-zinc-200 transition-colors hover:bg-white/5 ${focusRing}`}
      >
        Try again
      </button>
    </section>
  );
}

/* ---------- account and saves ---------- */

/** The calm-day streak (I4a): positive copy only, e.g. "5 calm days in a row". */
function StreakChip({ streak }) {
  if (!streak?.started) return null;
  const copy = streakCopy(streak);
  return (
    <span
      className="shrink-0 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200"
      title={`Days in a row without a high-impulse purchase.${copy.best ? ` ${copy.best}.` : ''}`}
    >
      {copy.title}
    </span>
  );
}

function Account({ popup }) {
  const { account } = popup.data;
  if (!account) return null; // the engine card explains that the offscreen document didn't answer

  if (!account.signedIn) {
    return (
      <section aria-labelledby="popup-signin" className={card}>
        <h2 id="popup-signin" className="text-sm font-medium text-white">
          Sign in to track what you hold back
        </h2>
        <p className="mt-1 text-xs text-zinc-400">
          Use the Google account from your TradeOff dashboard. TradeOff still steps in at checkout without it.
        </p>
        <button
          type="button"
          onClick={popup.signIn}
          disabled={popup.signInState.pending}
          className={`mt-3 w-full rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 transition-colors hover:bg-zinc-100 disabled:opacity-70 ${focusRing}`}
        >
          {popup.signInState.pending ? 'Opening the sign-in window…' : 'Sign in with Google'}
        </button>
        <div aria-live="polite">
          {popup.signInState.failed && (
            <p className="mt-2 text-xs text-rose-300">The sign-in window didn&apos;t open. Try again.</p>
          )}
        </div>
      </section>
    );
  }

  const { saves } = account;
  return (
    <section aria-labelledby="popup-account" className={card}>
      <h2 id="popup-account" className="sr-only">
        Your savings
      </h2>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-xs text-zinc-400">
          Signed in as <span className="text-zinc-200">{account.displayName}</span>
        </p>
        <StreakChip streak={account.streak} />
      </div>
      {saves ? (
        <dl className="mt-3 grid grid-cols-2 gap-2.5">
          <Stat
            label="Held back today"
            value={money.format(saves.today.amount)}
            note={saves.today.count === 0 ? 'No waits yet today' : `${saves.today.count} ${saves.today.count === 1 ? 'checkout' : 'checkouts'} waiting`}
          />
          <Stat
            label="Money held back"
            value={money.format(saves.total.amount)}
            note={saves.total.count === 0 ? 'None yet' : `from ${saves.total.count} ${saves.total.count === 1 ? 'wait' : 'waits'}`}
          />
        </dl>
      ) : (
        <p className="mt-3 text-xs text-zinc-400">
          Your totals didn&apos;t load just now.{' '}
          <button
            type="button"
            onClick={popup.reload}
            className={`rounded text-zinc-200 underline decoration-dotted underline-offset-2 hover:text-white ${focusRing}`}
          >
            Try again
          </button>
        </p>
      )}
      {account.goalsCount === 0 && (
        <p className="mt-3 text-xs text-zinc-400">
          No goals yet.{' '}
          <button
            type="button"
            onClick={openDashboard}
            className={`rounded text-emerald-300 underline decoration-dotted underline-offset-2 hover:text-emerald-200 ${focusRing}`}
          >
            Add one in the dashboard
          </button>{' '}
          to see what each purchase costs you.
        </p>
      )}
    </section>
  );
}

function Stat({ label, value, note }) {
  return (
    <div className="min-w-0 rounded-xl border border-white/10 bg-zinc-950/50 px-3 py-2.5">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className="mt-0.5 truncate text-base font-semibold text-white tabular-nums">{value}</dd>
      <dd className="mt-0.5 truncate text-[11px] text-zinc-500">{note}</dd>
    </div>
  );
}

/* ---------- engine ---------- */

const NANO_BADGE = {
  ready: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300',
  'warming-up': 'border-amber-400/30 bg-amber-500/10 text-amber-300',
  unavailable: 'border-white/10 bg-white/5 text-zinc-400',
};
const NANO_DOT = { ready: 'bg-emerald-400', 'warming-up': 'bg-amber-400 motion-safe:animate-pulse', unavailable: 'bg-zinc-500' };

function Engine({ engine, online }) {
  const cloudUp = engine.cloud === 'available' && online;
  const detail = NANO_DETAIL_COPY[engine.nanoDetail] ?? NANO_DETAIL_COPY.unavailable;
  return (
    <section aria-labelledby="popup-engine" className={card}>
      <h2 id="popup-engine" className={sectionTitle}>
        Opportunity Cost Engine
      </h2>
      <ul className="mt-2.5 space-y-2.5">
        <li>
          <p className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-200">Gemini Nano</span>
            <Badge className={NANO_BADGE[engine.nano]} dot={NANO_DOT[engine.nano]}>
              {NANO_STATE_LABEL[engine.nano]}
            </Badge>
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {detail.text}{' '}
            {detail.help && (
              <a
                href={NANO_HELP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={`rounded text-zinc-400 underline decoration-dotted underline-offset-2 hover:text-zinc-200 ${focusRing}`}
              >
                How to turn it on<span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </p>
        </li>
        <li>
          <p className="flex items-center justify-between gap-3">
            <span className="text-sm text-zinc-200">Cloud fallback</span>
            <Badge
              className={cloudUp ? 'border-indigo-400/30 bg-indigo-500/10 text-indigo-300' : NANO_BADGE.unavailable}
              dot={cloudUp ? 'bg-indigo-400' : 'bg-zinc-500'}
            >
              {cloudUp ? 'Available' : 'Offline'}
            </Badge>
          </p>
          <p className="mt-1 text-xs text-zinc-500">
            {cloudUp
              ? 'Gets only sanitized numbers and your goal name.'
              : 'TradeOff writes the reality check on this device until you reconnect.'}
          </p>
        </li>
      </ul>
    </section>
  );
}

function Badge({ className, dot, children }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${className}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {children}
    </span>
  );
}

/* ---------- light / dark ---------- */

/**
 * System / Light / Dark: stored on this device at once (chrome.storage.local, which the overlay
 * and the store-page widgets follow), and saved to users/{uid}.theme when signed in, so the
 * dashboard uses it too.
 */
function useExtensionTheme() {
  const [preference, setPreference] = useState(readLocalTheme);
  const theme = useRef(null);
  useEffect(() => {
    theme.current = followExtensionTheme({ initial: readLocalTheme(), mirror: true, onChange: setPreference });
    return () => theme.current.stop();
  }, []);
  function choose(next) {
    theme.current?.set(next);
    setPreference(next);
    chrome.storage.local.set({ [THEME_STORAGE_KEY]: next }).catch(() => {});
    chrome.runtime.sendMessage({ type: MSG_SET_THEME, theme: next }).catch((err) => console.info(`[TradeOff] the theme didn't sync (${err?.message})`));
  }
  return [preference, choose];
}

function Appearance() {
  const [preference, choose] = useExtensionTheme();
  return (
    <section aria-labelledby="popup-theme" className={card}>
      <h2 id="popup-theme" className={sectionTitle}>
        Appearance
      </h2>
      <div role="radiogroup" aria-labelledby="popup-theme" className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-zinc-950/60 p-1">
        {THEMES.map((t) => (
          <SegmentOption key={t} label={THEME_LABELS[t]} checked={preference === t} onSelect={() => t !== preference && choose(t)} />
        ))}
      </div>
    </section>
  );
}

/* ---------- tone ---------- */

function Tone({ popup }) {
  const { account } = popup.data;
  const selected = account.tone ?? account.defaultTone;
  return (
    <section aria-labelledby="popup-tone" className={card}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="popup-tone" className={sectionTitle}>
          Reality-check tone
        </h2>
        <p className="text-[11px] text-zinc-500">{account.tone ? 'Your choice' : 'TradeOff default'}</p>
      </div>
      <div role="radiogroup" aria-labelledby="popup-tone" className="mt-2.5 grid grid-cols-3 gap-1 rounded-xl bg-zinc-950/60 p-1">
        {TONES.map((tone) => (
          <SegmentOption
            key={tone}
            label={TONE_LABEL[tone]}
            checked={selected === tone}
            disabled={popup.toneState.pending}
            onSelect={() => tone !== account.tone && popup.setTone(tone)}
          />
        ))}
      </div>
      <p aria-live="polite" className="mt-2 text-xs text-zinc-500">
        {popup.toneState.failed ? (
          <span className="text-rose-300">Your tone didn&apos;t save. Check your connection and pick it again.</span>
        ) : (
          TONE_HINT[selected]
        )}
      </p>
    </section>
  );
}

function SegmentOption({ label, checked, disabled = false, onSelect }) {
  // Arrow keys move between options, as in a native radio group.
  function onKeyDown(e) {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const buttons = [...e.currentTarget.parentElement.querySelectorAll('[role="radio"]')];
    const next = buttons[(buttons.indexOf(e.currentTarget) + step + buttons.length) % buttons.length];
    next.focus();
    next.click();
  }
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      tabIndex={checked ? 0 : -1}
      disabled={disabled}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      className={`rounded-lg px-2 py-1.5 text-sm font-medium transition-colors ${focusRing} ${
        checked ? 'bg-emerald-500 text-zinc-950' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
      }`}
    >
      {label}
    </button>
  );
}

/* ---------- this site: enable, pause ---------- */

function Site({ popup }) {
  const { site } = popup.data;
  if (site.supported) return <PauseSite site={site} pauseState={popup.pauseState} onChange={popup.setPaused} />;
  if (site.canEnable) return <EnableSite site={site} state={popup.siteState} onEnable={() => popup.enableSite(site.origin)} />;
  return (
    <section className={card}>
      <h2 className="text-sm text-zinc-200">TradeOff can&apos;t run on this page</h2>
      <p className="mt-0.5 text-xs text-zinc-500">It runs on store websites (https). Open a store, then click the TradeOff icon.</p>
    </section>
  );
}

function EnableSite({ site, state, onEnable }) {
  return (
    <section aria-labelledby="popup-enable" className={card}>
      <h2 id="popup-enable" className="text-sm text-zinc-200">
        TradeOff is off on {site.host}
      </h2>
      <p className="mt-0.5 text-xs text-zinc-500">
        Turn it on to pause impulse checkouts here. Chrome will ask to let TradeOff read and change this one site.
      </p>
      <button
        type="button"
        onClick={onEnable}
        disabled={state.pending}
        className={`mt-3 w-full rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-70 ${focusRing}`}
      >
        {state.pending ? 'Waiting for Chrome…' : 'Enable TradeOff on this site'}
      </button>
      <div aria-live="polite">
        {state.denied && <p className="mt-2 text-xs text-zinc-400">Chrome didn&apos;t grant access, so TradeOff stays off here.</p>}
        {state.failed && <p className="mt-2 text-xs text-rose-300">That didn&apos;t work. Try again.</p>}
      </div>
    </section>
  );
}

function PauseSite({ site, pauseState, onChange }) {
  return (
    <section aria-labelledby="popup-site" className={card}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="popup-site" className="text-sm text-zinc-200">
            Pause TradeOff on this site
          </h2>
          <p className="mt-0.5 text-xs break-words text-zinc-500">
            {site.paused ? `Off on ${site.host}. Checkouts go straight through.` : `On for ${site.host}.`}{' '}
            {site.builtIn ? 'Built-in store.' : 'Enabled by you.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={site.paused}
          aria-labelledby="popup-site"
          disabled={pauseState.pending}
          onClick={() => onChange(!site.paused)}
          className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${focusRing} ${
            site.paused ? 'bg-amber-500' : 'bg-zinc-700'
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-paper shadow motion-safe:transition-transform ${
              site.paused ? 'translate-x-5' : ''
            }`}
          />
        </button>
      </div>
      <div aria-live="polite">
        {pauseState.failed && <p className="mt-2 text-xs text-rose-300">That didn&apos;t save. Try again.</p>}
      </div>
    </section>
  );
}

/* ---------- sites the user enabled ---------- */

function EnabledSites({ popup }) {
  const { sites } = popup.data;
  if (sites.length === 0) return null;
  return (
    <section aria-labelledby="popup-sites" className={card}>
      <h2 id="popup-sites" className={sectionTitle}>
        Sites you enabled
      </h2>
      <ul className="mt-2 divide-y divide-white/5">
        {sites.map((s) => (
          <li key={s.host} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 truncate text-sm text-zinc-200">
              {s.host}
              {s.paused && <span className="ml-2 text-[11px] text-amber-300">paused</span>}
            </span>
            <button
              type="button"
              onClick={() => popup.disableSite(s.host)}
              disabled={popup.siteState.pending}
              aria-label={`Remove ${s.host}`}
              className={`shrink-0 rounded-lg px-2 py-1 text-xs text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200 disabled:opacity-50 ${focusRing}`}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] text-zinc-500">Removing a site also gives back Chrome&apos;s access to it.</p>
    </section>
  );
}
