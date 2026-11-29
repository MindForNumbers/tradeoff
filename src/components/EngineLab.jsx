import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { cloudAvailable } from '../lib/firebaseCore';
import {
  computeFacts,
  getOnDeviceStatus,
  preloadOnDevice,
  runOpportunityCostEngine,
  warmUpOnDevice,
} from '../lib/opportunityCostEngine';
import { fallbackMessage } from '../lib/opportunityMath';
import { friendlyEngineError, logRawError } from '../lib/friendlyErrors';
import { configSources } from '../lib/remoteConfig';

const ARRIVAL_SOURCES = [
  { value: 'clicked an ad', label: 'Clicked an ad' },
  { value: 'social media', label: 'Social media' },
  { value: 'a promo email', label: 'Promo email' },
  { value: 'typed the address', label: 'Typed the URL' },
];

const STATUS_UI = {
  checking: { label: 'Checking Gemini Nano…', dot: 'bg-zinc-500', text: 'text-zinc-400' },
  available: { label: 'Gemini Nano ready', dot: 'bg-emerald-400', text: 'text-emerald-300' },
  downloadable: { label: 'Gemini Nano not downloaded', dot: 'bg-amber-400', text: 'text-amber-300' },
  downloading: { label: 'Gemini Nano downloading', dot: 'bg-amber-400 animate-pulse', text: 'text-amber-300' },
  unavailable: { label: 'Gemini Nano unavailable here', dot: 'bg-zinc-500', text: 'text-zinc-400' },
  unsupported: { label: 'No on-device model in this browser', dot: 'bg-zinc-500', text: 'text-zinc-400' },
};

const formatMoney = (n) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n) || 0);

