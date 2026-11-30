import { useEffect, useMemo, useRef, useState } from 'react';
import { computeFacts, fallbackMessage, money } from '../../src/lib/opportunityMath.js';
import { PRIVACY_COPY } from '../../src/lib/privacyCopy.js';
import { INTENTS, INTENT_LABELS } from '../../src/lib/wrappedStats.js';
import { NANO_HELP_URL, cloudReason } from '../src/engineStatus.js';
import { DASHBOARD_URL, MSG_CLOSE, MSG_DECISION, MSG_DEVILS_ADVOCATE, MSG_READY, parseDevilsAdvocateReply } from '../src/messages.js';
import Logo from '../ui/Logo.jsx';
import { readOverlayInputs } from './inputs.js';
import { recordDecision } from './recordDecision.js';
import { useImpulse, useSecondsLeft } from './useImpulse.js';
import { useRealityCheck } from './useRealityCheck.js';
import { useSelectedGoal, useUserContext } from './useUserContext.js';

/* ---------- inputs (read once from the iframe URL) ---------- */

const {
  total: TOTAL,
  store: STORE,
  item: ITEM,
  arrivedVia: ARRIVED_VIA,
  urgency: URGENCY,
  parentOrigin: PARENT_ORIGIN,
} = readOverlayInputs(location.search);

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
  const dialogRef = useRef(null);
  const primaryRef = useRef(null);

  useDialogKeys(dialogRef, close);

  // Tells the content script the overlay rendered (it removes a frame that never does).
  useEffect(() => {
    post({ type: MSG_READY });
  }, []);

  // Signed-in user's unfinished goals and monthly savings (from the offscreen document).
  const user = useUserContext();
  const [goal, selectGoal] = useSelectedGoal(user.context?.goals);
  const monthlySavings = user.context?.monthlySavings;
  const facts = useMemo(
    () => (TOTAL && goal ? computeFacts({ cartTotal: TOTAL, goal, monthlySavings }) : null),
    [goal, monthlySavings]
  );
  // Impulse score (on this device) and the Boss Mechanics cooldown on Buy anyway.
  const impulse = useImpulse();
  const secondsLeft = useSecondsLeft(impulse.status === 'ready' ? impulse.assessment.cooldownEndsAt : 0);
  // Locked while the score loads (a few ms) and during a cooldown. Save is never locked.
  const buyLocked = impulse.status === 'loading' || secondsLeft > 0;
  // Runs in the background; nothing below waits for it.
  const engine = useRealityCheck({
    facts,
    goal,
    monthlySavings,
    store: STORE,
    item: ITEM,
    arrivedVia: ARRIVED_VIA,
    impulse,
  });

  // Move focus into the dialog's primary action.
  useEffect(() => {
    primaryRef.current?.focus();
  }, []);

  // The content script focuses the iframe after it loads, which resets focus inside
  // it to <body>. When this window gains focus, put focus back inside the dialog.
  useEffect(() => {
    function onWindowFocus() {
      if (!dialogRef.current?.contains(document.activeElement)) primaryRef.current?.focus();
    }
    window.addEventListener('focus', onWindowFocus);
    return () => window.removeEventListener('focus', onWindowFocus);
  }, []);

  // Both buttons act instantly. Unless known to be signed out, the choice is also sent off to be
  // saved (fire and forget: a failed write never blocks checkout or "Save"). Still loading the
  // goals, or couldn't load them: sent anyway (without a goal), so a slow or failed goals read
  // never loses the decision; the offscreen document checks the sign-in and logs any loss.
  // The optional "What's behind this one?" tag. Never required; the buttons never wait for it.
  const [intent, setIntent] = useState(null);

  function decide(choice) {
    if (choice === 'buy' && buyLocked) return; // the button says why
    const sent = user.status !== 'signed-out';
    if (sent) recordDecision({ choice, total: TOTAL, store: STORE, item: ITEM, goal, facts, engine, intent, impulse });
    // 'save': the content script closes the overlay and shows "Held back $X for …".
    // 'buy': it closes the overlay and lets the order through.
    // Both: its toast says "Saving…", then whether it was saved (sent: false shows "signed out").
    post({ type: MSG_DECISION, decision: choice, sent, ...(choice === 'save' && facts ? { goalName: facts.goalName } : {}) });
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
          className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-white/10 bg-zinc-900/95 shadow-2xl shadow-black/50 motion-safe:animate-dialog-in sm:max-h-[calc(100dvh-3rem)]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-32 left-1/2 h-64 w-[36rem] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl"
          />

          {!TOTAL ? (
            <div className={dialogBody}>
              <Logo />
              <Unreadable primaryRef={primaryRef} onClose={close} />
            </div>
          ) : (
            <Decide
              primaryRef={primaryRef}
              user={user}
              goal={goal}
              onSelectGoal={selectGoal}
              facts={facts}
              engine={engine}
              impulse={impulse}
              secondsLeft={secondsLeft}
              buyLocked={buyLocked}
              onSave={() => decide('save')}
              onBuy={() => decide('buy')}
              intent={intent}
              onIntent={setIntent}
            />
          )}
        </div>
      </div>
    </div>
  );
}

