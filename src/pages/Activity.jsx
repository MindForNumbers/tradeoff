import { useMemo, useState } from 'react';
import { DecisionList, PageHeader } from '../components/ui';
import { useDashboard } from '../lib/dashboardContext';
import { STATUS_FILTERS, filterDecisions } from '../lib/activityFilters';
import { card, formatMoney, inputClass, plural } from '../lib/format';
import { useTitle } from '../lib/router';
import { INTENTS, INTENT_LABELS } from '../lib/wrappedStats';

const PERIODS = [
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: 'all', label: 'All' },
];

function initialStatus() {
  const s = new URLSearchParams(window.location.search).get('status');
  return STATUS_FILTERS.some((f) => f.id === s) ? s : 'all';
}

export default function Activity() {
  useTitle('Activity');
  const { history, isSample, now } = useDashboard();
  const [status, setStatus] = useState(initialStatus);
  const [store, setStore] = useState('');
  const [intent, setIntent] = useState('');
  const [period, setPeriod] = useState('all');
  const items = useMemo(() => history.items ?? [], [history.items]);
  const stores = useMemo(() => [...new Set(items.map((r) => r.store).filter(Boolean))].sort(), [items]);

  const filtered = useMemo(() => filterDecisions(items, { status, store, intent, period, now }), [items, status, store, intent, period, now]);
  const sum = filtered.reduce((s, r) => s + Math.round((r.amount || 0) * 100), 0) / 100;

  return (
    <div>
      <PageHeader title="Activity" sample={isSample} subtitle={isSample ? 'Every sample checkout, newest first.' : `Your checkout decisions, newest first${items.length >= 500 ? ' (the newest 500; totals on Home count all of them)' : ''}.`} />
      <div className={`${card} p-4 sm:p-5`}>
        <div role="group" aria-label="Outcome" className="flex flex-wrap gap-1.5">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={status === f.id}
              onClick={() => setStatus(f.id)}
              className={`rounded-full border px-3 py-1 text-sm transition focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 ${status === f.id ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-100' : 'border-white/10 text-zinc-400 hover:text-zinc-200'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Select id="activity-store" label="Store" value={store} onChange={setStore} options={[['', 'All stores'], ...stores.map((s) => [s, s])]} />
          <Select id="activity-intent" label="What was behind it" value={intent} onChange={setIntent} options={[['', 'Any tag'], ...INTENTS.map((i) => [i, INTENT_LABELS[i]])]} />
          <Select id="activity-period" label="Period" value={period} onChange={setPeriod} options={PERIODS.map((p) => [p.id, p.label])} />
        </div>
        <p aria-live="polite" className="mt-4 text-sm text-zinc-400">
          {plural(filtered.length, 'decision')} · {formatMoney(sum)}
        </p>
        <div className="mt-1">
          {history.loading ? (
            <div aria-hidden="true" className="h-40 animate-pulse rounded-2xl bg-white/5" />
          ) : (
            <DecisionList items={filtered} now={now} sample={isSample} empty={<p className="py-10 text-center text-sm text-zinc-500">{items.length ? 'Nothing matches these filters.' : 'No decisions yet.'}</p>} />
          )}
        </div>
      </div>
    </div>
  );
}

function Select({ id, label, value, onChange, options }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-zinc-500">
        {label}
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </div>
  );
}
