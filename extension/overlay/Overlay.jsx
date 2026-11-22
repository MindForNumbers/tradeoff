import { useEffect, useMemo, useRef, useState } from 'react';
import { computeFacts, fallbackMessage, money, sanitizeLabel } from '../../src/lib/opportunityMath.js';
import { ARRIVAL, ARRIVAL_VALUES } from '../src/arrival.js';
import { MSG_CLOSE, MSG_DECISION, PARAM } from '../src/messages.js';
import { useRealityCheck } from './useRealityCheck.js';
import { useSelectedGoal, useUserContext } from './useUserContext.js';

/* ---------- inputs (read once from the iframe URL) ---------- */

const params = new URLSearchParams(location.search);

function readTotal(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Only post to a real http(s) origin; anything else falls back to '*' (messages carry no data). */
function readParentOrigin(raw) {
  try {
    const url = new URL(raw);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === raw) return raw;
  } catch {
    // fall through
  }
  return '*';
}

const label = (raw, max) => (raw && raw.trim() ? sanitizeLabel(raw, max) : '');

const TOTAL = readTotal(params.get(PARAM.total));
const STORE = label(params.get(PARAM.store), 60);
const ITEM = label(params.get(PARAM.item), 120);
const ARRIVED_VIA = ARRIVAL_VALUES.includes(params.get(PARAM.arrivedVia))
  ? params.get(PARAM.arrivedVia)
  : ARRIVAL.direct;
const PARENT_ORIGIN = readParentOrigin(params.get(PARAM.parentOrigin));

function post(message) {
  if (window.parent === window) return; // opened directly, not inside a store page
  window.parent.postMessage(message, PARENT_ORIGIN);
}

const close = () => post({ type: MSG_CLOSE });

/* ---------- accessibility helpers ---------- */

const FOCUSABLE = 'button:not([disabled]), select:not([disabled]), summary, a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab and Shift+Tab inside the dialog, and closes it on Escape. */
function useDialogKeys(ref, onEscape) {
  useEffect(() => {
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onEscape();
        return;
      }
      if (e.key !== 'Tab' || !ref.current) return;
      const items = [...ref.current.querySelectorAll(FOCUSABLE)];
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !ref.current.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !ref.current.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [ref, onEscape]);
}

const focusRing =
  'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900';

/* ---------- UI ---------- */

