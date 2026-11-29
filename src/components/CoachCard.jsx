import { useEffect, useMemo, useRef, useState } from 'react';
import { coachSuggestions, MIN_DECISIONS_FOR_COACH } from '../lib/coach';
import { MAX_RULES, describeRule, newRuleId, ruleName } from '../lib/coachRules';
import { nanoQueue } from '../lib/nanoQueue';

// The engine (with firebase/ai) loads on demand, after the first paint.
const loadEngine = () => import('../lib/opportunityCostEngine');
import { describeCheckin } from '../lib/checkin';
import { saveCheckin, saveRules } from '../lib/userSettings';

/*
 * TradeOff Coach (iteration I4b; in I5 the agent's "Suggested actions" and "Your rules"): up to 3 rule suggestions picked in code from the last 30 days,
 * each with a one-line reason (written by Gemini Nano on this device, or the cloud template with
 * counts and labels only, checked so it uses only the stats' numbers; built in code otherwise).
 * Apply saves the rule on users/{uid}.rules; the extension's Boss Mechanics enforces it.
 * "Not now" hides a suggestion on this device for 14 days.
 */

const NOT_NOW_MS = 14 * 24 * 60 * 60 * 1000;
const dismissedKey = (uid) => `tradeoff:coach-not-now:${uid}`;
const reasonKey = (uid, s) => `tradeoff:coach-reason:${uid}:${JSON.stringify([s.key, s.params, s.facts])}`;
const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400';

function readDismissed(uid, now) {
  try {
    const raw = JSON.parse(localStorage.getItem(dismissedKey(uid)) ?? '{}');
    return Object.entries(raw).filter(([, until]) => typeof until === 'number' && until > now).map(([k]) => k);
  } catch {
    return [];
  }
}

