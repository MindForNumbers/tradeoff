import { useEffect, useState } from 'react';
import { MoneyInput, PageHeader, ProgressBar, SampleBadge, Spinner } from '../components/ui';
import { useDashboard } from '../lib/dashboardContext';
import { MAX_AMOUNT, card, formatMoney, inputClass, toMoney } from '../lib/format';
import { friendlyFirestoreError, logRawError } from '../lib/friendlyErrors';
import { GOAL_TYPES, createGoal, deleteGoal } from '../lib/goals';
import { DEFAULT_MONTHLY_SAVINGS } from '../lib/opportunityMath';
import { useTitle } from '../lib/router';
import { goalRunway } from '../lib/runway';
import { saveMonthlySavings } from '../lib/userSettings';

export default function Goals() {
  useTitle('Goals');
  const d = useDashboard();
  const runway = goalRunway(d.goals, d.settings.monthlySavings);
  return (
    <div>
      <PageHeader title="Goals" sample={d.isSample} subtitle={runway.text} />
      {d.isSample && (
        <p className="mb-4 rounded-2xl border border-amber-300/30 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
          These are the sample goals. Switch back to your data to add or change your own.
        </p>
      )}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-5">
        <div className="space-y-6 xl:col-span-2">
          <GoalForm uid={d.uid} disabled={d.isSample} />
          <MonthlySavingsCard key={d.settings.loading ? 'loading' : `loaded-${d.view}`} uid={d.uid} settings={d.settings} disabled={d.isSample} />
        </div>
        <div className="xl:col-span-3">
          <GoalList uid={d.uid} goals={d.goals} loading={d.goalsLoading} sample={d.isSample} onError={(err) => d.setSourceError('goal-delete', err)} />
        </div>
      </div>
    </div>
  );
}

const EMPTY_FORM = { goalName: '', goalType: 'savings', goalTarget: '', goalCurrent: '' };

