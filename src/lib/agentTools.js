import { describeRule, parseRule, ruleName } from './coachRules.js';
import { decisionStatus } from './decisionStatus.js';
import { DEFAULT_MONTHLY_SAVINGS, money } from './opportunityMath.js';
import { DAYS, HOUR_BANDS, INTENTS, INTENT_LABELS, bandOf, computeStats, normalizeDecision, periodRange } from './wrappedStats.js';

/*
 * The TradeOff agent's tools (iteration I5). Every tool is run by this code in the browser, on
 * the dashboard's own data, after its arguments are validated here. Read-only tools return facts;
 * action tools only PROPOSE: they return a proposal that the dashboard shows as an action card,
 * and nothing is written unless the user presses Apply (through the existing validated paths and
 * Firestore rules). No tool here can write anything: there is no writer in this module.
 *
 * Privacy: runTool() returns the full result (store and item names), which only Gemini Nano on
 * this device sees. cloudView() is what the cloud model gets: totals, counts and labels, with no
 * store names, item names or exact times, unless the user turned on "Let the cloud coach see
 * store names" (item names and times never go).
 */

export const READ_TOOLS = ['get_stats', 'list_decisions', 'get_goals', 'get_rules'];
export const ACTION_TOOLS = ['propose_rule', 'propose_monthly_savings', 'propose_goal', 'propose_checkin'];
export const TOOL_NAMES = [...READ_TOOLS, ...ACTION_TOOLS];

export const STATUSES = ['saved', 'continued', 'bought', 'didnt-buy'];
export const LIST_PERIODS = ['week', 'month', 'all'];
export const GOAL_TYPES = ['savings', 'trip', 'investment'];
export const CHECKIN_DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const HOUR_BAND_IDS = HOUR_BANDS.map((b) => b.id);

/** Function declarations (JSON schema, lowercase types: what Firebase AI Logic sends to Gemini). */
export const TOOL_DECLARATIONS = [
  {
    name: 'get_stats',
    description: "The user's checkout stats for this week or this month: waits and money held back, outcomes, top stores, what was behind purchases, riskiest time, average impulse level, calm-day streak.",
    parameters: { type: 'object', properties: { period: { type: 'string', enum: ['week', 'month'] } }, required: ['period'] },
  },
  {
    name: 'list_decisions',
    description: "The user's checkout decisions, newest first, filtered. decision: saved (Wait 24 hours: waiting), continued (Buy anyway: went ahead), bought, didnt-buy (went ahead, then changed their mind).",
    parameters: {
      type: 'object',
      properties: {
        store: { type: 'string', description: 'Only this store (as named in the stats).' },
        intent: { type: 'string', enum: INTENTS },
        decision: { type: 'string', enum: STATUSES },
        hourBand: { type: 'string', enum: HOUR_BAND_IDS },
        period: { type: 'string', enum: LIST_PERIODS },
        limit: { type: 'integer', description: '1 to 20' },
      },
    },
  },
  { name: 'get_goals', description: "The user's savings goals and how much they save a month.", parameters: { type: 'object', properties: {} } },
  { name: 'get_rules', description: "The user's TradeOff rules (extra pauses before Buy anyway) and weekly check-in reminder.", parameters: { type: 'object', properties: {} } },
  {
    name: 'propose_rule',
    description:
      'Suggest a rule; the user sees a card and decides. type night_pause {seconds 10-60, startHour, endHour 0-23}; ad_pause {seconds}; site_cooldown {seconds, store (one of their stores), weekdaysOnly}; daily_cap {seconds, amount}.',
    parameters: {
      type: 'object',
      properties: { type: { type: 'string', enum: ['night_pause', 'ad_pause', 'site_cooldown', 'daily_cap'] }, params: { type: 'object' } },
      required: ['type', 'params'],
    },
  },
  {
    name: 'propose_monthly_savings',
    description: 'Suggest a new monthly savings amount in dollars; the user sees a card and decides.',
    parameters: { type: 'object', properties: { amount: { type: 'number' } }, required: ['amount'] },
  },
  {
    name: 'propose_goal',
    description: 'Suggest a new savings goal; the user sees a card and decides.',
    parameters: {
      type: 'object',
      properties: { name: { type: 'string' }, type: { type: 'string', enum: GOAL_TYPES }, target: { type: 'number' } },
      required: ['name', 'type', 'target'],
    },
  },
  {
    name: 'propose_checkin',
    description: 'Suggest a weekly check-in reminder (a Chrome notification); the user sees a card and decides. time is HH:MM, 24-hour.',
    parameters: {
      type: 'object',
      properties: { day: { type: 'string', enum: CHECKIN_DAYS }, time: { type: 'string' } },
      required: ['day', 'time'],
    },
  },
];

