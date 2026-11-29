import { DAYS_PER_MONTH, DEFAULT_MONTHLY_SAVINGS, formatDuration, money } from './opportunityMath.js';

/**
 * The Home greeting's goal-runway line, computed in code: the unfinished goal closest to done at
 * the monthly savings ("Your Stocks goal is about 6 weeks away at $500 a month."). Pure.
 * Returns { text, goalId }.
 */
/** "Your trip goal" ("Your emergency goal" when the name already ends in goal). */
export const yourGoal = (name) => `Your ${String(name ?? '').trim()}${/\bgoal$/i.test(String(name ?? '').trim()) ? '' : ' goal'}`;

export function goalRunway(goals, monthlySavings) {
  const monthly = Number(monthlySavings) > 0 ? Number(monthlySavings) : DEFAULT_MONTHLY_SAVINGS;
  const list = (goals ?? []).filter((g) => Number(g.goalTarget) > 0);
  if (list.length === 0) return { text: 'Add a goal to see how far away it is.', goalId: null };
  const open = list
    .map((g) => ({ g, needed: Number(g.goalTarget) - (Number(g.goalCurrent) || 0) }))
    .filter((x) => x.needed > 0)
    .map((x) => ({ ...x, days: (x.needed / monthly) * DAYS_PER_MONTH }))
    .sort((a, b) => a.days - b.days);
  if (open.length === 0) return { text: list.length === 1 ? `${yourGoal(list[0].goalName)} is fully funded.` : `All ${list.length} of your goals are fully funded.`, goalId: null };
  const { g, days } = open[0];
  const suffix = Number(monthlySavings) > 0 ? '' : ' (the default until you set yours)';
  const perMonth = money.format(monthly).replace(/\.00$/, ''); // "$600", "$612.50"
  return { text: `${yourGoal(g.goalName)} is ${formatDuration(days)} away at ${perMonth} a month${suffix}.`, goalId: g.id ?? null };
}