export default function Overlay() {
  const [view, setView] = useState('decide'); // 'decide' | 'saved'
  const dialogRef = useRef(null);
  const primaryRef = useRef(null);

  useDialogKeys(dialogRef, close);

  // Signed-in user's unfinished goals and monthly savings (from the offscreen document).
  const user = useUserContext();
  const [goal, selectGoal] = useSelectedGoal(user.context?.goals);
  const monthlySavings = user.context?.monthlySavings;
  const facts = useMemo(
    () => (TOTAL && goal ? computeFacts({ cartTotal: TOTAL, goal, monthlySavings }) : null),
    [goal, monthlySavings]
  );
  // Runs in the background; nothing below waits for it.
  const engine = useRealityCheck({ facts, goal, monthlySavings, store: STORE, item: ITEM, arrivedVia: ARRIVED_VIA });

  // Move focus into the dialog: the primary action, or Close on the confirmation.
  useEffect(() => {
    primaryRef.current?.focus();
  }, [view]);

  // The content script focuses the iframe after it loads, which resets focus inside
  // it to <body>. When this window gains focus, put focus back inside the dialog.
  useEffect(() => {
    function onWindowFocus() {
      if (!dialogRef.current?.contains(document.activeElement)) primaryRef.current?.focus();
    }
    window.addEventListener('focus', onWindowFocus);
    return () => window.removeEventListener('focus', onWindowFocus);
  }, []);

  function handleSave() {
    post({ type: MSG_DECISION, decision: 'save' });
    setView('saved');
  }

  function handleBuy() {
    post({ type: MSG_DECISION, decision: 'buy' }); // the content script removes the overlay
  }

  return (
    <div className="fixed inset-0 overflow-y-auto">
      {/* Dims the store page; the content script blurs it (an iframe can't blur its parent). */}
      <div aria-hidden="true" className="fixed inset-0 bg-zinc-950/60 motion-safe:animate-backdrop-in" />

      <div className="relative flex min-h-full items-center justify-center p-4 sm:p-6">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tradeoff-title"
          aria-describedby="tradeoff-summary"
          className="relative w-full max-w-lg overflow-hidden rounded-3xl border border-white/10 bg-zinc-900/95 p-6 shadow-2xl shadow-black/50 motion-safe:animate-dialog-in sm:p-7"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-32 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl"
          />

          <div className="relative">
            <Logo />

            {!TOTAL ? (
              <Unreadable primaryRef={primaryRef} onClose={close} />
            ) : view === 'saved' ? (
              <Saved primaryRef={primaryRef} goalName={facts?.goalName} onClose={close} />
            ) : (
              <Decide
                primaryRef={primaryRef}
                user={user}
                goal={goal}
                onSelectGoal={selectGoal}
                facts={facts}
                engine={engine}
                onSave={handleSave}
                onBuy={handleBuy}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Decide({ primaryRef, user, goal, onSelectGoal, facts, engine, onSave, onBuy }) {
  return (
    <>
      <h1 id="tradeoff-title" className="mt-6 text-2xl font-semibold tracking-tight text-white">
        Before you buy…
      </h1>

      <div id="tradeoff-summary" className="mt-4">
        <p className="text-sm text-zinc-400">
          <span className="text-zinc-200">{ITEM || 'This purchase'}</span>
          {STORE && <> · {STORE}</>}
        </p>
        <p className="mt-1 text-4xl font-semibold tracking-tight text-white tabular-nums sm:text-5xl">
          {money.format(TOTAL)}
        </p>
        {user.status === 'ready' && goal && (
          <GoalChoice goals={user.context.goals} goal={goal} onSelect={onSelectGoal} />
        )}
      </div>

      {user.status === 'loading' && <ContextLoading />}
      {user.status === 'signed-out' && (
        <SignInCard pending={user.signInPending} error={user.signInError} onSignIn={user.signIn} />
      )}
      {user.status === 'error' && <ContextError onRetry={user.reload} />}
      {user.status === 'ready' && !goal && <NoGoals />}

      {facts && (
        <>
          <dl className="mt-5 grid grid-cols-3 gap-2.5">
            <Fact label="Goal delayed" value={`${facts.daysDelayed} ${facts.daysDelayed === 1 ? 'day' : 'days'}`} />
            <Fact label="Of what's left" value={`${facts.percentOfRemaining}%`} />
            <Fact label="Still needed" value={money.format(facts.remaining)} />
          </dl>
          {user.context.monthlySavingsIsDefault && (
            <p className="mt-2 text-xs text-zinc-500">
              Assumes you save {money.format(user.context.monthlySavings)} a month. Set your own amount in the TradeOff dashboard.
            </p>
          )}
          <EnginePanel engine={engine} facts={facts} />
        </>
      )}

      <div className="mt-6 flex flex-col gap-2.5 sm:flex-row-reverse">
        <button
          ref={primaryRef}
          type="button"
          onClick={onSave}
          className={`flex-1 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition-colors hover:bg-emerald-400 ${focusRing}`}
        >
          Save for 24 hours
        </button>
        <button
          type="button"
          onClick={onBuy}
          className={`rounded-xl border border-white/10 px-4 py-3 text-sm font-medium text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200 sm:px-5 ${focusRing}`}
        >
          Ignore &amp; Buy
        </button>
      </div>

      {user.status === 'ready' && (
        <p className="mt-4 text-center text-xs text-zinc-500">
          Signed in as <span className="text-zinc-400">{user.context.user.displayName}</span> ·{' '}
          <button
            type="button"
            onClick={user.signOut}
            className={`rounded underline decoration-dotted underline-offset-2 hover:text-zinc-300 ${focusRing}`}
          >
            Sign out
          </button>
        </p>
      )}
    </>
  );
}

/* ---------- goals and sign-in ---------- */

function GoalChoice({ goals, goal, onSelect }) {
  const saved = `${money.format(goal.goalCurrent)} of ${money.format(goal.goalTarget)} saved`;
  if (goals.length === 1) {
    return (
      <p className="mt-2 text-xs text-zinc-500">
        Compared with your {goal.goalName} goal ({saved})
      </p>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
      <label htmlFor="tradeoff-goal">Compared with</label>
      <select
        id="tradeoff-goal"
        value={goal.id}
        onChange={(e) => onSelect(e.target.value)}
        className={`max-w-full rounded-lg border border-white/10 bg-zinc-950/60 px-2 py-1 text-xs text-zinc-200 ${focusRing}`}
      >
        {goals.map((g) => (
          <option key={g.id} value={g.id}>
            {g.goalName}
          </option>
        ))}
      </select>
      <span>({saved})</span>
    </div>
  );
}

const card = 'mt-5 rounded-2xl border border-white/10 bg-zinc-950/40 p-4';

function ContextLoading() {
  return (
    <div aria-hidden="true" className="mt-5 grid grid-cols-3 gap-2.5">
      {[0, 1, 2].map((i) => (
        <div key={i} className="h-[66px] rounded-2xl border border-white/10 bg-white/5 motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

function SignInCard({ pending, error, onSignIn }) {
  return (
    <section aria-labelledby="tradeoff-signin" className={card}>
      <h2 id="tradeoff-signin" className="text-sm font-medium text-white">
        See what this costs your goals
      </h2>
      <p className="mt-1 text-sm text-zinc-400">
        Sign in with the Google account you use in the TradeOff dashboard.
      </p>
      <button
        type="button"
        onClick={onSignIn}
        className={`mt-3 rounded-xl bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 transition-colors hover:bg-zinc-100 ${focusRing}`}
      >
        {pending ? 'Open the sign-in window' : 'Sign in with Google'}
      </button>
      <div aria-live="polite">
        {pending && <p className="mt-2 text-xs text-zinc-400">Finish signing in in the new window. This updates by itself.</p>}
        {error && <p className="mt-2 text-xs text-rose-300">{error}</p>}
      </div>
    </section>
  );
}

function ContextError({ onRetry }) {
  return (
    <section className={card}>
      <p className="text-sm text-zinc-300">TradeOff couldn&apos;t load your goals.</p>
      <button
        type="button"
        onClick={onRetry}
        className={`mt-3 rounded-xl border border-white/10 px-4 py-2 text-sm text-zinc-200 transition-colors hover:bg-white/5 ${focusRing}`}
      >
        Try again
      </button>
    </section>
  );
}

function NoGoals() {
  return (
    <section className={card}>
      <p className="text-sm text-zinc-300">You don&apos;t have an unfinished goal yet.</p>
      <p className="mt-1 text-sm text-zinc-400">Add one in the TradeOff dashboard to see what purchases cost you.</p>
    </section>
  );
}

function Saved({ primaryRef, goalName, onClose }) {
  return (
    <div role="status" className="mt-6">
      <div className="grid h-11 w-11 place-items-center rounded-full bg-emerald-500/15 text-emerald-300">
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12l5 5L19 7" />
        </svg>
      </div>
      <h1 id="tradeoff-title" className="mt-4 text-xl font-semibold tracking-tight text-white">
        Nice. {money.format(TOTAL)} {goalName ? <>stays with your {goalName} goal.</> : 'stays in your pocket.'}
      </h1>
      <p id="tradeoff-summary" className="mt-2 text-sm text-zinc-400">
        Come back in 24 hours if you still want it.
      </p>
      <button
        ref={primaryRef}
        type="button"
        onClick={onClose}
        className={`mt-6 w-full rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 ${focusRing}`}
      >
        Close
      </button>
    </div>
  );
}

function Unreadable({ primaryRef, onClose }) {
  return (
    <div className="mt-6">
      <h1 id="tradeoff-title" className="text-xl font-semibold tracking-tight text-white">
        Before you buy…
      </h1>
      <p id="tradeoff-summary" className="mt-2 text-sm text-zinc-400">
        TradeOff couldn&apos;t read the cart total on this page.
      </p>
      <button
        ref={primaryRef}
        type="button"
        onClick={onClose}
        className={`mt-6 w-full rounded-xl border border-white/10 px-4 py-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/5 ${focusRing}`}
      >
        Close
      </button>
    </div>
  );
}

/* ---------- Opportunity Cost Engine area ---------- */

const pill = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs';
const quietPill = `${pill} border border-white/10 text-zinc-400`;

function EnginePanel({ engine, facts }) {
  const loading = engine.status === 'loading';
  return (
    <section
      aria-labelledby="tradeoff-engine"
      aria-busy={loading}
      className="mt-4 rounded-2xl border border-white/10 bg-zinc-950/40 p-4"
    >
      <h2 id="tradeoff-engine" className="flex items-center gap-2 text-xs font-medium text-zinc-400">
        Opportunity Cost Engine
        <span className="rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
          Hybrid AI
        </span>
      </h2>

      {/* Announces the result when it arrives, without moving focus. */}
      <div aria-live="polite" className="mt-3">
        {loading && <EngineLoading />}
        {engine.status === 'done' && <EngineResult result={engine.result} />}
        {engine.status === 'offline' && <EngineOffline facts={facts} />}
      </div>
    </section>
  );
}

function EngineLoading() {
  return (
    <div>
      <div aria-hidden="true" className="space-y-2">
        <div className="h-3 w-full rounded-full bg-white/10 motion-safe:animate-pulse" />
        <div className="h-3 w-2/3 rounded-full bg-white/10 motion-safe:animate-pulse" />
      </div>
      <p className="mt-3 text-sm text-zinc-500">Calculating your reality check…</p>
    </div>
  );
}

function EngineResult({ result }) {
  const onDevice = result.route === 'on-device';
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={`${pill} font-semibold ${
            onDevice ? 'bg-emerald-500/15 text-emerald-300' : 'bg-indigo-500/15 text-indigo-300'
          }`}
        >
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${onDevice ? 'bg-emerald-400' : 'bg-indigo-400'}`} />
          {onDevice ? 'On-device · Gemini Nano' : 'Cloud · Server Prompt Template'}
        </span>
        <span className={`${quietPill} tabular-nums`}>{result.latencyMs.toLocaleString()} ms</span>
        {typeof result.validated === 'boolean' && (
          <span
            className={`${pill} border font-medium ${
              result.validated
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-400/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {result.validated ? 'Facts verified ✓' : 'Fallback sentence'}
          </span>
        )}
      </div>

      <p className="mt-3 text-base leading-relaxed text-white">{result.message}</p>

      {onDevice ? (
        <p className="mt-3 text-xs text-emerald-300">Nothing left this device.</p>
      ) : (
        <CloudPrivacyNote sentToCloud={result.sentToCloud} />
      )}
    </div>
  );
}

function CloudPrivacyNote({ sentToCloud }) {
  const entries = Object.entries(sentToCloud ?? {});
  return (
    <details className="group mt-3 text-xs text-zinc-500">
      <summary
        className={`cursor-pointer list-none rounded-md marker:hidden hover:text-zinc-300 [&::-webkit-details-marker]:hidden ${focusRing}`}
      >
        Only {entries.length} sanitized values were sent to the cloud.{' '}
        <span className="text-zinc-400 underline decoration-dotted underline-offset-2 group-open:hidden">Show</span>
        <span className="hidden text-zinc-400 underline decoration-dotted underline-offset-2 group-open:inline">Hide</span>
      </summary>
      <ul className="mt-2 space-y-1">
        {entries.map(([key, value]) => (
          <li key={key} className="flex justify-between gap-4">
            <span className="font-mono text-zinc-500">{key}</span>
            <span className="truncate text-zinc-300">{String(value)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2">Kept on this device: impulse score, item, store, time and how you arrived.</p>
    </details>
  );
}

function EngineOffline({ facts }) {
  return (
    <div>
      <span className={`${pill} border border-white/10 text-zinc-500`}>Offline</span>
      <p className="mt-3 text-base leading-relaxed text-white">{fallbackMessage(facts)}</p>
      <p className="mt-3 text-xs text-zinc-500">The AI couldn&apos;t be reached, so this was built on this device from the facts above.</p>
    </div>
  );
}

function Fact({ label, value }) {
  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-zinc-950/40 px-2.5 py-3 sm:px-3">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd className="mt-1 text-sm font-semibold break-words text-white tabular-nums sm:text-base">{value}</dd>
    </div>
  );
}

/** Same mark as the dashboard's logo. */
function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid h-9 w-9 place-items-center rounded-xl bg-linear-to-br from-emerald-400 to-teal-600 shadow-lg shadow-emerald-500/20">
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-zinc-950" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 17l5-5 4 4 7-8" />
          <path d="M15 8h5v5" />
        </svg>
      </div>
      <span className="text-lg font-semibold tracking-tight text-white">TradeOff</span>
    </div>
  );
}