/* ---------- argument validation ---------- */

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const ok = (args) => ({ ok: true, args });
const bad = (reason) => ({ ok: false, reason });
const extraKey = (args, allowed) => Object.keys(args).find((k) => !allowed.includes(k));
const cleanText = (v, max) =>
  String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[{}<>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * A period as the model (or the user) may word it: "this month", "monthly", "current month",
 * "past month", "last 30 days" are the month; "this week", "weekly", "last 7 days" the week;
 * "all time" all (list_decisions only). Missing: the month. Returns the value or null.
 */
export function normalizePeriod(v, { allowAll = false } = {}) {
  if (v === undefined || v === null || v === '') return 'month';
  const t = String(v).toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(this |current |past |last )?(month|monthly)$|^(last |past )?30 days$|^m$/.test(t)) return 'month';
  if (/^(this |current |past |last )?(week|weekly)$|^(last |past )?7 days$|^w$/.test(t)) return 'week';
  if (allowAll && /^(all|all time|ever|everything|any time)$/.test(t)) return 'all';
  return null;
}

/** The allowed values for each tool argument with a fixed list (told to the model after a refusal). */
export function allowedValues(name) {
  const props = TOOL_DECLARATIONS.find((t) => t.name === name)?.parameters?.properties ?? {};
  return Object.fromEntries(Object.entries(props).filter(([, p]) => Array.isArray(p.enum)).map(([k, p]) => [k, p.enum]));
}

/**
 * Validates a tool call from the model. Returns { ok: true, args } (a clean copy) or
 * { ok: false, reason } (the model is told why, and may try again). Never throws.
 */
