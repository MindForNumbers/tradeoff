import { useState } from 'react';
import { useDashboard } from '../lib/dashboardContext';
import { MAX_AMOUNT, focusRing, inputClass, primaryButton, quietButton, toMoney } from '../lib/format';
import { friendlyFirestoreError, logRawError } from '../lib/friendlyErrors';
import { GOAL_TYPES, createGoal } from '../lib/goals';
import { DEFAULT_MONTHLY_SAVINGS } from '../lib/opportunityMath';
import { saveMonthlySavings, saveOnboarding, saveTone } from '../lib/userSettings';
import { MoneyInput } from './ui';

const TONES = [
  { id: 'gentle', label: 'Gentle', sample: '“This could wait a day; your trip is getting closer.”' },
  { id: 'direct', label: 'Direct', sample: '“This delays your trip by 16 days.”' },
  { id: 'tough', label: 'Tough', sample: '“16 more days until Lisbon. Still want it?”' },
];

/** First sign-in: three short steps (a goal, monthly savings, a tone). Skippable at any point. */
export default function SetupWizard() {
  const d = useDashboard();
  const [step, setStep] = useState(0);
  const [goal, setGoal] = useState({ goalName: '', goalType: 'savings', goalTarget: '', goalCurrent: '' });
  const [monthly, setMonthly] = useState('');
  const [tone, setTone] = useState('direct');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(task) {
    setError('');
    setBusy(true);
    try {
      await task();
      return true;
    } catch (err) {
      logRawError('setup', err);
      setError(err?.message?.startsWith('!') ? err.message.slice(1) : friendlyFirestoreError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const fail = (text) => Promise.reject(new Error(`!${text}`));
  const finish = () => run(() => saveOnboarding(d.uid, { setupDone: true }));

  async function next(e) {
    e.preventDefault();
    if (step === 0) {
      const name = goal.goalName.trim();
      const target = toMoney(goal.goalTarget);
      const current = goal.goalCurrent.trim() === '' ? 0 : toMoney(goal.goalCurrent);
      const ok = await run(() => {
        if (!name) return fail('Give your goal a name.');
        if (!(target > 0) || target > MAX_AMOUNT) return fail('Enter a target above $0.');
        if (Number.isNaN(current) || current < 0 || current > MAX_AMOUNT) return fail('“Saved so far” must be $0 or more.');
        return createGoal(d.uid, { goalName: name.slice(0, 80), goalType: goal.goalType, goalTarget: target, goalCurrent: current });
      });
      if (ok) setStep(1);
    } else if (step === 1) {
      const amount = monthly.trim() === '' ? null : toMoney(monthly);
      const ok = await run(() => {
        if (amount === null) return Promise.resolve();
        if (!(amount > 0) || amount > MAX_AMOUNT) return fail('Enter an amount above $0, or leave it empty.');
        return saveMonthlySavings(d.uid, amount);
      });
      if (ok) setStep(2);
    } else {
      const ok = await run(() => saveTone(d.uid, tone));
      if (ok) await finish();
    }
  }

  const titles = ['What are you saving for?', 'How much do you save a month?', 'How should TradeOff talk to you?'];
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-950/80 backdrop-blur-sm">
      <div className="flex min-h-full items-center justify-center p-4">
        <form onSubmit={next} role="dialog" aria-modal="true" aria-labelledby="setup-title" className="w-full max-w-lg rounded-3xl border border-white/10 bg-zinc-900 p-6 shadow-2xl sm:p-7">
          <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
            Setup · step {step + 1} of 3
          </p>
          <h2 id="setup-title" className="mt-1 text-xl font-semibold tracking-tight text-white">
            {titles[step]}
          </h2>
          <div aria-hidden="true" className="mt-3 flex gap-1.5">
            {[0, 1, 2].map((i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-emerald-400' : 'bg-white/10'}`} />
            ))}
          </div>

          {step === 0 && (
            <div className="mt-5 space-y-4">
              <p className="text-sm text-zinc-400">TradeOff compares every checkout with this goal.</p>
              <div>
                <label htmlFor="setup-goal" className="mb-1.5 block text-xs font-medium text-zinc-400">
                  Goal name
                </label>
                <input id="setup-goal" autoFocus maxLength={80} autoComplete="off" placeholder="Lisbon trip" value={goal.goalName} onChange={(e) => setGoal({ ...goal, goalName: e.target.value })} className={inputClass} />
              </div>
              <fieldset>
                <legend className="mb-1.5 block text-xs font-medium text-zinc-400">Type</legend>
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-zinc-950/60 p-1">
                  {GOAL_TYPES.map((t) => (
                    <label key={t.value} className={`cursor-pointer rounded-lg px-2 py-1.5 text-center text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400 ${goal.goalType === t.value ? 'bg-emerald-500/15 font-medium text-emerald-300' : 'text-zinc-400 hover:text-zinc-200'}`}>
                      <input type="radio" name="setup-type" value={t.value} checked={goal.goalType === t.value} onChange={() => setGoal({ ...goal, goalType: t.value })} className="sr-only" />
                      {t.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <div className="grid grid-cols-2 gap-3">
                <MoneyInput id="setup-target" label="Target" placeholder="3,000" value={goal.goalTarget} onChange={(e) => setGoal({ ...goal, goalTarget: e.target.value })} />
                <MoneyInput id="setup-current" label="Saved so far" placeholder="0" value={goal.goalCurrent} onChange={(e) => setGoal({ ...goal, goalCurrent: e.target.value })} />
              </div>
            </div>
          )}
          {step === 1 && (
            <div className="mt-5 space-y-3">
              <p className="text-sm text-zinc-400">Used to work out how many days a purchase delays your goal. Leave it empty to use {`$${DEFAULT_MONTHLY_SAVINGS}`} for now.</p>
              <MoneyInput id="setup-monthly" label="You save each month" placeholder={String(DEFAULT_MONTHLY_SAVINGS)} value={monthly} onChange={(e) => setMonthly(e.target.value)} autoFocus />
            </div>
          )}
          {step === 2 && (
            <fieldset className="mt-5 space-y-2">
              <legend className="sr-only">Tone</legend>
              {TONES.map((t) => (
                <label key={t.id} className={`flex cursor-pointer items-start gap-3 rounded-2xl border px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400 ${tone === t.id ? 'border-emerald-400/50 bg-emerald-500/10' : 'border-white/10 bg-zinc-950/40 hover:border-white/20'}`}>
                  <input type="radio" name="setup-tone" value={t.id} checked={tone === t.id} onChange={() => setTone(t.id)} className="mt-1 accent-emerald-400" />
                  <span>
                    <span className="block text-sm font-medium text-white">{t.label}</span>
                    <span className="block text-xs text-zinc-400">{t.sample}</span>
                  </span>
                </label>
              ))}
              <p className="text-xs text-zinc-500">You can change it any time in the extension’s toolbar popup.</p>
            </fieldset>
          )}

          {error && (
            <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {error}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <button type="button" onClick={finish} disabled={busy} className={`rounded-lg px-2 py-1.5 text-sm text-zinc-400 hover:text-zinc-200 ${focusRing}`}>
              Skip setup
            </button>
            <div className="flex gap-2">
              {step > 0 && (
                <button type="button" onClick={() => setStep(step - 1)} disabled={busy} className={quietButton}>
                  Back
                </button>
              )}
              <button type="submit" disabled={busy} className={primaryButton}>
                {busy ? 'Saving…' : step === 2 ? 'Finish' : 'Next'}
              </button>
            </div>
          </div>
          {step === 0 && (
            <p className="mt-4 border-t border-white/5 pt-4 text-center text-sm text-zinc-500">
              Just looking around?{' '}
              <button
                type="button"
                disabled={busy || d.sample.busy}
                onClick={async () => {
                  if (await finish()) d.sample.exists ? d.setView('sample') : d.sample.create();
                }}
                className={`rounded font-medium text-amber-200 hover:text-amber-100 ${focusRing}`}
              >
                Explore with sample data
              </button>
            </p>
          )}
        </form>
      </div>
    </div>
  );
}