// The dialog scrolls inside (a short window, or zoomed in); the footer with the buttons, the
// cooldown and the rule line never scrolls away.
const dialogBody = 'relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-5 sm:px-7 sm:pt-7';

function Decide({ primaryRef, user, goal, onSelectGoal, facts, engine, impulse, secondsLeft, buyLocked, onSave, onBuy, intent, onIntent }) {
  return (
    <>
      <div className={dialogBody}>
        <div className="flex items-center justify-between gap-3">
          <h1 id="tradeoff-title" className="text-xl font-semibold tracking-tight text-white sm:text-2xl">
            Before you buy…
          </h1>
          <Logo size="sm" />
        </div>

        <div id="tradeoff-summary" className="mt-3">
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

        {/* Order: what it costs your goal, the reality check, then why (impulse, urgency, your history). */}
        {user.status === 'loading' && <ContextLoading />}
        {user.status === 'signed-out' && (
          <SignInCard pending={user.signInPending} error={user.signInError} onSignIn={user.signIn} />
        )}
        {user.status === 'error' && <ContextError onRetry={user.reload} />}
        {user.status === 'ready' && !goal && <NoGoals onRetry={user.reload} />}

        {facts && (
          <>
            <dl className="mt-4 grid grid-cols-3 gap-2.5">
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

        <ImpulseCard impulse={impulse} />
        <UrgencyNote kinds={URGENCY} />

        {/* Its space is there from the start (also while the account loads), so nothing moves. */}
        {(user.status === 'loading' || user.status === 'ready') && <DevilsAdvocate />}
        {user.status === 'ready' && <IntentRow value={intent} onChange={onIntent} />}

        {user.status === 'signed-out' && (
          <p className="mt-5 text-center text-xs text-zinc-500">Sign in to track what you hold back. Signed out, nothing is saved.</p>
        )}
        <PrivacyLine signedIn={user.status === 'ready'} />
        {user.status === 'ready' && (
          <p className="mt-3 text-center text-xs text-zinc-500">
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
      </div>

      <footer className="relative shrink-0 border-t border-white/10 bg-zinc-900 px-6 py-4 sm:px-7">
        <div className="flex flex-col gap-2.5 sm:flex-row-reverse">
          <button
            ref={primaryRef}
            type="button"
            onClick={onSave}
            className={`flex-1 rounded-xl bg-emerald-500 px-4 py-3 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition-colors hover:bg-emerald-400 ${focusRing}`}
          >
            Wait 24 hours
          </button>
          <BuyButton impulse={impulse} secondsLeft={secondsLeft} locked={buyLocked} onBuy={onBuy} />
        </div>
        <Cooldown impulse={impulse} secondsLeft={secondsLeft} />
        <AppliedRules impulse={impulse} secondsLeft={secondsLeft} />
      </footer>
    </>
  );
}

/** What's saved to the account, and what never leaves the device (privacyCopy.js). */
function PrivacyLine({ signedIn }) {
  return (
    <p className="mt-2 text-center text-[11px] leading-snug text-zinc-500">
      {signedIn ? `${PRIVACY_COPY.saved} ` : ''}
      {PRIVACY_COPY.neverLeaves}
    </p>
  );
}

/* ---------- "What's behind this one?" (I4a): an optional one-tap tag ---------- */

/** Toggle buttons: tap one to tag the decision, tap it again to clear. Saved with the decision. */
function IntentRow({ value, onChange }) {
  return (
    <div role="group" aria-labelledby="tradeoff-intent" className="mt-5">
      <p id="tradeoff-intent" className="text-xs text-zinc-400">
        What’s behind this one? <span className="text-zinc-600">Optional</span>
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {INTENTS.map((key) => {
          const on = value === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? null : key)}
              className={`rounded-full border px-3 py-1 text-xs font-medium motion-safe:transition-colors ${focusRing} ${
                on ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200' : 'border-white/10 text-zinc-400 hover:border-white/20 hover:text-zinc-200'
              }`}
            >
              {INTENT_LABELS[key]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- urgency messaging found on the page (I2, on this device) ---------- */

const URGENCY_NAMES = {
  countdown: 'a countdown timer',
  'low-stock': 'a low-stock note',
  'social-proof': 'a note about other shoppers',
  'deal-ending': 'a sale-ending message',
  'pre-checked': 'a box checked for you',
};

/** "a, b and c", each kind once. */
function listOf(kinds) {
  const names = [...new Set(kinds)].map((k) => URGENCY_NAMES[k]);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

function UrgencyNote({ kinds }) {
  if (!kinds.length) return null;
  const onlyBoxes = kinds.every((k) => k === 'pre-checked');
  return (
    <section aria-labelledby="tradeoff-urgency" className="mt-3 rounded-2xl border border-white/10 bg-zinc-950/40 px-4 py-3">
      <h2 id="tradeoff-urgency" className="flex items-center gap-2 text-xs font-medium text-zinc-300">
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-amber-300" />
        Urgency messaging detected · <span className="tabular-nums text-amber-300">{kinds.length}</span>
      </h2>
      <p className="mt-1 text-xs text-zinc-400">
        This page shows {listOf(kinds)}.{' '}
        {onlyBoxes
          ? 'Check what’s ticked before you pay.'
          : 'These are sales nudges, not necessarily real deadlines. Take the time you need.'}
      </p>
    </section>
  );
}

/* ---------- impulse score and Boss Mechanics ---------- */

const LEVEL_UI = {
  low: { label: 'Low', text: 'text-emerald-300', bar: 'bg-emerald-400', chip: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' },
  medium: { label: 'Medium', text: 'text-amber-300', bar: 'bg-amber-400', chip: 'border-amber-400/30 bg-amber-500/10 text-amber-300' },
  high: { label: 'High', text: 'text-rose-300', bar: 'bg-rose-400', chip: 'border-rose-400/30 bg-rose-500/10 text-rose-300' },
};

function ImpulseCard({ impulse }) {
  if (impulse.status === 'unavailable' || impulse.assessment?.lateRulesOnly) return null;
  if (impulse.status === 'loading') {
    return <div aria-hidden="true" className="mt-4 h-[92px] rounded-2xl border border-white/10 bg-white/5 motion-safe:animate-pulse" />;
  }
  const { score, level, reasons } = impulse.assessment;
  const ui = LEVEL_UI[level];
  return (
    <section aria-labelledby="tradeoff-impulse" className="mt-4 rounded-2xl border border-white/10 bg-zinc-950/40 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id="tradeoff-impulse" className="text-xs font-medium text-zinc-400">
          Impulse score
        </h2>
        <p className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="2.5" y="3" width="11" height="7.5" rx="1.5" />
            <path d="M6 13h4M8 10.5V13" strokeLinecap="round" />
          </svg>
          Calculated on this device
        </p>
      </div>

      <div className="mt-2.5 flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div
            role="meter"
            aria-labelledby="tradeoff-impulse"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={score}
            aria-valuetext={`${score} out of 100, ${ui.label.toLowerCase()}`}
            className="h-2 overflow-hidden rounded-full bg-white/10"
          >
            <div className={`h-full rounded-full ${ui.bar}`} style={{ width: `${Math.max(3, score)}%` }} />
          </div>
          <div aria-hidden="true" className="mt-1 flex justify-between text-[10px] text-zinc-500">
            {['low', 'medium', 'high'].map((l) => (
              <span key={l} className={l === level ? `font-semibold ${LEVEL_UI[l].text}` : undefined}>
                {LEVEL_UI[l].label}
              </span>
            ))}
          </div>
        </div>
        <p aria-hidden="true" className="-mt-4 shrink-0 text-right">
          <span className={`text-xl font-semibold tabular-nums ${ui.text}`}>{score}</span>
          <span className="text-xs text-zinc-500">/100</span>
        </p>
      </div>

      {reasons.length > 0 ? (
        <details className="group mt-2.5">
          <summary className={`w-fit cursor-pointer list-none rounded-md text-xs text-zinc-400 marker:hidden hover:text-zinc-200 [&::-webkit-details-marker]:hidden ${focusRing}`}>
            <span className="group-open:hidden">Why: {reasons.length === 1 ? '1 signal' : `${reasons.length} signals`} ▸</span>
            <span className="hidden group-open:inline">Hide the signals ▾</span>
          </summary>
        <ul aria-label="Why" className="mt-2 flex flex-wrap gap-1.5">
          {reasons.map((r) => (
            <li
              key={r.label}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs ${
                r.points < 0 ? LEVEL_UI.low.chip : 'border-white/10 bg-white/5 text-zinc-300'
              }`}
            >
              <span aria-hidden="true" className={r.points < 0 ? 'text-emerald-300' : ui.text}>
                {r.points < 0 ? '↓' : '↑'}
              </span>
              {r.label}
            </li>
          ))}
        </ul>
        </details>
      ) : (
        <p className="mt-2.5 text-xs text-zinc-500">No impulse signals on this visit.</p>
      )}
    </section>
  );
}

const RING_RADIUS = 9;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** Countdown ring for a high-score cooldown. Steps once a second with reduced motion. */
function CountdownRing({ secondsLeft, total, tone = 'text-rose-300' }) {
  const remaining = total > 0 ? secondsLeft / total : 0;
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0 -rotate-90" aria-hidden="true">
      <circle cx="12" cy="12" r={RING_RADIUS} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <circle
        cx="12"
        cy="12"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={RING_LENGTH * (1 - remaining)}
        className={`${tone} motion-safe:transition-[stroke-dashoffset] motion-safe:duration-1000 motion-safe:ease-linear`}
      />
    </svg>
  );
}

function BuyButton({ impulse, secondsLeft, locked, onBuy }) {
  const assessment = impulse.status === 'ready' ? impulse.assessment : null;
  const counting = secondsLeft > 0;
  // The ring shows whenever Buy anyway is waiting: the score's cooldown, a Coach rule, or both.
  const showRing = counting;
  return (
    <button
      type="button"
      onClick={onBuy}
      aria-disabled={locked}
      aria-describedby={counting ? 'tradeoff-cooldown' : undefined}
      className={`inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-3 text-sm font-medium transition-colors sm:px-5 ${focusRing} ${
        locked ? 'cursor-not-allowed text-zinc-600' : 'text-zinc-400 hover:bg-white/5 hover:text-zinc-200'
      }`}
    >
      {showRing && (
        <CountdownRing secondsLeft={secondsLeft} total={assessment.cooldownSeconds} tone={assessment.level === 'high' ? 'text-rose-300' : 'text-amber-300'} />
      )}
      Buy anyway
      {counting && <span className="tabular-nums text-zinc-500">{secondsLeft}s</span>}
    </button>
  );
}

/**
 * The cooldown message, plus a screen-reader announcement that changes only every
 * 10 seconds (and once when Buy anyway unlocks), so it isn't read out every second.
 */
function Cooldown({ impulse, secondsLeft }) {
  const assessment = impulse.status === 'ready' ? impulse.assessment : null;
  const hadCooldown = Boolean(assessment && assessment.cooldownSeconds > 0);
  let announcement = '';
  if (hadCooldown) {
    announcement =
      secondsLeft > 0
        ? `Buy anyway unlocks within ${Math.ceil(secondsLeft / 10) * 10} seconds. Wait 24 hours is available now.`
        : 'Buy anyway is now available.';
  }
  return (
    <>
      <p aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </p>
      {secondsLeft > 0 && (
        <p id="tradeoff-cooldown" className="mt-2.5 text-center text-sm text-zinc-400">
          {assessment.level === 'high' ? (
            <>
              <span className="font-medium text-zinc-200">Take a breath.</span> This unlocks in{' '}
              <span className="tabular-nums">{secondsLeft}s</span>.
            </>
          ) : (
            <>
              This unlocks in <span className="tabular-nums">{secondsLeft}s</span>. Wait 24 hours is available now.
            </>
          )}
        </p>
      )}
    </>
  );
}

/* ---------- Coach rules and the devil's advocate line (I4b) ---------- */

/** The user's Coach rules that added to this cooldown: "Your late-night pause: +30 s". */
function AppliedRules({ impulse, secondsLeft }) {
  const rules = impulse.status === 'ready' ? impulse.assessment.rules : [];
  if (!rules.length) return null;
  // A revisited checkout whose wait already ran out (it's kept across refreshes): "waited".
  const done = secondsLeft === 0;
  return (
    <ul aria-label="Your rules" className="mt-2 flex flex-wrap justify-center gap-1.5">
      {rules.map((r) => (
        <li key={r.name} className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs text-zinc-300">
          {r.name}: <span className="tabular-nums">{done ? `${r.seconds} s waited` : `+${r.seconds} s`}</span>
        </li>
      ))}
    </ul>
  );
}

const DEVILS_ADVOCATE_TIMEOUT_MS = 6000;

/**
 * One line from recent decisions ("This is your 3rd checkout at allbirds.com this week"), built in
 * code in the offscreen document; Gemini Nano may rephrase it there, on this device only.
 * A highlighted callout above the buttons. Its box has a fixed minimum height from the first
 * render (a quiet placeholder while it loads, a neutral note when there's no pattern), so the
 * buttons never move when the answer arrives.
 */
function DevilsAdvocate() {
  const [state, setState] = useState({ status: 'loading', text: '' });
  useEffect(() => {
    let cancelled = false;
    const timeout = new Promise((resolve) => setTimeout(() => resolve(null), DEVILS_ADVOCATE_TIMEOUT_MS));
    Promise.race([chrome.runtime.sendMessage({ type: MSG_DEVILS_ADVOCATE }).catch(() => null), timeout]).then((reply) => {
      const result = reply?.ok ? parseDevilsAdvocateReply(reply.result) : null;
      if (!cancelled) setState(result?.text ? { status: 'line', text: result.text } : { status: 'none', text: '' });
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const line = state.status === 'line';
  return (
    <section
      aria-labelledby="tradeoff-history"
      aria-busy={state.status === 'loading'}
      className={`mt-4 flex min-h-[5.25rem] items-start gap-3 rounded-2xl border px-4 py-3 ${
        line ? 'border-sky-400/30 bg-sky-500/10' : 'border-white/10 bg-zinc-950/40'
      }`}
    >
      <span
        aria-hidden="true"
        className={`mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full ${line ? 'bg-sky-400/20 text-sky-200' : 'bg-white/5 text-zinc-500'}`}
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M2.5 11.5 6 8l2.5 2.5L13.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10.5 5.5h3v3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <div className="min-w-0 flex-1">
        <h2 id="tradeoff-history" className={`text-xs font-medium ${line ? 'text-sky-200' : 'text-zinc-400'}`}>
          From your recent checkouts
        </h2>
        <p aria-live="polite" className={`mt-0.5 line-clamp-2 text-sm ${line ? 'text-white' : 'text-zinc-500'}`}>
          {state.status === 'loading' && (
            <span aria-hidden="true" className="mt-1.5 block h-3 w-3/4 rounded bg-white/5 motion-safe:animate-pulse" />
          )}
          {line && state.text}
          {state.status === 'none' && 'No pattern in your recent checkouts here.'}
        </p>
      </div>
    </section>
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
  const offline = navigator.onLine === false;
  return (
    <section className={card}>
      <h2 className="text-sm font-medium text-white">Your goals didn&apos;t load</h2>
      <p className="mt-1 text-sm text-zinc-400">
        {offline
          ? 'You look offline. Reconnect, then try again. You can still save or buy now.'
          : 'TradeOff couldn’t reach your account just now. You can still save or buy now.'}
      </p>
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

function NoGoals({ onRetry }) {
  return (
    <section className={card}>
      <h2 className="text-sm font-medium text-white">Add a goal to see what this costs you</h2>
      <p className="mt-1 text-sm text-zinc-400">
        TradeOff compares each purchase with something you&apos;re saving for. You can still save or buy now.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <DashboardLink>Add a goal in the dashboard</DashboardLink>
        <button
          type="button"
          onClick={onRetry}
          className={`rounded-xl px-3 py-2 text-sm text-zinc-400 transition-colors hover:bg-white/5 hover:text-zinc-200 ${focusRing}`}
        >
          I&apos;ve added one
        </button>
      </div>
    </section>
  );
}

/** Opens the TradeOff dashboard in a new tab. */
function DashboardLink({ children }) {
  return (
    <a
      href={DASHBOARD_URL}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm font-medium text-zinc-900 transition-colors hover:bg-zinc-100 ${focusRing}`}
    >
      {children}
      <span aria-hidden="true">↗</span>
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function Unreadable({ primaryRef, onClose }) {
  return (
    <div className="mt-6">
      <h1 id="tradeoff-title" className="text-xl font-semibold tracking-tight text-white">
        Before you buy…
      </h1>
      <p id="tradeoff-summary" className="mt-2 text-sm text-zinc-400">
        TradeOff couldn&apos;t find the order total on this page, so it can&apos;t show what this costs your goals. Your
        checkout isn&apos;t affected.
      </p>
      <button
        ref={primaryRef}
        type="button"
        onClick={onClose}
        className={`mt-6 w-full rounded-xl border border-white/10 px-4 py-3 text-sm font-medium text-zinc-200 transition-colors hover:bg-white/5 ${focusRing}`}
      >
        Continue to checkout
      </button>
    </div>
  );
}

/* ---------- Opportunity Cost Engine area ---------- */

const pill = 'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs';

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
        {engine.status === 'failed' && <EngineFailed reason={engine.reason} facts={facts} onRetry={engine.retry} />}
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
        {typeof result.validated === 'boolean' && (
          <span
            className={`${pill} border font-medium ${
              result.validated
                ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-400/30 bg-amber-500/10 text-amber-300'
            }`}
          >
            {result.validated ? 'Facts verified ✓' : 'Sentence from the facts'}
          </span>
        )}
      </div>

      <p className="mt-3 text-base leading-relaxed text-white">{result.message}</p>

      {onDevice ? (
        <p className="mt-2 text-xs text-emerald-300">Nothing left this device.</p>
      ) : (
        <CloudPrivacyNote sentToCloud={result.sentToCloud} />
      )}

      {/* Folded by default: how long it took, and why (the cloud, or the facts-only sentence). */}
      <details className="group mt-2 text-xs text-zinc-500">
        <summary className={`w-fit cursor-pointer list-none rounded-md marker:hidden hover:text-zinc-300 [&::-webkit-details-marker]:hidden ${focusRing}`}>
          <span className="group-open:hidden">Details ▸</span>
          <span className="hidden group-open:inline">Hide details ▾</span>
        </summary>
        <p className="mt-2 tabular-nums">Answered in {result.latencyMs.toLocaleString()} ms.</p>
        {!result.validated && (
          <p className="mt-1">The AI&apos;s wording didn&apos;t match the numbers, so TradeOff wrote this from the facts.</p>
        )}
        {!onDevice && <CloudReason code={result.fallbackCode} />}
      </details>
    </div>
  );
}

/** Why the cloud answered instead of Gemini Nano, and how to turn Nano on when it can't run. */
function CloudReason({ code }) {
  const { text, help } = cloudReason(code);
  return (
    <p className="mt-1 text-xs text-zinc-500">
      {text}{' '}
      {help && (
        <a
          href={NANO_HELP_URL}
          target="_blank"
          rel="noopener noreferrer"
          className={`rounded text-zinc-400 underline decoration-dotted underline-offset-2 hover:text-zinc-200 ${focusRing}`}
        >
          How to turn on Gemini Nano<span className="sr-only"> (opens in a new tab)</span>
        </a>
      )}
    </p>
  );
}

// What each value sent to the cloud template is, in plain words (the goal's name included).
const CLOUD_FIELD_LABELS = {
  cartTotal: 'Cart total',
  goalName: 'Goal name',
  goalRemaining: 'Still needed for the goal',
  daysDelayed: 'Days delayed',
  percentOfRemaining: 'Share of what’s left (%)',
  tone: 'Tone',
};

function CloudPrivacyNote({ sentToCloud }) {
  const entries = Object.entries(sentToCloud ?? {});
  const hasGoalName = entries.some(([key]) => key === 'goalName');
  return (
    <details className="group mt-2 text-xs text-zinc-500">
      <summary
        className={`cursor-pointer list-none rounded-md marker:hidden hover:text-zinc-300 [&::-webkit-details-marker]:hidden ${focusRing}`}
      >
        Only these {entries.length} values were sent to the cloud{hasGoalName ? ', including your goal’s name' : ''}.{' '}
        <span className="text-zinc-400 underline decoration-dotted underline-offset-2 group-open:hidden">Show</span>
        <span className="hidden text-zinc-400 underline decoration-dotted underline-offset-2 group-open:inline">Hide</span>
      </summary>
      <ul className="mt-2 space-y-1">
        {entries.map(([key, value]) => (
          <li key={key} className="flex justify-between gap-4">
            <span className="text-zinc-500">{CLOUD_FIELD_LABELS[key] ?? key}</span>
            <span className="truncate text-zinc-300">{String(value)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2">Not sent to the cloud: the item, the store, your impulse score and how you arrived.</p>
    </details>
  );
}

/** The engine failed (offline, or an error): the sentence built on this device, and a retry. */
function EngineFailed({ reason, facts, onRetry }) {
  const offline = reason === 'offline';
  return (
    <div>
      <span className={`${pill} border border-amber-400/30 bg-amber-500/10 font-medium text-amber-300`}>
        {offline ? 'Offline' : 'AI unavailable'}
      </span>
      <p className="mt-3 text-base leading-relaxed text-white">{fallbackMessage(facts)}</p>
      <p className="mt-3 text-xs text-zinc-500">
        {offline
          ? 'You look offline, so TradeOff wrote this on this device from the facts above.'
          : 'The AI didn’t answer this time, so TradeOff wrote this on this device from the facts above.'}{' '}
        <button
          type="button"
          onClick={onRetry}
          className={`rounded text-zinc-300 underline decoration-dotted underline-offset-2 hover:text-white ${focusRing}`}
        >
          Try again
        </button>
      </p>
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