export function validateToolCall(name, rawArgs) {
  if (!TOOL_NAMES.includes(name)) return bad(`unknown tool ${String(name).slice(0, 40)}`);
  const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
  if (!isObj(args)) return bad('arguments must be an object');
  switch (name) {
    case 'get_stats': {
      const extra = extraKey(args, ['period']);
      if (extra) return bad(`unknown argument ${extra}`);
      const period = normalizePeriod(args.period);
      return period ? ok({ period }) : bad('period must be "week" or "month"');
    }
    case 'list_decisions': {
      const extra = extraKey(args, ['store', 'intent', 'decision', 'hourBand', 'period', 'limit']);
      if (extra) return bad(`unknown argument ${extra}`);
      if (args.store !== undefined && (typeof args.store !== 'string' || !args.store.trim() || args.store.length > 120)) return bad('store must be a store name');
      if (args.intent !== undefined && !INTENTS.includes(args.intent)) return bad(`intent must be one of ${INTENTS.join(', ')}`);
      if (args.decision !== undefined && !STATUSES.includes(args.decision)) return bad(`decision must be one of ${STATUSES.join(', ')}`);
      if (args.hourBand !== undefined && !HOUR_BAND_IDS.includes(args.hourBand)) return bad(`hourBand must be one of ${HOUR_BAND_IDS.join(', ')}`);
      const period = normalizePeriod(args.period, { allowAll: true });
      if (!period) return bad('period must be "week", "month" or "all"');
      if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 20)) return bad('limit must be a whole number from 1 to 20');
      return ok({
        ...(args.store !== undefined ? { store: args.store.trim() } : {}),
        ...(args.intent !== undefined ? { intent: args.intent } : {}),
        ...(args.decision !== undefined ? { decision: args.decision } : {}),
        ...(args.hourBand !== undefined ? { hourBand: args.hourBand } : {}),
        period,
        limit: args.limit ?? 10,
      });
    }
    case 'get_goals':
    case 'get_rules': {
      const extra = extraKey(args, []);
      return extra ? bad(`unknown argument ${extra}`) : ok({});
    }
    case 'propose_rule': {
      const extra = extraKey(args, ['type', 'params']);
      if (extra) return bad(`unknown argument ${extra}`);
      if (!isObj(args.params)) return bad('params must be an object');
      const rule = parseRule({ id: 'proposal', type: args.type, enabled: true, ...args.params });
      if (!rule) return bad('not a valid rule: check the type and its parameters (seconds 10 to 60)');
      const { id: _id, enabled: _on, ...clean } = rule; // eslint-disable-line no-unused-vars
      return ok(clean);
    }
    case 'propose_monthly_savings': {
      const extra = extraKey(args, ['amount']);
      if (extra) return bad(`unknown argument ${extra}`);
      const a = args.amount;
      return typeof a === 'number' && Number.isFinite(a) && a >= 1 && a <= 1_000_000 ? ok({ amount: Math.round(a * 100) / 100 }) : bad('amount must be from 1 to 1000000 dollars');
    }
    case 'propose_goal': {
      const extra = extraKey(args, ['name', 'type', 'target']);
      if (extra) return bad(`unknown argument ${extra}`);
      const goalName = cleanText(args.name, 80);
      if (!goalName) return bad('name must be a short label');
      if (!GOAL_TYPES.includes(args.type)) return bad(`type must be one of ${GOAL_TYPES.join(', ')}`);
      const t = args.target;
      if (!(typeof t === 'number' && Number.isFinite(t) && t > 0 && t <= 1e9)) return bad('target must be more than 0 dollars');
      return ok({ name: goalName, type: args.type, target: Math.round(t * 100) / 100 });
    }
    case 'propose_checkin': {
      const extra = extraKey(args, ['day', 'time']);
      if (extra) return bad(`unknown argument ${extra}`);
      if (!CHECKIN_DAYS.includes(args.day)) return bad(`day must be one of ${CHECKIN_DAYS.join(', ')}`);
      if (typeof args.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(args.time)) return bad('time must be HH:MM, 24-hour');
      return ok({ day: args.day, time: args.time });
    }
    default:
      return bad('unknown tool');
  }
}

/* ---------- running the tools (full results: these stay on this device) ---------- */

const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric' });
const cents = (n) => Math.round(n * 100);
const sumAmounts = (list) => list.reduce((a, r) => a + cents(r.amount), 0) / 100;

