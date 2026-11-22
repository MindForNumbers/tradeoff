/*
 * Opportunity-cost math, shared by the dashboard's engine and the Chrome extension.
 * Pure functions only: no Firebase or browser-extension imports, so it can be
 * bundled anywhere.
 */

export const DAYS_PER_MONTH = 30.44;

/** Used until the user sets their monthly savings in the dashboard (users/{uid}.monthlySavings). */
export const DEFAULT_MONTHLY_SAVINGS = 500;

export const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** Page and user text: a short, single-line string with no markup characters. May be ''. */
export function sanitizeText(value, max = 80) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[{}<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** Goal names are user input: keep them a short, single-line label. */
export function sanitizeLabel(value, max = 80) {
  return sanitizeText(value, max) || 'your goal';
}

/* ---------- the numbers (never left to the model) ---------- */

export function computeFacts({ cartTotal, goal, monthlySavings }) {
  const target = Number(goal?.goalTarget) || 0;
  const current = Number(goal?.goalCurrent) || 0;
  const remaining = Math.max(0, Math.round((target - current) * 100) / 100);
  const dailySavings = monthlySavings / DAYS_PER_MONTH;
  const daysDelayed = Math.max(1, Math.ceil(cartTotal / dailySavings));
  const percentOfRemaining = remaining > 0 ? Math.min(999, Math.round((cartTotal / remaining) * 100)) : 0;

  return {
    cartTotal,
    goalName: sanitizeLabel(goal?.goalName),
    remaining,
    daysDelayed,
    percentOfRemaining,
  };
}

/** Deterministic message built only from computed facts (used when the AI can't be trusted or reached). */
export function fallbackMessage(facts) {
  return (
    `This ${money.format(facts.cartTotal)} purchase delays your ${facts.goalName} goal by ` +
    `${facts.daysDelayed} days and uses ${facts.percentOfRemaining}% of what you still need. ` +
    'Close the tab and wait 24 hours before deciding.'
  );
}