function toMoney(raw) {
  const cleaned = String(raw).replace(/[$,\s]/g, '');
  if (cleaned === '') return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

const inputClass =
  'w-full rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 transition focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/20';

export default function EngineLab({ goals, loading, savedMonthlySavings }) {
  const eligibleGoals = useMemo(
    () => goals.filter((g) => Number(g.goalTarget) > Number(g.goalCurrent)),
    [goals]
  );

  const [goalId, setGoalId] = useState('');
  const [cartTotal, setCartTotal] = useState('249.99');
  // Defaults to the saved monthly savings until the user types their own value here.
  const [monthlySavingsInput, setMonthlySavings] = useState(null);
  const monthlySavings = monthlySavingsInput ?? String(savedMonthlySavings ?? 500);
  const [impulseScore, setImpulseScore] = useState(78);
  const [itemCategory, setItemCategory] = useState('Wireless earbuds');
  const [store, setStore] = useState('amazon.com');
  const [arrivedVia, setArrivedVia] = useState(ARRIVAL_SOURCES[0].value);
  const [forceCloud, setForceCloud] = useState(false);

  const [nanoStatus, setNanoStatus] = useState('checking');
  const [downloadPct, setDownloadPct] = useState(null);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  // No AI could answer here (no on-device model, and no cloud on this site): the facts-only sentence.
  const [factsOnly, setFactsOnly] = useState(null);

  // Load Gemini Nano into memory on the first interaction with the form,
  // so it is warm by the time the user clicks Run.
  const preloadStarted = useRef(false);
  const handleFirstInteraction = useCallback(() => {
    if (preloadStarted.current) return;
    preloadStarted.current = true;
    preloadOnDevice();
  }, []);

  const refreshStatus = useCallback(() => {
    getOnDeviceStatus().then(setNanoStatus);
  }, []);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  // Keep the selected goal valid as goals change: use the picked goal while it is
  // still eligible, otherwise the first eligible one. Derived during render, so no effect.
  const selectedGoal = eligibleGoals.find((g) => g.id === goalId) ?? eligibleGoals[0];
  const selectedGoalId = selectedGoal?.id ?? '';

  function handleRun(e) {
    e.preventDefault();
    if (running) return;

    const total = toMoney(cartTotal);
    const savings = toMoney(monthlySavings);
    if (!selectedGoal) return setError('Add a goal that is not fully funded yet.');
    if (!(total > 0)) return setError('Cart total must be greater than $0.');
    if (!(savings > 0)) return setError('Monthly savings must be greater than $0.');

    // Must run synchronously inside the click: Chrome needs a user gesture
    // to initialize (or download) Gemini Nano.
    if (!forceCloud) {
      warmUpOnDevice((p) => setDownloadPct(Math.round(p * 100))).catch(() => {});
    }

    setRunning(true);
    setError('');
    setResult(null);
    setFactsOnly(null);

    runOpportunityCostEngine({
      goal: selectedGoal,
      cartTotal: total,
      monthlySavings: savings,
      forceCloud: forceCloud && cloudAvailable,
      privateContext: { impulseScore, itemCategory, store, arrivedVia },
    })
      .then(setResult)
      .catch((err) => {
        if (err?.name === 'CloudUnavailableError') {
          // Expected on the hosted dashboard: show what the extension shows when no AI answers.
          const facts = computeFacts({ cartTotal: total, goal: selectedGoal, monthlySavings: savings });
          setFactsOnly({ message: fallbackMessage(facts) });
          return;
        }
        logRawError('Engine Lab run', err);
        setError(friendlyEngineError(err));
      })
      .finally(() => {
        setRunning(false);
        refreshStatus();
      });
  }

  const status = STATUS_UI[nanoStatus] ?? STATUS_UI.unavailable;
  const impulseColor =
    impulseScore >= 70 ? 'text-rose-300' : impulseScore >= 40 ? 'text-amber-300' : 'text-emerald-300';

  return (
    <section className="rounded-3xl border border-white/10 bg-zinc-900/60 p-6 backdrop-blur-xl">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold text-white">Opportunity Cost Engine</h2>
            <span className="rounded-full border border-indigo-400/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
              Hybrid AI
            </span>
          </div>
          <p className="mt-1 text-sm text-zinc-400">
            Simulate a checkout. Private signals stay on-device; the cloud only sees the numbers.
          </p>
        </div>
        <div className={`flex items-center gap-2 text-xs ${status.text}`}>
          <span className={`h-2 w-2 rounded-full ${status.dot}`} />
          {status.label}
          {nanoStatus === 'downloading' && downloadPct !== null && ` · ${downloadPct}%`}
        </div>
      </div>

      {!cloudAvailable && <CloudUnavailableNote />}
      <ConfigSources />

      {loading ? (
        <div className="mt-6 h-40 animate-pulse rounded-2xl bg-white/5" />
      ) : eligibleGoals.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-white/10 px-6 py-10 text-center text-sm text-zinc-500">
          Add a goal that isn't fully funded yet to try the engine.
        </div>
      ) : (
        <div className="mt-6 grid gap-6 lg:grid-cols-5">
          {/* Inputs */}
          <form
            onSubmit={handleRun}
            onPointerDown={handleFirstInteraction}
            onFocus={handleFirstInteraction}
            noValidate
            className="space-y-4 lg:col-span-2"
          >
            <div>
              <label htmlFor="engineGoal" className="mb-1.5 block text-xs font-medium text-zinc-400">Goal</label>
              <select
                id="engineGoal"
                value={selectedGoalId}
                onChange={(e) => setGoalId(e.target.value)}
                className={inputClass}
              >
                {eligibleGoals.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.goalName} ({formatMoney(g.goalTarget - g.goalCurrent)} to go)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <MoneyField id="cartTotal" label="Cart total" value={cartTotal} onChange={setCartTotal} />
              <MoneyField id="monthlySavings" label="You save / month" value={monthlySavings} onChange={setMonthlySavings} />
            </div>

            <div className="rounded-2xl border border-white/5 bg-zinc-950/40 p-4">
              <p className="flex items-center gap-1.5 text-xs font-medium text-zinc-400">
                <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="4" y="11" width="16" height="10" rx="2" />
                  <path d="M8 11V7a4 4 0 0 1 8 0v4" />
                </svg>
                Private signals: on-device only
              </p>

              <div className="mt-3">
                <div className="flex items-baseline justify-between">
                  <label htmlFor="impulse" className="text-xs text-zinc-500">Impulse score</label>
                  <span className={`text-sm font-semibold tabular-nums ${impulseColor}`}>{impulseScore}</span>
                </div>
                <input
                  id="impulse"
                  type="range"
                  min="0"
                  max="100"
                  value={impulseScore}
                  onChange={(e) => setImpulseScore(Number(e.target.value))}
                  className="mt-2 w-full accent-emerald-400"
                />
              </div>

              <div className="mt-3 grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="item" className="mb-1.5 block text-xs text-zinc-500">Item</label>
                  <input id="item" value={itemCategory} maxLength={60} onChange={(e) => setItemCategory(e.target.value)} className={inputClass} />
                </div>
                <div>
                  <label htmlFor="store" className="mb-1.5 block text-xs text-zinc-500">Store</label>
                  <input id="store" value={store} maxLength={60} onChange={(e) => setStore(e.target.value)} className={inputClass} />
                </div>
              </div>

              <div className="mt-3">
                <label htmlFor="arrived" className="mb-1.5 block text-xs text-zinc-500">Arrived via</label>
                <select id="arrived" value={arrivedVia} onChange={(e) => setArrivedVia(e.target.value)} className={inputClass}>
                  {ARRIVAL_SOURCES.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <label
              className={`flex items-center justify-between rounded-xl border border-white/10 bg-zinc-950/40 px-3.5 py-2.5 text-sm ${
                cloudAvailable ? 'cursor-pointer text-zinc-300' : 'cursor-not-allowed text-zinc-500'
              }`}
            >
              <span>
                Force cloud route
                {!cloudAvailable && <span className="block text-xs text-zinc-500">Not available on this site yet</span>}
              </span>
              <input
                type="checkbox"
                checked={forceCloud && cloudAvailable}
                disabled={!cloudAvailable}
                onChange={(e) => setForceCloud(e.target.checked)}
                className="h-4 w-4 accent-indigo-400"
              />
            </label>

            <button
              type="submit"
              disabled={running}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {running && (
                <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
                  <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              )}
              {running ? 'Calculating…' : 'Run reality check'}
            </button>
          </form>

          {/* Output */}
          <div className="lg:col-span-3" aria-live="polite">
            {error && (
              <div role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                {error}
              </div>
            )}

            {factsOnly && <FactsOnlyResult message={factsOnly.message} />}

            {!error && !result && !factsOnly && (
              <div className="flex h-full min-h-56 items-center justify-center rounded-2xl border border-dashed border-white/10 px-6 text-center text-sm text-zinc-500">
                {running ? 'The engine is thinking…' : 'Run a reality check to see which route answers.'}
              </div>
            )}

            {result && <EngineResult result={result} />}
          </div>
        </div>
      )}
    </section>
  );
}

/** Each Remote Config parameter's value and source ("Remote Config" or "default"). */
function ConfigSources() {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let live = true;
    configSources().then((r) => live && setRows(r), () => live && setRows([]));
    return () => {
      live = false;
    };
  }, []);
  const published = rows?.filter((r) => r.source === 'Remote Config').length ?? 0;
  return (
    <details className="group mt-4 rounded-2xl border border-white/10 bg-zinc-950/40 px-4 py-3 text-xs text-zinc-400">
      <summary className="cursor-pointer select-none font-medium text-zinc-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400">
        Remote Config{' '}
        <span className="font-normal text-zinc-500">
          {rows === null ? '· loading…' : `· ${published} of ${rows.length} from Remote Config, the rest are defaults`}
        </span>
      </summary>
      {rows && rows.length > 0 && (
        <table className="mt-3 w-full text-left">
          <thead className="text-zinc-500">
            <tr>
              <th scope="col" className="py-1 pr-3 font-medium">Parameter</th>
              <th scope="col" className="py-1 pr-3 font-medium">Value</th>
              <th scope="col" className="py-1 font-medium">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-1 pr-3 font-mono text-zinc-300">{r.key}</td>
                <td className="py-1 pr-3 font-mono break-all text-zinc-200">{r.value}</td>
                <td className={`py-1 ${r.source === 'Remote Config' ? 'text-emerald-300' : 'text-zinc-500'}`}>{r.source}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </details>
  );
}

/** The hosted dashboard has no App Check provider yet, so AI Logic would reject cloud calls. */
function CloudUnavailableNote() {
  return (
    <div role="note" className="mt-4 rounded-2xl border border-indigo-400/20 bg-indigo-500/5 px-4 py-3 text-sm text-zinc-300">
      <p className="font-medium text-indigo-200">The cloud route isn’t available on this hosted demo yet</p>
      <p className="mt-1 text-zinc-400">
        Cloud calls need App Check, which this site doesn’t have yet. Gemini Nano still answers here if your Chrome has
        it; otherwise you’ll see the sentence built from the facts. The Chrome extension uses both routes as usual.
      </p>
    </div>
  );
}

function FactsOnlyResult({ message }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-zinc-950/40 p-5">
      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-xs text-zinc-400">
        Built from the facts
      </span>
      <p className="mt-3 text-base leading-relaxed text-white">{message}</p>
      <p className="mt-3 text-xs text-zinc-500">
        Gemini Nano isn’t available in this browser, and the cloud route isn’t set up on this site yet, so TradeOff wrote
        this from the numbers. Try the Chrome extension for the AI version.
      </p>
    </div>
  );
}