/** The four kinds of money in the facts, by what became of a checkout. */
function outcomeOf(r, now) {
  if (r.decision === 'saved') return 'waited';
  const status = decisionStatus(r, now.getTime());
  if (status === 'bought') return r.decision === 'continued' && r.confirmed === true ? 'confirmed' : 'olderBought';
  return status === 'didnt-buy' ? 'changedMind' : 'waiting';
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

/** The money facts as sentences written in code (the model uses them as written). */
export function moneySentences(f, when) {
  const lines = [`TradeOff paused ${plural(f.checkoutsPaused, 'checkout')} ${when}.`];
  if (f.moneySpent.confirmedPurchases > 0) lines.push(`You spent ${f.moneySpent.amount} on ${plural(f.moneySpent.confirmedPurchases, 'confirmed purchase')}.`);
  else lines.push(`No purchases were confirmed ${when}.`);
  if (f.wentAheadNoOrder.checkouts > 0) {
    lines.push(`${plural(f.wentAheadNoOrder.checkouts, 'checkout')} worth ${f.wentAheadNoOrder.amount} went ahead without a confirmed order.`);
  }
  if (f.moneyHeldBack.waitedCheckouts > 0) lines.push(`You held back ${f.moneyHeldBack.amount} by waiting on ${plural(f.moneyHeldBack.waitedCheckouts, 'checkout')}.`);
  return lines;
}

export const BAND_PHRASES = { 'late-night': 'late at night', night: 'at night', evening: 'in the evening', morning: 'in the morning', afternoon: 'in the afternoon' };
const capitalize = (t) => t[0].toUpperCase() + t.slice(1);

/** Tags per time of day, only where checkouts were tagged: { morning: { FOMO: 6 } }. */
function tagsByBand(list) {
  const out = {};
  for (const r of list) {
    if (!r.intent) continue;
    const band = bandOf(r.createdAt).label;
    out[band] = { ...(out[band] ?? {}), [INTENT_LABELS[r.intent]]: (out[band]?.[INTENT_LABELS[r.intent]] ?? 0) + 1 };
  }
  return out;
}

/**
 * Time-of-day facts as sentences written in code, busiest first: how many checkouts were in each
 * time of day, and (only where there are tags) what was behind them.
 *   "17 checkouts this month were at night (9 pm–12 am)."  "At night (9 pm–12 am), you tagged Boredom 18 times."
 */
export function timeSentences(list, when) {
  const lines = [];
  const bands = HOUR_BANDS.map((b) => ({ b, items: list.filter((r) => bandOf(r.createdAt).id === b.id) }))
    .filter((x) => x.items.length > 0)
    .sort((x, y) => y.items.length - x.items.length);
  for (const { b, items } of bands) {
    lines.push(`${plural(items.length, 'checkout')} ${when} ${items.length === 1 ? 'was' : 'were'} ${BAND_PHRASES[b.id]} (${b.hours}).`);
    const tags = {};
    for (const r of items) if (r.intent) tags[INTENT_LABELS[r.intent]] = (tags[INTENT_LABELS[r.intent]] ?? 0) + 1;
    const parts = Object.entries(tags).sort((x, y) => y[1] - x[1]).map(([t, n]) => `${t} ${n} ${n === 1 ? 'time' : 'times'}`);
    if (parts.length) lines.push(`${capitalize(BAND_PHRASES[b.id])} (${b.hours}), you tagged ${parts.join(' and ')}.`);
  }
  return lines;
}

/** Checkout counts and money per outcome for a list of decisions (money as "$1,234.56"). */
function moneyFacts(list, now) {
  const by = { waited: [], confirmed: [], waiting: [], changedMind: [], olderBought: [] };
  for (const r of list) by[outcomeOf(r, now)].push(r);
  const continued = [...by.waiting, ...by.changedMind];
  return {
    checkoutsPaused: list.length,
    moneySpent: { amount: money.format(sumAmounts(by.confirmed)), confirmedPurchases: by.confirmed.length },
    wentAheadNoOrder: { amount: money.format(sumAmounts(continued)), checkouts: continued.length, ofWhichChangedMind: by.changedMind.length },
    moneyHeldBack: { amount: money.format(sumAmounts(by.waited)), waitedCheckouts: by.waited.length },
    ...(by.olderBought.length ? { olderRecordsMarkedBought: { amount: money.format(sumAmounts(by.olderBought)), checkouts: by.olderBought.length } } : {}),
  };
}

const OUTCOME_LABELS = {
  waited: 'waiting (Wait 24 hours): money held back',
  confirmed: 'bought (confirmed purchase)',
  waiting: 'went ahead (Buy anyway), no order confirmed yet',
  changedMind: 'went ahead, then changed their mind (no order)',
  olderBought: 'marked bought (older record)',
};

/* ---------- goal maths, written as fact sentences in code ---------- */

const DAYS_PER_MONTH = 30.44;
const EXTRA_STEPS = [25, 50, 75, 100, 150, 200, 250, 300, 400, 500];
export const MIN_DAYS_SAVED_BY_EXTRA = 14; // an extra amount is only suggested if it saves 2 weeks or more

/** Days to save `needed` at `monthly` a month. */
const daysToSave = (needed, monthly) => (needed > 0 ? (needed / monthly) * DAYS_PER_MONTH : 0);

/** "about 6 weeks" under 3 months, else "about 6.3 months" (one decimal). */
export function formatDuration(days) {
  if (days < 7) return `${Math.max(1, Math.round(days))} ${Math.round(days) === 1 ? 'day' : 'days'}`;
  const months = days / DAYS_PER_MONTH;
  if (months < 3) {
    const weeks = Math.max(1, Math.round(days / 7));
    return `about ${weeks} ${weeks === 1 ? 'week' : 'weeks'}`;
  }
  return `about ${(Math.round(months * 10) / 10).toFixed(1)} months`;
}

/**
 * The smallest extra monthly amount (from $25 up, at most doubling the savings and never more than
 * $500) that reaches the goal at least 2 weeks sooner, or null when none does.
 */
export function suggestExtra(needed, monthly) {
  if (!(needed > 0) || !(monthly > 0)) return null;
  const base = daysToSave(needed, monthly);
  const cap = Math.min(500, monthly);
  for (const extra of EXTRA_STEPS.filter((e) => e <= cap)) {
    const saved = base - daysToSave(needed, monthly + extra);
    if (saved >= MIN_DAYS_SAVED_BY_EXTRA) return { extra, monthly: monthly + extra, daysSaved: saved, days: base - saved };
  }
  return null;
}

/**
 * One goal's facts as finished sentences (the model may only pick, order and connect them):
 *   still needed; time at the current monthly savings; the extra amount that saves 2+ weeks;
 *   if this month's confirmed purchases had gone to it; the money held back this month.
 */
export function goalFacts(g, { monthly, spent = 0, heldBack = null }) {
  const name = String(g.goalName);
  const target = Number(g.goalTarget) || 0;
  const saved = Number(g.goalCurrent) || 0;
  const needed = Math.max(0, Math.round((target - saved) * 100) / 100);
  const facts = [];
  const extra = suggestExtra(needed, monthly);
  if (needed === 0) {
    facts.push(`${name} is fully funded: ${money.format(saved)} of ${money.format(target)}.`);
  } else {
    facts.push(`${name} has ${money.format(saved)} of ${money.format(target)}, so it still needs ${money.format(needed)}.`);
    facts.push(`At ${money.format(monthly)} a month, that's ${formatDuration(daysToSave(needed, monthly))}.`);
    if (extra) {
      facts.push(`Saving ${money.format(extra.extra)} more a month (${money.format(extra.monthly)}) would get you there in ${formatDuration(extra.days)}, ${formatDuration(extra.daysSaved)} sooner.`);
    }
    if (spent > 0) {
      const sooner = Math.min(daysToSave(needed, monthly), (spent / monthly) * DAYS_PER_MONTH);
      facts.push(`If this month's ${money.format(spent)} in purchases had gone to ${name}, you'd reach it ${formatDuration(sooner)} sooner.`);
    }
  }
  if (heldBack && heldBack.waitedCheckouts > 0) {
    facts.push(`This month you held back ${heldBack.amount} by waiting on ${heldBack.waitedCheckouts} ${heldBack.waitedCheckouts === 1 ? 'checkout' : 'checkouts'} instead of buying right away.`);
  }
  return {
    name,
    stillNeeded: money.format(needed),
    facts,
    suggestedMonthlySavings: extra ? extra.monthly : null,
  };
}

/**
 * Runs a validated tool on the dashboard's data:
 *   data: { records (decision history), goals, rules, monthlySavings, checkin, now (Date) }
 *   options.compact  shorter results for Gemini Nano (fewer stores and rows)
 * The words are chosen so no model mixes up checkouts and spending: a "checkout" is any checkout
 * TradeOff paused; only confirmed orders are "purchases" and "spent". Money comes pre-formatted
 * ("$10,999.56"). Read tools return facts; action tools return { proposal } (nothing is written).
 */
export function runTool(name, args, data, { compact = false } = {}) {
  const now = data.now ?? new Date();
  const records = (data.records ?? []).map(normalizeDecision);
  switch (name) {
    case 'get_stats': {
      const s = computeStats(records, { period: args.period, now });
      const { start, end } = periodRange(args.period, now);
      const inPeriod = records.filter((r) => r.createdAt && r.createdAt >= start && r.createdAt < end);
      const stores = new Map();
      for (const r of inPeriod) if (r.store) stores.set(r.store, [...(stores.get(r.store) ?? []), r]);
      const byStore = [...stores.entries()]
        .sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]))
        .slice(0, compact ? 3 : 5)
        .map(([store, list]) => {
          const f = moneyFacts(list, now);
          return {
            store,
            checkoutsPaused: f.checkoutsPaused,
            moneySpent: f.moneySpent.amount,
            confirmedPurchases: f.moneySpent.confirmedPurchases,
            moneyHeldBack: f.moneyHeldBack.amount,
            waitedCheckouts: f.moneyHeldBack.waitedCheckouts,
            wentAheadNoOrder: f.wentAheadNoOrder.amount,
          };
        });
      const totals = moneyFacts(inPeriod, now);
      return {
        period: `this ${s.period}`,
        facts: moneySentences(totals, `this ${s.period}`),
        ...totals,
        byStore,
        whatWasBehindCheckouts: Object.fromEntries(INTENTS.filter((k) => s.intents.counts[k] > 0).map((k) => [INTENT_LABELS[k], s.intents.counts[k]])),
        checkoutsByTimeOfDay: Object.fromEntries(
          HOUR_BANDS.map((b) => [b.label, inPeriod.filter((r) => bandOf(r.createdAt).id === b.id).length]).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1])
        ),
        tagsByTimeOfDay: tagsByBand(inPeriod),
        timeFacts: timeSentences(inPeriod, `this ${s.period}`),
        riskiestTimeOfDay: HOUR_BANDS.find((b) => b.id === s.risk.band)?.label ?? 'none',
        riskiestDay: s.risk.day ?? 'none',
        averageImpulseLevel: s.impulse.average ?? 'none',
        calmDaysInARow: s.streak.current,
        bestCalmStreak: s.streak.best,
        ...(compact ? {} : { realityChecksOnThisDevice: s.routes.onDeviceShare === null ? 'none' : `${s.routes.onDeviceShare}%` }),
      };
    }
    case 'list_decisions': {
      const since = args.period === 'all' ? null : periodRange(args.period, now).start;
      const matched = records
        .filter((r) => r.createdAt && (!since || r.createdAt >= since))
        .filter((r) => !args.store || r.store.toLowerCase() === args.store.toLowerCase())
        .filter((r) => !args.intent || r.intent === args.intent)
        .filter((r) => !args.decision || decisionStatus(r, now.getTime()) === args.decision)
        .filter((r) => !args.hourBand || bandOf(r.createdAt).id === args.hourBand)
        .sort((a, b) => b.createdAt - a.createdAt);
      const limit = compact ? Math.min(args.limit, 5) : args.limit;
      const totals = moneyFacts(matched, now);
      const when = args.period === 'all' ? 'in all' : `this ${args.period}`;
      return {
        period: args.period === 'all' ? 'all time' : `this ${args.period}`,
        facts: moneySentences(totals, `${when} for these filters`),
        ...totals,
        checkouts: matched.slice(0, limit).map((r) => ({
          date: shortDate.format(r.createdAt),
          day: DAYS[r.createdAt.getDay()],
          timeOfDay: bandOf(r.createdAt).label,
          store: r.store,
          item: r.itemName,
          amount: money.format(r.amount),
          outcome: OUTCOME_LABELS[outcomeOf(r, now)],
          ...(r.intent ? { behindIt: INTENT_LABELS[r.intent] } : {}),
          ...(compact ? {} : { impulseLevel: r.impulseLevel ?? 'unknown' }),
        })),
      };
    }
    case 'get_goals': {
      const monthly = Number(data.monthlySavings) > 0 ? Number(data.monthlySavings) : DEFAULT_MONTHLY_SAVINGS;
      const { start } = periodRange('month', now);
      const thisMonth = moneyFacts(records.filter((r) => r.createdAt && r.createdAt >= start), now);
      const spent = Number(thisMonth.moneySpent.amount.replace(/[$,]/g, ''));
      return {
        monthlySavings: money.format(monthly),
        ...(Number(data.monthlySavings) > 0 ? {} : { monthlySavingsIsAnEstimate: true }),
        howToUse: 'Use the goal facts as written: keep each fact’s meaning and numbers. You may choose, order and connect them.',
        goals: (data.goals ?? []).map((g) => goalFacts(g, { monthly, spent, heldBack: thisMonth.moneyHeldBack })),
      };
    }
    case 'get_rules':
      return {
        rules: (data.rules ?? []).map((r) => ({ name: ruleName(r), does: describeRule(r), on: r.enabled, type: r.type, ...(r.type === 'site_cooldown' ? { store: r.store, seconds: r.seconds, weekdaysOnly: r.weekdaysOnly } : {}) })),
        weeklyCheckin: data.checkin ? { day: data.checkin.day, time: data.checkin.time, on: data.checkin.enabled } : 'none',
      };
    case 'propose_rule': {
      if (args.type === 'site_cooldown') {
        const known = new Set(records.map((r) => r.store).filter(Boolean));
        if (!known.has(args.store)) return { error: 'site_cooldown needs one of the user’s stores (see get_stats topStores)' };
      }
      return { proposal: { kind: 'rule', rule: args }, note: 'Shown to the user as a card. Nothing changes unless they press Apply.' };
    }
    case 'propose_monthly_savings':
      return { proposal: { kind: 'monthly_savings', amount: args.amount }, note: 'Shown to the user as a card. Nothing changes unless they press Apply.' };
    case 'propose_goal':
      return { proposal: { kind: 'goal', ...args }, note: 'Shown to the user as a card. Nothing changes unless they press Apply.' };
    case 'propose_checkin':
      return { proposal: { kind: 'checkin', ...args }, note: 'Shown to the user as a card. Nothing changes unless they press Apply.' };
    default:
      return { error: 'unknown tool' };
  }
}

