import { useEffect, useMemo, useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { useAuth } from '../hooks/useAuth';
import { GOAL_TYPES, createGoal, deleteGoal, subscribeToGoals } from '../lib/goals';
import { DEFAULT_MONTHLY_SAVINGS } from '../lib/opportunityMath';
import { saveMonthlySavings, subscribeToSettings } from '../lib/userSettings';
import EngineLab from './EngineLab';

/* ---------- helpers ---------- */

const MAX_AMOUNT = 1_000_000_000;

const currency = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
});
const formatMoney = (n) => currency.format(Number.isFinite(n) ? n : 0);

/** Parses "1,250.5" / "$1250" → 1250.5, rounded to cents. Returns NaN if invalid. */
function toMoney(raw) {
  const cleaned = String(raw).replace(/[$,\s]/g, '');
  if (cleaned === '') return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

function friendlyAuthError(err) {
  switch (err?.code) {
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized. Add it under Firebase Auth → Settings → Authorized domains.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not enabled. Turn it on under Firebase Auth → Sign-in method.';
    case 'auth/firebase-app-check-token-is-invalid':
      return 'App Check rejected this request. Register your debug token in the Firebase console.';
    default:
      return err?.message || 'Sign-in failed. Please try again.';
  }
}

function friendlyFirestoreError(err) {
  switch (err?.code) {
    case 'permission-denied':
      return 'Permission denied. Check your Firestore rules and that your App Check debug token is registered.';
    case 'unavailable':
      return "Can't reach Firestore right now. Check your connection.";
    case 'failed-precondition':
      return 'Firestore is not ready. Make sure a database exists for this project.';
    default:
      return err?.message || 'Something went wrong.';
  }
}

/* ---------- root ---------- */

export default function Dashboard() {
  const user = useAuth();

  if (user === undefined) return <FullScreenLoader />;
  if (!user) return <SignInScreen />;
  return <DashboardView key={user.uid} user={user} />;
}

/* ---------- shared UI ---------- */

function Backdrop({ children }) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-zinc-950">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-40 left-1/2 h-[480px] w-[880px] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-48 -right-32 h-[420px] w-[420px] rounded-full bg-indigo-500/10 blur-3xl"
      />
      <div className="relative">{children}</div>
    </div>
  );
}

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid h-9 w-9 place-items-center rounded-xl bg-linear-to-br from-emerald-400 to-teal-600 shadow-lg shadow-emerald-500/20">
        <svg viewBox="0 0 24 24" className="h-5 w-5 text-zinc-950" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 17l5-5 4 4 7-8" />
          <path d="M15 8h5v5" />
        </svg>
      </div>
      <span className="text-lg font-semibold tracking-tight text-white">TradeOff</span>
    </div>
  );
}

