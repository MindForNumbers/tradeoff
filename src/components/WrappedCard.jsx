import { useEffect, useMemo, useRef, useState } from 'react';
import { nanoQueue } from '../lib/nanoQueue';
import { HOUR_BANDS, INTENTS, INTENT_LABELS, MIN_DECISIONS_FOR_SUMMARY, computeStats, streakCopy } from '../lib/wrappedStats';
import { cloudVariables, fallbackSummary } from '../lib/wrappedSummary';
import { SampleBadge } from './ui';

// The engine (with firebase/ai) loads on demand, after the first paint.
const loadEngine = () => import('../lib/opportunityCostEngine');

/*
 * Wrapped (iteration I4a): this week's or this month's checkout stats as a card, with a short
 * summary written by Gemini Nano on this device (or the cloud template, which gets only totals,
 * counts and labels), checked so it can't invent numbers, and built in code otherwise.
 * The summary is cached for this browser session per set of stats, so the cloud isn't asked
 * again on every visit.
 */

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const CACHE_PREFIX = 'tradeoff:wrapped:';

function rangeLabel(stats) {
  if (stats.period === 'month') return monthName.format(stats.range.start);
  const last = new Date(stats.range.end.getFullYear(), stats.range.end.getMonth(), stats.range.end.getDate() - 1);
  return `${shortDate.format(stats.range.start)} – ${shortDate.format(last)}`;
}