/* ---------- what the cloud model may see ---------- */

/**
 * The cloud model's view of a tool result: totals, counts and labels. Store names only when
 * `showStores` (the user's setting); item names, dates and days never.
 */
export function cloudView(name, result, { showStores = false } = {}) {
  if (!result || result.error) return result;
  switch (name) {
    case 'get_stats': {
      const { riskiestDay: _day, byStore, ...rest } = result; // eslint-disable-line no-unused-vars
      const withoutName = ({ store: _s, ...t }, i) => ({ rank: i + 1, ...t }); // eslint-disable-line no-unused-vars
      return { ...rest, byStore: showStores ? byStore : byStore.map(withoutName) };
    }
    case 'list_decisions': {
      const { checkouts, ...totals } = result;
      const tally = (key) => checkouts.reduce((acc, d) => (d[key] ? { ...acc, [d[key]]: (acc[d[key]] ?? 0) + 1 } : acc), {});
      return {
        ...totals,
        shownCheckouts: checkouts.length,
        byOutcome: tally('outcome'),
        byWhatWasBehindIt: tally('behindIt'),
        byTimeOfDay: tally('timeOfDay'),
        ...(showStores ? { byStore: tally('store') } : {}),
      };
    }
    case 'get_rules':
      return {
        rules: result.rules.map((r) => {
          if (r.type !== 'site_cooldown' || showStores) return { name: r.name, does: r.does, on: r.on };
          const hidden = { type: 'site_cooldown', seconds: r.seconds, weekdaysOnly: r.weekdaysOnly, store: 'one of your stores' };
          return { name: 'Your store pause', does: describeRule(hidden), on: r.on };
        }),
        weeklyCheckin: result.weeklyCheckin,
      };
    case 'propose_rule': {
      const rule = result.proposal.rule;
      if (rule.type !== 'site_cooldown' || showStores) return result;
      const { store: _s, ...withoutStore } = rule; // eslint-disable-line no-unused-vars
      return { ...result, proposal: { ...result.proposal, rule: { ...withoutStore, store: 'one of their stores' } } };
    }
    default:
      return result; // goals (the user's own labels and amounts), other proposals
  }
}