function Spinner({ className = 'h-5 w-5' }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function FullScreenLoader() {
  return (
    <Backdrop>
      <div className="grid min-h-screen place-items-center text-emerald-400">
        <Spinner className="h-8 w-8" />
      </div>
    </Backdrop>
  );
}

function ProgressBar({ value, className = 'h-2' }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={`w-full overflow-hidden rounded-full bg-white/5 ${className}`}>
      <div
        className="h-full rounded-full bg-linear-to-r from-emerald-400 to-teal-400 transition-[width] duration-700 ease-out"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/* ---------- signed out ---------- */

function SignInScreen() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  async function handleSignIn() {
    setError('');
    setPending(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const silent = ['auth/popup-closed-by-user', 'auth/cancelled-popup-request'];
      if (!silent.includes(err?.code)) setError(friendlyAuthError(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Backdrop>
      <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
        <div className="mb-10 flex justify-center">
          <Logo />
        </div>

        <div className="rounded-3xl border border-white/10 bg-zinc-900/60 p-8 shadow-2xl backdrop-blur-xl">
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Calculate your true opportunity cost.
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-zinc-400">
            Set the goals that matter to you. Right before you check out, the Opportunity Cost Engine
            shows you what that impulse buy really costs: in days, dollars and dreams delayed.
          </p>

          <button
            type="button"
            onClick={handleSignIn}
            disabled={pending}
            className="mt-8 flex w-full items-center justify-center gap-3 rounded-xl bg-white px-4 py-3 text-sm font-medium text-zinc-900 shadow-sm transition hover:bg-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-900 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending ? (
              <Spinner className="h-4 w-4" />
            ) : (
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
                <path d="M10 17l5-5-5-5" />
                <path d="M15 12H3" />
              </svg>
            )}
            {pending ? 'Opening Google…' : 'Continue with Google'}
          </button>

          {error && (
            <p role="alert" className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">
              {error}
            </p>
          )}
        </div>

        <p className="mt-6 text-center text-xs text-zinc-500">
          Your goals sync securely to the TradeOff Chrome extension.
        </p>
      </div>
    </Backdrop>
  );
}

/* ---------- signed in ---------- */

function DashboardView({ user }) {
  const [goals, setGoals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [settings, setSettings] = useState({ loading: true, monthlySavings: null });

  useEffect(
    () =>
      subscribeToSettings(
        user.uid,
        (data) => setSettings({ loading: false, ...data }),
        (err) => {
          setError(friendlyFirestoreError(err));
          setSettings((s) => ({ ...s, loading: false }));
        }
      ),
    [user.uid]
  );

  useEffect(() => {
    const unsubscribe = subscribeToGoals(
      user.uid,
      (data) => {
        setGoals(data);
        setError('');
        setLoading(false);
      },
      (err) => {
        setError(friendlyFirestoreError(err));
        setLoading(false);
      }
    );
    return unsubscribe;
  }, [user.uid]);

  const stats = useMemo(() => {
    const saved = goals.reduce((sum, g) => sum + (Number(g.goalCurrent) || 0), 0);
    const target = goals.reduce((sum, g) => sum + (Number(g.goalTarget) || 0), 0);
    const completed = goals.filter((g) => g.goalTarget > 0 && g.goalCurrent >= g.goalTarget).length;
    return {
      saved,
      target,
      completed,
      count: goals.length,
      progress: target > 0 ? Math.min(100, (saved / target) * 100) : 0,
    };
  }, [goals]);

  return (
    <Backdrop>
      <Header user={user} />

      <main className="mx-auto max-w-6xl px-6 pb-16">
        <section className="pt-6 pb-8">
          <p className="text-sm text-zinc-400">
            Welcome back{user.displayName ? `, ${user.displayName.split(' ')[0]}` : ''}.
          </p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-white">Your financial runway</h1>
        </section>

        {error && (
          <div role="alert" className="mb-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        <TotalSavedCard stats={stats} loading={loading} />

        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          <div className="space-y-6 lg:col-span-2">
            <GoalForm uid={user.uid} />
            <MonthlySavingsCard key={settings.loading ? 'loading' : 'loaded'} uid={user.uid} settings={settings} />
          </div>
          <div className="lg:col-span-3">
            <GoalList uid={user.uid} goals={goals} loading={loading} onError={setError} />
          </div>
        </div>

        <div className="mt-6">
          <EngineLab goals={goals} loading={loading} savedMonthlySavings={settings.monthlySavings} />
        </div>
      </main>
    </Backdrop>
  );
}

function Header({ user }) {
  const [imgFailed, setImgFailed] = useState(false);
  const initials = (user.displayName || user.email || '?')
    .split(/[\s@]/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0].toUpperCase())
    .join('');

  return (
    <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
      <Logo />
      <div className="flex items-center gap-3">
        {user.photoURL && !imgFailed ? (
          <img
            src={user.photoURL}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="h-9 w-9 rounded-full ring-2 ring-white/10"
          />
        ) : (
          <div className="grid h-9 w-9 place-items-center rounded-full bg-zinc-800 text-xs font-semibold text-zinc-300 ring-2 ring-white/10">
            {initials}
          </div>
        )}
        <button
          type="button"
          onClick={() => signOut(auth)}
          className="rounded-lg border border-white/10 px-3 py-1.5 text-sm text-zinc-300 transition hover:border-white/20 hover:bg-white/5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Sign out
        </button>
      </div>
    </header>
  );
}

function TotalSavedCard({ stats, loading }) {
  return (
    <section className="relative overflow-hidden rounded-3xl border border-emerald-400/20 bg-linear-to-br from-emerald-500/15 via-zinc-900/80 to-zinc-900/80 p-8 shadow-2xl shadow-emerald-950/40 backdrop-blur-xl">
      <div aria-hidden="true" className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-emerald-400/10 blur-2xl" />

      <div className="relative flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
        <div>
          <p className="flex items-center gap-2 text-sm font-medium text-emerald-300">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400" />
            Total Money Saved
          </p>
          {loading ? (
            <div className="mt-3 h-14 w-64 animate-pulse rounded-xl bg-white/5" />
          ) : (
            <p className="mt-2 text-5xl font-semibold tracking-tight text-white tabular-nums md:text-6xl">
              {formatMoney(stats.saved)}
            </p>
          )}
          <p className="mt-2 text-sm text-zinc-400">
            {stats.target > 0
              ? `of ${formatMoney(stats.target)} across all goals`
              : 'Add your first goal to start tracking'}
          </p>
        </div>

        <dl className="grid grid-cols-3 gap-3 md:w-96">
          <Stat label="Goals" value={stats.count} />
          <Stat label="Completed" value={stats.completed} />
          <Stat label="Progress" value={`${Math.round(stats.progress)}%`} />
        </dl>
      </div>

      <ProgressBar value={stats.progress} className="relative mt-8 h-2.5" />
    </section>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-zinc-950/40 px-4 py-3">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-1 text-xl font-semibold text-white tabular-nums">{value}</dd>
    </div>
  );
}

const EMPTY_FORM = { goalName: '', goalType: 'savings', goalTarget: '', goalCurrent: '' };

function GoalForm({ uid }) {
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
      fail(friendlyFirestoreError(err));
    }
  }

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 transition focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/20';

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="rounded-3xl border border-white/10 bg-zinc-900/60 p-6 backdrop-blur-xl"
    >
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
    </form>
  );
}

/** Monthly savings (users/{uid}.monthlySavings): used by the Chrome extension's reality check. */
function MonthlySavingsCard({ uid, settings }) {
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
      setStatus({ state: 'error', message: friendlyFirestoreError(err) });
    }
  }

  const inputClass =
    'w-full rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 transition focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/20';

  return (
    <form onSubmit={handleSubmit} noValidate className="rounded-3xl border border-white/10 bg-zinc-900/60 p-6 backdrop-blur-xl">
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
    </form>
  );
}

function MoneyInput({ id, label, className, ...props }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-zinc-400">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-zinc-500">$</span>
        <input id={id} type="text" inputMode="decimal" autoComplete="off" className={`${className} pl-7 tabular-nums`} {...props} />
      </div>
    </div>
  );
}

function GoalList({ uid, goals, loading, onError }) {
  const [deletingId, setDeletingId] = useState(null);

  async function handleDelete(goal) {
    if (!window.confirm(`Delete "${goal.goalName}"? This can't be undone.`)) return;
    setDeletingId(goal.id);
    try {
      await deleteGoal(uid, goal.id);
    } catch (err) {
      onError(friendlyFirestoreError(err));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-zinc-900/60 p-6 backdrop-blur-xl">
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
                    <button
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
                    </button>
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