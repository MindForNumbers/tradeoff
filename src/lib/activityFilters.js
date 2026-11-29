import { decisionStatus } from './decisionStatus.js';
import { periodRange } from './wrappedStats.js';

// The glossary's outcomes, as filters (stored values stay 'saved' and 'continued').
export const STATUS_FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'waiting', label: 'Waiting', test: (s) => s === 'saved' },
  { id: 'went-ahead', label: 'Went ahead', test: (s, r) => r.decision === 'continued' || s === 'bought' },
  { id: 'bought', label: 'Bought', test: (s) => s === 'bought' },
  { id: 'changed', label: 'Changed your mind', test: (s) => s === 'didnt-buy' },
];

/** The Activity page's filters (pure): status (a STATUS_FILTERS id), store, intent, period ('week' | 'month' | 'all'). */
export function filterDecisions(items, { status = 'all', store = '', intent = '', period = 'all', now = Date.now() } = {}) {
  const test = (STATUS_FILTERS.find((f) => f.id === status) ?? STATUS_FILTERS[0]).test;
  const range = period === 'all' ? null : periodRange(period, new Date(now));
  return items.filter(
    (r) =>
      test(decisionStatus(r, now), r) &&
      (!store || r.store === store) &&
      (!intent || r.intent === intent) &&
      (!range || (r.createdAt && r.createdAt >= range.start && r.createdAt < range.end))
  );
}