function GoalForm({ uid, disabled = false }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [status, setStatus] = useState({ state: 'idle', message: '' });

  useEffect(() => {
    if (status.state !== 'success') return;
    const t = setTimeout(() => setStatus({ state: 'idle', message: '' }), 3000);
    return () => clearTimeout(t);
  }, [status]);

  const update = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const fail = (message) => setStatus({ state: 'error', message });

  async function handleSubmit(e) {
    e.preventDefault();
    if (status.state === 'saving') return;

    const goalName = form.goalName.trim();
    const goalTarget = toMoney(form.goalTarget);
    const goalCurrent = form.goalCurrent.trim() === '' ? 0 : toMoney(form.goalCurrent);

    if (!goalName) return fail('Give your goal a name.');
    if (goalName.length > 80) return fail('Keep the goal name under 80 characters.');
    if (!(goalTarget > 0)) return fail('Target amount must be greater than $0.');
    if (Number.isNaN(goalCurrent) || goalCurrent < 0) return fail('Current amount must be $0 or more.');
    if (goalTarget > MAX_AMOUNT || goalCurrent > MAX_AMOUNT) return fail('That amount is too large.');

    setStatus({ state: 'saving', message: '' });
    try {
      await createGoal(uid, { goalName, goalType: form.goalType, goalTarget, goalCurrent });
      setForm({ ...EMPTY_FORM, goalType: form.goalType });
      setStatus({ state: 'success', message: `"${goalName}" added to your goals.` });
    } catch (err) {
      logRawError('create goal', err);
      fail(friendlyFirestoreError(err));
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={`${card} p-6`}>
      <fieldset disabled={disabled} className="min-w-0">
      <h2 className="text-lg font-semibold text-white">New goal</h2>
      <p className="mt-1 text-sm text-zinc-400">What are you saving toward?</p>

      <div className="mt-6 space-y-4">
        <div>
          <label htmlFor="goalName" className="mb-1.5 block text-xs font-medium text-zinc-400">
            Goal name
          </label>
          <input
            id="goalName"
            type="text"
            maxLength={80}
            autoComplete="off"
            placeholder="Playa del Carmen trip"
            value={form.goalName}
            onChange={update('goalName')}
            className={inputClass}
          />
        </div>

        <fieldset>
          <legend className="mb-1.5 block text-xs font-medium text-zinc-400">Type</legend>
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-zinc-950/60 p-1">
            {GOAL_TYPES.map((t) => (
              <label
                key={t.value}
                className={`cursor-pointer rounded-lg px-2 py-1.5 text-center text-sm transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-emerald-400 ${
                  form.goalType === t.value
                    ? 'bg-emerald-500/15 font-medium text-emerald-300'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <input
                  type="radio"
                  name="goalType"
                  value={t.value}
                  checked={form.goalType === t.value}
                  onChange={update('goalType')}
                  className="sr-only"
                />
                {t.label}
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <MoneyInput id="goalTarget" label="Target amount" placeholder="3,000" value={form.goalTarget} onChange={update('goalTarget')} className={inputClass} />
          <MoneyInput id="goalCurrent" label="Saved so far" placeholder="0" value={form.goalCurrent} onChange={update('goalCurrent')} className={inputClass} />
        </div>
      </div>

      <button
        type="submit"
        disabled={status.state === 'saving'}
        className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {status.state === 'saving' && <Spinner className="h-4 w-4" />}
        {status.state === 'saving' ? 'Saving…' : 'Add goal'}
      </button>

      <div aria-live="polite" className="min-h-[1.25rem]">
        {status.state === 'error' && <p className="mt-3 text-sm text-rose-300">{status.message}</p>}
        {status.state === 'success' && <p className="mt-3 text-sm text-emerald-300">{status.message}</p>}
      </div>
      </fieldset>
    </form>
  );
}

/** Monthly savings (users/{uid}.monthlySavings): used by the Chrome extension's reality check. */
function MonthlySavingsCard({ uid, settings, disabled = false }) {
  const saved = settings.monthlySavings;
  const [value, setValue] = useState(saved == null ? '' : String(saved));
  const [status, setStatus] = useState({ state: 'idle', message: '' });

  async function handleSubmit(e) {
    e.preventDefault();
    if (status.state === 'saving') return;
    const amount = toMoney(value);
    if (!(amount > 0)) return setStatus({ state: 'error', message: 'Enter an amount greater than $0.' });
    if (amount > MAX_AMOUNT) return setStatus({ state: 'error', message: 'That amount is too large.' });
    setStatus({ state: 'saving', message: '' });
    try {
      await saveMonthlySavings(uid, amount);
      setStatus({ state: 'success', message: 'Saved. The extension uses it from your next checkout.' });
    } catch (err) {
      logRawError('save monthly savings', err);
      setStatus({ state: 'error', message: friendlyFirestoreError(err) });
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={`${card} p-6`}>
      <fieldset disabled={disabled} className="min-w-0">
      <h2 className="text-lg font-semibold text-white">Monthly savings</h2>
      <p className="mt-1 text-sm text-zinc-400">
        How much you put toward your goals each month. The extension uses it to work out how long a purchase delays a goal
        {saved == null && !settings.loading ? ` (${formatMoney(DEFAULT_MONTHLY_SAVINGS)} until you set it)` : ''}.
      </p>
      <div className="mt-5 flex items-end gap-3">
        <div className="flex-1">
          <MoneyInput
            id="monthlySavingsSetting"
            label="You save / month"
            placeholder={String(DEFAULT_MONTHLY_SAVINGS)}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            disabled={settings.loading}
            className={inputClass}
          />
        </div>
        <button
          type="submit"
          disabled={settings.loading || status.state === 'saving'}
          className="flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {status.state === 'saving' && <Spinner className="h-4 w-4" />}
          Save
        </button>
      </div>
      <div aria-live="polite" className="min-h-[1.25rem]">
        {status.state === 'error' && <p className="mt-3 text-sm text-rose-300">{status.message}</p>}
        {status.state === 'success' && <p className="mt-3 text-sm text-emerald-300">{status.message}</p>}
      </div>
      </fieldset>
    </form>
  );
}

function GoalList({ uid, goals, loading, sample = false, onError }) {
  const [deletingId, setDeletingId] = useState(null);

  async function handleDelete(goal) {
    if (!window.confirm(`Delete "${goal.goalName}"? This can't be undone.`)) return;
    setDeletingId(goal.id);
    onError(null);
    try {
      await deleteGoal(uid, goal.id);
    } catch (err) {
      onError(err);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className={`${card} p-6`}>
      <div className="flex items-baseline justify-between">
        <h2 className="text-lg font-semibold text-white">Your goals</h2>
        {!loading && goals.length > 0 && <span className="text-xs text-zinc-500">{goals.length} active</span>}
      </div>

      <div className="mt-5 space-y-3">
        {loading &&
          [0, 1, 2].map((i) => <div key={i} className="h-24 animate-pulse rounded-2xl bg-white/5" />)}

        {!loading && goals.length === 0 && (
          <div className="rounded-2xl border border-dashed border-white/10 px-6 py-12 text-center">
            <p className="text-sm font-medium text-zinc-300">No goals yet</p>
            <p className="mt-1 text-sm text-zinc-500">
              Add one on the left. It's what TradeOff weighs every impulse buy against.
            </p>
          </div>
        )}

        {!loading &&
          goals.map((goal) => {
            const target = Number(goal.goalTarget) || 0;
            const current = Number(goal.goalCurrent) || 0;
            const pct = target > 0 ? (current / target) * 100 : 0;
            const done = pct >= 100;
            const typeLabel = GOAL_TYPES.find((t) => t.value === goal.goalType)?.label ?? 'Savings';

            return (
              <article
                key={goal.id}
                className="group rounded-2xl border border-white/5 bg-zinc-950/40 p-4 transition hover:border-white/10"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h3 className="truncate font-medium text-white">{goal.goalName}</h3>
                      <span className="shrink-0 rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-zinc-400">
                        {typeLabel}
                      </span>
                      {sample && <SampleBadge />}
                      {done && (
                        <span className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          Funded
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-zinc-400 tabular-nums">
                      <span className="text-zinc-200">{formatMoney(current)}</span> of {formatMoney(target)}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold text-emerald-300 tabular-nums">
                      {Math.min(100, Math.round(pct))}%
                    </span>
                    {!sample && <button
                      type="button"
                      onClick={() => handleDelete(goal)}
                      disabled={deletingId === goal.id}
                      aria-label={`Delete ${goal.goalName}`}
                      className="rounded-lg p-1.5 text-zinc-600 opacity-0 transition hover:bg-rose-500/10 hover:text-rose-300 focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 group-hover:opacity-100 disabled:opacity-50"
                    >
                      {deletingId === goal.id ? (
                        <Spinner className="h-4 w-4" />
                      ) : (
                        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" />
                        </svg>
                      )}
                    </button>}
                  </div>
                </div>

                <ProgressBar value={pct} className="mt-3 h-1.5" />
              </article>
            );
          })}
      </div>
    </section>
  );
}