function readCache(key) {
  try {
    const raw = sessionStorage.getItem(CACHE_PREFIX + key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCache(key, value) {
  try {
    sessionStorage.setItem(CACHE_PREFIX + key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the summary is simply written again next time
  }
}

/** The calm-day streak chip (dashboard header). Positive copy only. */
export function StreakChip({ streak, className = '' }) {
  if (!streak?.started) return null;
  const copy = streakCopy(streak);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border border-emerald-400/25 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-200 ${className}`}
      title={`Days in a row without a high-impulse purchase.${copy.best ? ` ${copy.best}.` : ''}`}
    >
      <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
        <path d="M3 13c0-5 4-9 10-10-1 6-5 10-10 10Z" strokeLinejoin="round" />
        <path d="M3 13 8 8" strokeLinecap="round" />
      </svg>
      {copy.title}
    </span>
  );
}

export default function WrappedCard({ uid, history, now, sample = false }) {
  const [period, setPeriod] = useState('week');
  const stats = useMemo(() => (history.items ? computeStats(history.items, { period, now: new Date(now) }) : null), [history.items, period, now]);

  return (
    <section aria-labelledby="wrapped-title" className="rounded-3xl border border-white/10 bg-zinc-900/60 p-4 backdrop-blur-xl sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="wrapped-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-white">
            {sample ? 'Sample Wrapped' : 'Your Wrapped'}
            {sample && <SampleBadge />}
          </h2>
          <p className="mt-0.5 text-sm text-zinc-400">{stats ? rangeLabel(stats) : 'Loading…'}</p>
        </div>
        <div role="group" aria-label="Wrapped period" className="inline-flex rounded-xl border border-white/10 bg-zinc-950/60 p-1">
          {[
            ['week', 'Weekly'],
            ['month', 'Monthly'],
          ].map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={period === value}
              onClick={() => setPeriod(value)}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium motion-safe:transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                period === value ? 'bg-white text-zinc-900' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {history.loading ? (
        <div aria-hidden="true" className="mt-5 h-72 rounded-3xl bg-white/5 motion-safe:animate-pulse" />
      ) : stats.decisions === 0 ? (
        <EmptyWrapped stats={stats} />
      ) : (
        <WrappedBody uid={uid} stats={stats} />
      )}
    </section>
  );
}

function EmptyWrapped({ stats }) {
  return (
    <div className="mt-5 rounded-3xl border border-dashed border-white/10 px-6 py-12 text-center">
      <p className="text-base font-medium text-white">Nothing to wrap yet this {stats.period}</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-zinc-400">
        Your Wrapped fills in as TradeOff pauses checkouts: the money you held back, where and when the pull was strongest, and what
        was behind it.
      </p>
      {stats.streak.started && (
        <p className="mt-4 text-sm text-emerald-300">{streakCopy(stats.streak).title}. Nice and calm.</p>
      )}
    </div>
  );
}

function WrappedBody({ uid, stats }) {
  const band = HOUR_BANDS.find((b) => b.id === stats.risk.band);
  const streak = streakCopy(stats.streak);
  const maxIntent = Math.max(1, ...Object.values(stats.intents.counts));
  return (
    <div className="mt-5 overflow-hidden rounded-3xl border border-emerald-400/20 bg-linear-to-br from-emerald-500/20 via-zinc-900 to-indigo-500/15 shadow-2xl shadow-emerald-950/30 p-5 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-emerald-300">This {stats.period}</p>
          <p className="mt-2 text-5xl font-semibold tracking-tight text-white tabular-nums">{money.format(stats.saved.amount)}</p>
          <p className="mt-1 text-sm text-zinc-300">
            held back by waiting on {plural(stats.saved.count, 'checkout')} · {plural(stats.decisions, 'decision')} in all
          </p>
        </div>
        {stats.streak.started && (
          <div className="rounded-2xl border border-white/10 bg-zinc-950/40 px-4 py-3 text-right">
            <p className="text-sm font-semibold text-emerald-200">{streak.title}</p>
            {streak.best && <p className="mt-0.5 text-xs text-zinc-400">{streak.best}</p>}
          </div>
        )}
      </div>

      <dl className="mt-6 grid grid-cols-3 gap-2">
        <Tile
          label="Bought"
          note={stats.outcomes.legacyBought === 0 ? 'order confirmed' : `${stats.outcomes.confirmed} with order confirmed`}
          value={stats.outcomes.bought}
        />
        <Tile label="Went ahead" note="waiting for an order" value={stats.outcomes.continued} />
        <Tile label="Changed your mind" note="went ahead, no order" value={stats.outcomes.didntBuy} accent />
      </dl>

      <div className="mt-6 grid grid-cols-1 gap-5 sm:grid-cols-2">
        <Panel title="Top stores">
          {stats.topStores.length ? (
            <ol className="space-y-1.5">
              {stats.topStores.map((s, i) => (
                <li key={s.store} className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="truncate text-zinc-200">
                    <span className="mr-2 text-zinc-500 tabular-nums">{i + 1}</span>
                    {s.store}
                  </span>
                  <span className="shrink-0 text-zinc-400 tabular-nums">{plural(s.count, 'time')}</span>
                </li>
              ))}
            </ol>
          ) : (
            <Muted>No store names yet.</Muted>
          )}
        </Panel>

        <Panel title="What was behind it">
          {stats.intents.tagged ? (
            <ul className="space-y-1.5">
              {INTENTS.filter((k) => stats.intents.counts[k] > 0).map((k) => (
                <li key={k} className="grid grid-cols-[5.5rem_1fr_1.5rem] items-center gap-2 text-sm">
                  <span className="text-zinc-300">{INTENT_LABELS[k]}</span>
                  <span className="h-1.5 overflow-hidden rounded-full bg-white/10">
                    <span
                      className="block h-full rounded-full bg-emerald-400 motion-safe:transition-[width] motion-safe:duration-500"
                      style={{ width: `${(stats.intents.counts[k] / maxIntent) * 100}%` }}
                    />
                  </span>
                  <span className="text-right text-zinc-400 tabular-nums">{stats.intents.counts[k]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Muted>No tags yet. Tap “What’s behind this one?” in the checkout overlay next time.</Muted>
          )}
        </Panel>

        <Panel title="When the pull was strongest">
          {band ? (
            <p className="text-sm text-zinc-200">
              <span className="font-semibold capitalize text-white">{band.label}</span> <span className="text-zinc-500">({band.hours})</span>
              {stats.risk.day && (
                <>
                  , mostly on <span className="font-semibold text-white">{stats.risk.day}</span>
                </>
              )}
            </p>
          ) : (
            <Muted>No close calls this {stats.period}.</Muted>
          )}
        </Panel>

        <Panel title="Impulse level and reality checks">
          <p className="text-sm text-zinc-200">
            Average impulse level:{' '}
            {stats.impulse.average ? <span className="font-semibold capitalize text-white">{stats.impulse.average}</span> : <span className="text-zinc-500">not enough yet</span>}
          </p>
          <p className="mt-1.5 text-sm text-zinc-200">
            {stats.routes.onDeviceShare === null ? (
              <span className="text-zinc-500">No AI reality checks yet.</span>
            ) : (
              <>
                <span className="font-semibold text-white tabular-nums">{stats.routes.onDeviceShare}%</span> written on this device
                <span className="text-zinc-500"> · {stats.routes.cloud} in the cloud</span>
              </>
            )}
          </p>
        </Panel>
      </div>

      {stats.enough ? (
        <Summary uid={uid} stats={stats} />
      ) : (
        <p className="mt-6 rounded-2xl border border-white/10 bg-zinc-950/40 px-4 py-3 text-sm text-zinc-400">
          Your written summary appears after {MIN_DECISIONS_FOR_SUMMARY} checkouts this {stats.period} ({stats.decisions} so far).
        </p>
      )}
    </div>
  );
}

function Tile({ label, note, value, accent = false }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-zinc-950/40 px-3 py-3 sm:px-4">
      <dt className="text-xs text-zinc-400">{label}</dt>
      <dd className={`mt-1 text-2xl font-semibold tabular-nums ${accent ? 'text-teal-200' : 'text-white'}`}>{value}</dd>
      <dd className="text-[11px] text-zinc-500">{note}</dd>
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <div>
      <h3 className="mb-2 text-xs font-medium uppercase tracking-wider text-zinc-500">{title}</h3>
      {children}
    </div>
  );
}

const Muted = ({ children }) => <p className="text-sm text-zinc-500">{children}</p>;

/* ---------- the written summary ---------- */

const ROUTE_UI = {
  'on-device': { label: 'On-device · Gemini Nano', cls: 'bg-emerald-500/15 text-emerald-300', dot: 'bg-emerald-400' },
  cloud: { label: 'Cloud · Server Prompt Template', cls: 'bg-indigo-500/15 text-indigo-300', dot: 'bg-indigo-400' },
  code: { label: 'Written from your stats', cls: 'bg-white/10 text-zinc-300', dot: 'bg-zinc-400' },
};

function Summary({ uid, stats }) {
  const [rewrites, setRewrites] = useState(0);
  const [results, setResults] = useState({});
  const inFlight = useRef(new Set());
  // Same stats, same summary: the key covers everything the summary is written from.
  const key = useMemo(
    () => `${uid}:${JSON.stringify([cloudVariables(stats), stats.topStores, stats.risk.day, stats.intents.counts])}:${rewrites}`,
    [uid, stats, rewrites]
  );
  const result = results[key] ?? readCache(key);

  useEffect(() => {
    if (result || inFlight.current.has(key)) return;
    inFlight.current.add(key);
    // Tracked from now, so the daily check-in waits for it (nanoQueue.js).
    const done = nanoQueue.track('wrapped');
    loadEngine()
      .then((engine) => engine.runWrappedSummary(stats))
      .catch(() => ({ route: 'code', aiRoute: null, text: fallbackSummary(stats), validated: false, sentToCloud: null, templateId: null, reason: 'The AI part of the page didn’t load.' }))
      .then((r) => {
        inFlight.current.delete(key);
        if (r.aiRoute) writeCache(key, r);
        setResults((all) => ({ ...all, [key]: r }));
      })
      .finally(done);
  }, [key, result, stats]);

  if (!result) {
    return (
      <div className="mt-6 rounded-2xl border border-white/10 bg-zinc-950/40 p-5" aria-busy="true">
        <p className="text-sm text-zinc-400">Writing your summary…</p>
        <div aria-hidden="true" className="mt-3 h-4 w-3/4 rounded bg-white/5 motion-safe:animate-pulse" />
        <div aria-hidden="true" className="mt-2 h-4 w-1/2 rounded bg-white/5 motion-safe:animate-pulse" />
      </div>
    );
  }

  const ui = ROUTE_UI[result.route] ?? ROUTE_UI.code;
  return (
    <div className="mt-6 rounded-2xl border border-white/10 bg-zinc-950/50 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${ui.cls}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${ui.dot}`} />
          {ui.label}
        </span>
        {result.validated && (
          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-300">
            Numbers checked ✓
          </span>
        )}
        <button
          type="button"
          onClick={() => setRewrites((n) => n + 1)}
          className="ml-auto rounded-lg px-2 py-1 text-xs text-zinc-400 hover:bg-white/5 hover:text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400"
        >
          Write again
        </button>
      </div>
      <p aria-live="polite" className="mt-3 text-base leading-relaxed text-white">
        {result.text}
      </p>
      {result.route === 'code' && result.reason && <p className="mt-2 text-xs text-zinc-500">{result.reason}</p>}

      <div className="mt-4 rounded-xl border border-white/5 bg-zinc-950/40 p-4">
        <p className="text-xs font-medium text-zinc-400">What left this device</p>
        {result.sentToCloud ? (
          <details className="group mt-2">
            <summary className="cursor-pointer list-none text-sm text-indigo-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 rounded">
              {Object.keys(result.sentToCloud).length} totals, counts and labels <span className="text-zinc-500 group-open:hidden">· show</span>
              <span className="hidden text-zinc-500 group-open:inline">· hide</span>
            </summary>
            <ul className="mt-2 space-y-1 text-sm">
              {Object.entries(result.sentToCloud).map(([k, v]) => (
                <li key={k} className="flex flex-wrap justify-between gap-x-4">
                  <span className="font-mono text-xs text-zinc-500">{k}</span>
                  <span className="break-words text-zinc-300">{String(v)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-zinc-500">Kept on device: store names, item names, days and times (only the hour band label was sent).</p>
          </details>
        ) : (
          <p className="mt-2 text-sm text-emerald-300">Nothing. Your stats and the summary stayed on this computer.</p>
        )}
      </div>
    </div>
  );
}