function readSession(key) {
  try {
    return JSON.parse(sessionStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

/** The rules writer with a busy flag and an error message (shared by both parts). */
function useRulesWriter() {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function write(task, failure) {
    setError('');
    setBusy(true);
    try {
      await task();
    } catch (err) {
      console.warn('[coach] saving failed', err);
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  return { error, busy, write };
}

const ErrorLine = ({ error }) =>
  error ? (
    <p role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
      {error}
    </p>
  ) : null;

/**
 * The Coach's rule suggestions, shown as the agent's "Suggested actions" while the chat is empty
 * (I5). Apply saves the rule (users/{uid}.rules); "Not now" hides it here for 14 days.
 */
export function SuggestedActions({ uid, history, rules, rulesLoading, now, layout = 'grid', readOnly = false }) {
  const [dismissed, setDismissed] = useState(() => readDismissed(uid, Date.now()));
  const { error, busy, write } = useRulesWriter();
  const result = useMemo(
    () => (history.items ? coachSuggestions(history.items, { rules, dismissed, now: new Date(now) }) : null),
    [history.items, rules, dismissed, now]
  );
  const apply = (s) => write(() => saveRules(uid, [...rules, { id: newRuleId(), type: s.type, enabled: true, ...s.params }]), 'Couldn’t save that rule. Try again.');
  const notNow = (s) => {
    try {
      const raw = JSON.parse(localStorage.getItem(dismissedKey(uid)) ?? '{}');
      localStorage.setItem(dismissedKey(uid), JSON.stringify({ ...raw, [s.key]: now + NOT_NOW_MS }));
    } catch {
      // storage blocked: it's hidden until the page reloads
    }
    setDismissed((d) => [...d, s.key]);
  };

  return (
    <div>
      <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500">{layout === 'stack' ? 'Insights from your checkouts' : 'Suggested rules'}</h3>
      <p className="mt-0.5 text-xs text-zinc-500">Picked from the last 30 days. Rules only ever add a pause to Buy anyway; Wait 24 hours is never locked.</p>
      {readOnly && <p className="mt-1 text-xs text-amber-200/80">Sample data: Apply is off. Switch to your data to apply a rule.</p>}
      <ErrorLine error={error} />
      <div className="mt-3">
        {history.loading || !result ? (
          <div aria-hidden="true" className="h-28 rounded-2xl bg-white/5 motion-safe:animate-pulse" />
        ) : !result.enough ? (
          <p className="rounded-2xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-zinc-400">
            Suggested actions appear after {MIN_DECISIONS_FOR_COACH} checkouts in 30 days ({result.recent} so far).
          </p>
        ) : result.suggestions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-zinc-400">
            No new suggestions right now. Your checkouts look steady.
          </p>
        ) : (
          <ul className={layout === 'stack' ? 'space-y-3' : 'grid grid-cols-1 gap-3 md:grid-cols-3'}>
            {result.suggestions.map((s) => (
              <Suggestion key={s.key} uid={uid} suggestion={s} full={rules.length >= MAX_RULES} busy={busy || rulesLoading || readOnly} onApply={() => apply(s)} onNotNow={() => notNow(s)} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const Switch = ({ on, label, disabled, onToggle }) => (
  <button
    type="button"
    role="switch"
    aria-checked={on}
    aria-label={label}
    disabled={disabled}
    onClick={onToggle}
    className={`relative h-6 w-11 shrink-0 rounded-full motion-safe:transition-colors ${focusRing} ${on ? 'bg-emerald-500' : 'bg-zinc-700'} disabled:opacity-60`}
  >
    <span aria-hidden="true" className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow motion-safe:transition-[left] ${on ? 'left-[1.375rem]' : 'left-0.5'}`} />
  </button>
);

/** "Your rules": the Coach rules and the weekly check-in reminder, each with on/off and Remove. */
export function YourRules({ uid, rules, checkin, readOnly = false }) {
  const { error, busy, write } = useRulesWriter();
  const toggle = (id) => write(() => saveRules(uid, rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r))), 'Couldn’t update that rule. Try again.');
  const remove = (id) => write(() => saveRules(uid, rules.filter((r) => r.id !== id)), 'Couldn’t remove that rule. Try again.');
  const toggleCheckin = () => write(() => saveCheckin(uid, { ...checkin, enabled: !checkin.enabled }), 'Couldn’t update the reminder. Try again.');
  const removeCheckin = () => write(() => saveCheckin(uid, null), 'Couldn’t remove the reminder. Try again.');
  const removeButton = (onClick) => (
    <button type="button" disabled={busy} onClick={onClick} className={`rounded-lg px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/5 hover:text-rose-300 disabled:opacity-60 ${focusRing}`}>
      Remove
    </button>
  );

  return (
    <section aria-labelledby="rules-title" className="rounded-3xl border border-white/10 bg-zinc-900/60 p-4 backdrop-blur-xl sm:p-6">
      <h2 id="rules-title" className="text-lg font-semibold tracking-tight text-white">
        Your rules
      </h2>
      <p className="mt-0.5 text-sm text-zinc-400">The extension uses them at your next checkout. Rules only ever add a pause; Wait 24 hours is never locked.</p>
      <ErrorLine error={error} />
      {rules.length === 0 && !checkin ? (
        <p className="mt-3 text-sm text-zinc-500">No rules yet. Apply a suggested action, or ask TradeOff for one.</p>
      ) : (
        <ul className="mt-3 divide-y divide-white/5 rounded-2xl border border-white/10 bg-zinc-950/40">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${r.enabled ? 'text-white' : 'text-zinc-500'}`}>{ruleName(r)}</p>
                <p className="text-xs text-zinc-500">{describeRule(r)}</p>
              </div>
              {readOnly ? (
                <span className="text-xs text-zinc-500">{r.enabled ? 'On' : 'Off'}</span>
              ) : (
                <>
                  <Switch on={r.enabled} label={`${ruleName(r)}: ${r.enabled ? 'on' : 'off'}`} disabled={busy} onToggle={() => toggle(r.id)} />
                  {removeButton(() => remove(r.id))}
                </>
              )}
            </li>
          ))}
          {checkin && !readOnly && (
            <li className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${checkin.enabled ? 'text-white' : 'text-zinc-500'}`}>Weekly check-in</p>
                <p className="text-xs text-zinc-500">{describeCheckin(checkin)}: a Chrome notification that opens Ask TradeOff</p>
              </div>
              <Switch on={checkin.enabled} label={`Weekly check-in: ${checkin.enabled ? 'on' : 'off'}`} disabled={busy} onToggle={toggleCheckin} />
              {removeButton(removeCheckin)}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

const ROUTE_LABEL = { 'on-device': 'Written on this device', cloud: 'Written in the cloud (counts and labels only)', code: 'From your stats' };

function Suggestion({ uid, suggestion, full, busy, onApply, onNotNow }) {
  const key = reasonKey(uid, suggestion);
  const [written, setWritten] = useState(null);
  const inFlight = useRef(false);
  const reason = written ?? readSession(key);

  useEffect(() => {
    if (reason || inFlight.current) return;
    inFlight.current = true;
    // Tracked from now, so the daily check-in waits for it (nanoQueue.js).
    const done = nanoQueue.track('coach');
    loadEngine()
      .then((engine) => engine.runCoachReason(suggestion))
      .then(
        (r) => {
          try {
            sessionStorage.setItem(key, JSON.stringify(r));
          } catch {
            // storage full: written again next time
          }
          setWritten(r);
        },
        () => setWritten({ route: 'code', text: suggestion.reason, validated: false, sentToCloud: null, reason: 'The AI part of the page didn’t load.' })
      )
      .finally(done);
  }, [key, reason, suggestion]);

  return (
    <li className="flex flex-col rounded-2xl border border-emerald-400/15 bg-linear-to-br from-emerald-500/10 to-zinc-950/40 p-4">
      <p className="text-sm font-semibold text-white">{ruleName({ type: suggestion.type, ...suggestion.params })}</p>
      <p className="mt-0.5 text-xs text-zinc-400">{suggestion.preview}</p>
      <p aria-live="polite" className="mt-3 flex-1 text-sm leading-relaxed text-zinc-200">
        {reason ? reason.text : <span className="text-zinc-500">{suggestion.reason}</span>}
      </p>
      {reason && <p className="mt-1 text-[11px] text-zinc-500">{ROUTE_LABEL[reason.route] ?? ROUTE_LABEL.code}</p>}
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          onClick={onApply}
          disabled={busy || full}
          title={full ? `You have ${MAX_RULES} rules, the most there can be. Remove one first.` : undefined}
          className={`flex-1 rounded-xl bg-emerald-500 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400 ${focusRing}`}
        >
          Apply
        </button>
        <button type="button" onClick={onNotNow} className={`rounded-xl border border-white/10 px-3 py-2 text-sm text-zinc-300 hover:bg-white/5 ${focusRing}`}>
          Not now
        </button>
      </div>
    </li>
  );
}
