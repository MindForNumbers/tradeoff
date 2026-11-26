import { useEffect, useMemo, useRef, useState } from 'react';
import { coachSuggestions, MIN_DECISIONS_FOR_COACH } from '../lib/coach';
import { MAX_RULES, describeRule, newRuleId, ruleName } from '../lib/coachRules';
import { runCoachReason } from '../lib/opportunityCostEngine';
import { saveRules } from '../lib/userSettings';

/*
 * TradeOff Coach (iteration I4b): up to 3 rule suggestions picked in code from the last 30 days,
 * each with a one-line reason (written by Gemini Nano on this device, or the cloud template with
 * counts and labels only, checked so it uses only the stats' numbers; built in code otherwise).
 * Apply saves the rule on users/{uid}.rules; the extension's Boss Mechanics enforces it.
 * "Not now" hides a suggestion on this device for 14 days.
 */

const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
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

export default function CoachCard({ uid, history, rules, rulesLoading, now }) {
  const [dismissed, setDismissed] = useState(() => readDismissed(uid, Date.now()));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const result = useMemo(
    () => (history.items ? coachSuggestions(history.items, { rules, dismissed, now: new Date(now) }) : null),
    [history.items, rules, dismissed, now]
  );

  async function write(next, failure) {
    setError('');
    setBusy(true);
    try {
      await saveRules(uid, next);
    } catch (err) {
      console.warn('[coach] saving rules failed', err);
      setError(failure);
    } finally {
      setBusy(false);
    }
  }

  const apply = (s) => write([...rules, { id: newRuleId(), type: s.type, enabled: true, ...s.params }], 'Couldn’t save that rule. Try again.');
  const notNow = (s) => {
    try {
      const raw = JSON.parse(localStorage.getItem(dismissedKey(uid)) ?? '{}');
      localStorage.setItem(dismissedKey(uid), JSON.stringify({ ...raw, [s.key]: now + SNOOZE_MS }));
    } catch {
      // storage blocked: it's hidden until the page reloads
    }
    setDismissed((d) => [...d, s.key]);
  };
  const toggle = (id) => write(rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)), 'Couldn’t update that rule. Try again.');
  const remove = (id) => write(rules.filter((r) => r.id !== id), 'Couldn’t remove that rule. Try again.');

  return (
    <section aria-labelledby="coach-title" className="rounded-3xl border border-white/10 bg-zinc-900/60 p-4 backdrop-blur-xl sm:p-6">
      <h2 id="coach-title" className="text-lg font-semibold tracking-tight text-white">
        TradeOff Coach
      </h2>
      <p className="mt-0.5 text-sm text-zinc-400">Rules you can apply, picked from your last 30 days. They only ever add a pause to Ignore &amp; Buy; Save is never locked.</p>

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
          {error}
        </p>
      )}

      <div className="mt-5">
        {history.loading || !result ? (
          <div aria-hidden="true" className="h-28 rounded-2xl bg-white/5 motion-safe:animate-pulse" />
        ) : !result.enough ? (
          <p className="rounded-2xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-zinc-400">
            Coach suggestions appear after {MIN_DECISIONS_FOR_COACH} checkouts in 30 days ({result.recent} so far).
          </p>
        ) : result.suggestions.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-white/10 px-5 py-6 text-center text-sm text-zinc-400">
            No new suggestions right now. Your checkouts look steady.
          </p>
        ) : (
          <ul className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {result.suggestions.map((s) => (
              <Suggestion key={s.key} uid={uid} suggestion={s} full={rules.length >= MAX_RULES} busy={busy || rulesLoading} onApply={() => apply(s)} onNotNow={() => notNow(s)} />
            ))}
          </ul>
        )}
      </div>

      <h3 className="mt-7 text-xs font-medium uppercase tracking-wider text-zinc-500">Your rules</h3>
      {rules.length === 0 ? (
        <p className="mt-2 text-sm text-zinc-500">No rules yet. Apply a suggestion and the extension starts using it at your next checkout.</p>
      ) : (
        <ul className="mt-2 divide-y divide-white/5 rounded-2xl border border-white/10 bg-zinc-950/40">
          {rules.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <p className={`text-sm font-medium ${r.enabled ? 'text-white' : 'text-zinc-500'}`}>{ruleName(r)}</p>
                <p className="text-xs text-zinc-500">{describeRule(r)}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={r.enabled}
                aria-label={`${ruleName(r)}: ${r.enabled ? 'on' : 'off'}`}
                disabled={busy}
                onClick={() => toggle(r.id)}
                className={`relative h-6 w-11 shrink-0 rounded-full motion-safe:transition-colors ${focusRing} ${r.enabled ? 'bg-emerald-500' : 'bg-zinc-700'} disabled:opacity-60`}
              >
                <span
                  aria-hidden="true"
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow motion-safe:transition-[left] ${r.enabled ? 'left-[1.375rem]' : 'left-0.5'}`}
                />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => remove(r.id)}
                className={`rounded-lg px-2.5 py-1 text-xs text-zinc-400 hover:bg-white/5 hover:text-rose-300 disabled:opacity-60 ${focusRing}`}
              >
                Remove
              </button>
            </li>
          ))}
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
    runCoachReason(suggestion).then((r) => {
      try {
        sessionStorage.setItem(key, JSON.stringify(r));
      } catch {
        // storage full: written again next time
      }
      setWritten(r);
    });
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
          className={`flex-1 rounded-xl bg-emerald-500 px-3 py-2 text-sm font-semibold text-zinc-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`}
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