/** A one-line description of a proposal, for the action card. */
export function describeProposal(p) {
  switch (p.kind) {
    case 'rule':
      return { title: ruleName(p.rule), detail: describeRule(p.rule) };
    case 'monthly_savings':
      return { title: 'Monthly savings', detail: `Set your monthly savings to ${money.format(p.amount)}` };
    case 'goal':
      return { title: `New goal: ${p.name}`, detail: `A ${p.type} goal of ${money.format(p.target)}` };
    case 'checkin':
      return { title: 'Weekly check-in', detail: `A reminder every ${p.day[0].toUpperCase()}${p.day.slice(1)} at ${p.time}` };
    default:
      return { title: 'Suggestion', detail: '' };
  }
}

/* ---------- budget facts (compose mode's budget route) ---------- */

export const BUDGET_WEEKS = 8;
const DAY_MS = 86_400_000;
const roundTo = (n, step) => Math.max(step, Math.round(n / step) * step);

/**
 * Budget facts from the last 8 weeks (or since the first decision, if sooner), written in code:
 * average weekly and monthly confirmed spending, the share of "Buy anyway" checkouts that didn't
 * end in a confirmed order, and a suggested weekly cap 20% below the average (rounded to $5, or to
 * $10 above $100), with its daily amount. With under 4 weeks of checkouts it says so and gives no
 * monthly figure (monthlyAverage is null). Returns { facts: [sentences], weeklyAverage, weeklyCap,
 * dailyCap } (amounts as numbers; null when there's nothing to cap).
 */