function MoneyField({ id, label, value, onChange }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-zinc-400">{label}</label>
      <div className="relative">
        <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm text-zinc-500">$</span>
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${inputClass} pl-7 tabular-nums`}
        />
      </div>
    </div>
  );
}

function EngineResult({ result }) {
  const onDevice = result.route === 'on-device';

  return (
    <div className="space-y-4">
      <div
        className={`rounded-2xl border p-5 ${
          onDevice ? 'border-emerald-400/25 bg-emerald-500/5' : 'border-indigo-400/25 bg-indigo-500/5'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${
              onDevice ? 'bg-emerald-500/15 text-emerald-300' : 'bg-indigo-500/15 text-indigo-300'
            }`}
          >
            <span className={`h-1.5 w-1.5 rounded-full ${onDevice ? 'bg-emerald-400' : 'bg-indigo-400'}`} />
            {onDevice ? 'On-device · Gemini Nano' : 'Cloud · Server Prompt Template'}
          </span>
          <span className="rounded-full border border-white/10 px-2.5 py-1 text-xs text-zinc-400 tabular-nums">
            {result.latencyMs.toLocaleString()} ms
          </span>
          <span className="rounded-full border border-white/10 px-2.5 py-1 text-xs capitalize text-zinc-400">
            {result.tone} tone
          </span>
          {typeof result.validated === 'boolean' && (
            <span
              className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                result.validated
                  ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-amber-400/30 bg-amber-500/10 text-amber-300'
              }`}
            >
              {result.validated ? 'Facts verified ✓' : 'Fallback sentence'}
            </span>
          )}
        </div>

        <p className="mt-4 text-lg leading-relaxed text-white">{result.message}</p>

        {result.fallbackReason && (
          <p className="mt-3 text-xs text-zinc-500">
            {result.fallbackCode === 'forced' ? 'Cloud route forced for testing.' : `Fell back to cloud: ${result.fallbackReason}`}
          </p>
        )}
      </div>

      <dl className="grid grid-cols-3 gap-3">
        <Fact label="Goal delayed" value={`${result.facts.daysDelayed} days`} />
        <Fact label="Of what's left" value={`${result.facts.percentOfRemaining}%`} />
        <Fact label="Still needed" value={formatMoney(result.facts.remaining)} />
      </dl>

      <div className="rounded-2xl border border-white/5 bg-zinc-950/40 p-4">
        <p className="text-xs font-medium text-zinc-400">What left this device</p>
        {onDevice ? (
          <p className="mt-2 text-sm text-emerald-300">
            Nothing. The prompt, your goal and your shopping signals stayed on this computer.
          </p>
        ) : (
          <>
            <ul className="mt-2 space-y-1 text-sm">
              {Object.entries(result.sentToCloud).map(([key, value]) => (
                <li key={key} className="flex justify-between gap-4">
                  <span className="font-mono text-xs text-zinc-500">{key}</span>
                  <span className="truncate text-zinc-300">{String(value)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-zinc-500">
              Kept on device: impulse score, item, store, local time, how you arrived.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function Fact({ label, value }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-zinc-950/40 px-4 py-3">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-1 text-base font-semibold text-white tabular-nums">{value}</dd>
    </div>
  );
}