export function budgetFacts(data) {
  const now = data.now ?? new Date();
  const records = (data.records ?? []).map(normalizeDecision).filter((r) => r.createdAt && r.createdAt <= now);
  const since = now.getTime() - BUDGET_WEEKS * 7 * DAY_MS;
  const inWindow = records.filter((r) => r.createdAt.getTime() >= since);
  const first = inWindow.reduce((min, r) => Math.min(min, r.createdAt.getTime()), now.getTime());
  const weeks = Math.min(BUDGET_WEEKS, Math.max(1, Math.ceil((now.getTime() - first) / (7 * DAY_MS))));
  const confirmed = inWindow.filter((r) => outcomeOf(r, now) === 'confirmed');
  const spent = sumAmounts(confirmed);
  const weeklyAverage = Math.round((spent / weeks) * 100) / 100;
  const monthlyAverage = Math.round(((weeklyAverage * 52) / 12) * 100) / 100;
  const continued = inWindow.filter((r) => r.decision === 'continued');
  const notConfirmed = continued.filter((r) => outcomeOf(r, now) !== 'confirmed').length;
  const span = weeks === 1 ? 'Over the last week' : `Over the last ${weeks} weeks`;
  const short = weeks < 4; // too little data to say anything about a month
  const facts = [];
  if (weeklyAverage > 0 && short) {
    facts.push(`Based on only ${plural(weeks, 'week')} of checkouts, you spent about ${money.format(weeklyAverage)} a week on confirmed purchases.`);
  } else if (weeklyAverage > 0) {
    facts.push(`${span}, you spent about ${money.format(weeklyAverage)} a week on confirmed purchases (about ${money.format(monthlyAverage)} a month).`);
  } else {
    facts.push(`${span}, you had no confirmed purchases, so there's nothing to cap yet.`);
  }
  if (continued.length > 0) {
    facts.push(`Of your ${plural(continued.length, '“Buy anyway” checkout')}, ${notConfirmed} (${Math.round((notConfirmed / continued.length) * 100)}%) didn't end in a confirmed order.`);
  }
  let weeklyCap = null;
  let dailyCap = null;
  if (weeklyAverage > 0) {
    weeklyCap = roundTo(weeklyAverage * 0.8, weeklyAverage * 0.8 > 100 ? 10 : 5);
    dailyCap = roundTo(weeklyCap / 7, 5);
    facts.push(`A weekly cap of ${money.format(weeklyCap)}, about 20% below your average, would be a gentle place to start.`);
    facts.push(`That's about ${money.format(dailyCap)} a day.`);
  }
  return { facts, weeklyAverage, monthlyAverage: short ? null : monthlyAverage, weeklyCap, dailyCap, weeks };
}
