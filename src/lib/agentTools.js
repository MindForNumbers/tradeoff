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
    description: "The user's checkout stats for this week or this month: saves and money saved, outcomes, top stores, what was behind purchases, riskiest time, average impulse level, calm-day streak.",
    parameters: { type: 'object', properties: { period: { type: 'string', enum: ['week', 'month'] } }, required: ['period'] },
  },
  {
    name: 'list_decisions',
    description: "The user's checkout decisions, newest first, filtered. decision: saved (snoozed), continued (Ignore & Buy, waiting), bought, didnt-buy.",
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
  { name: 'get_rules', description: "The user's TradeOff rules (extra pauses before Ignore & Buy) and weekly check-in reminder.", parameters: { type: 'object', properties: {} } },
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
      return ['week', 'month'].includes(args.period) ? ok({ period: args.period }) : bad('period must be week or month');
    }
    case 'list_decisions': {
      const extra = extraKey(args, ['store', 'intent', 'decision', 'hourBand', 'period', 'limit']);
      if (extra) return bad(`unknown argument ${extra}`);
      if (args.store !== undefined && (typeof args.store !== 'string' || !args.store.trim() || args.store.length > 120)) return bad('store must be a store name');
      if (args.intent !== undefined && !INTENTS.includes(args.intent)) return bad(`intent must be one of ${INTENTS.join(', ')}`);
      if (args.decision !== undefined && !STATUSES.includes(args.decision)) return bad(`decision must be one of ${STATUSES.join(', ')}`);
      if (args.hourBand !== undefined && !HOUR_BAND_IDS.includes(args.hourBand)) return bad(`hourBand must be one of ${HOUR_BAND_IDS.join(', ')}`);
      if (args.period !== undefined && !LIST_PERIODS.includes(args.period)) return bad('period must be week, month or all');
      if (args.limit !== undefined && !(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 20)) return bad('limit must be a whole number from 1 to 20');
      return ok({
        ...(args.store !== undefined ? { store: args.store.trim() } : {}),
        ...(args.intent !== undefined ? { intent: args.intent } : {}),
        ...(args.decision !== undefined ? { decision: args.decision } : {}),
        ...(args.hourBand !== undefined ? { hourBand: args.hourBand } : {}),
        period: args.period ?? 'month',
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
  if (r.decision === 'saved') return 'snoozed';
  const status = decisionStatus(r, now.getTime());
  if (status === 'bought') return r.decision === 'continued' && r.confirmed === true ? 'confirmed' : 'olderBought';
  return status === 'didnt-buy' ? 'changedMind' : 'waiting';
}

/** Checkout counts and money per outcome for a list of decisions (money as "$1,234.56"). */
function moneyFacts(list, now) {
  const by = { snoozed: [], confirmed: [], waiting: [], changedMind: [], olderBought: [] };
  for (const r of list) by[outcomeOf(r, now)].push(r);
  const continued = [...by.waiting, ...by.changedMind];
  return {
    checkoutsPaused: list.length,
    moneySpent: { amount: money.format(sumAmounts(by.confirmed)), confirmedPurchases: by.confirmed.length },
    continuedNotConfirmed: { amount: money.format(sumAmounts(continued)), checkouts: continued.length, ofWhichChangedMind: by.changedMind.length },
    moneySaved: { amount: money.format(sumAmounts(by.snoozed)), snoozedCheckouts: by.snoozed.length },
    ...(by.olderBought.length ? { olderRecordsMarkedBought: { amount: money.format(sumAmounts(by.olderBought)), checkouts: by.olderBought.length } } : {}),
  };
}

const OUTCOME_LABELS = {
  snoozed: 'snoozed (Save for 24 hours)',
  confirmed: 'confirmed purchase',
  waiting: 'continued to checkout, not confirmed yet',
  changedMind: "continued to checkout, then didn't buy",
  olderBought: 'marked bought (older record)',
};

/** A day's worth of goal saving at this monthly savings (30.44 days a month). */
const dailySavings = (monthly) => monthly / 30.44;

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
            moneySaved: f.moneySaved.amount,
            snoozedCheckouts: f.moneySaved.snoozedCheckouts,
            continuedNotConfirmed: f.continuedNotConfirmed.amount,
          };
        });
      return {
        period: `this ${s.period}`,
        ...moneyFacts(inPeriod, now),
        byStore,
        whatWasBehindCheckouts: Object.fromEntries(INTENTS.filter((k) => s.intents.counts[k] > 0).map((k) => [INTENT_LABELS[k], s.intents.counts[k]])),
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
      return {
        period: args.period === 'all' ? 'all time' : `this ${args.period}`,
        ...moneyFacts(matched, now),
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
      const spentCents = Math.round(Number(thisMonth.moneySpent.amount.replace(/[$,]/g, '')) * 100);
      return {
        monthlySavings: money.format(monthly),
        ...(Number(data.monthlySavings) > 0 ? {} : { monthlySavingsIsAnEstimate: true }),
        thisMonth: { moneySpent: thisMonth.moneySpent.amount, confirmedPurchases: thisMonth.moneySpent.confirmedPurchases, moneySaved: thisMonth.moneySaved.amount, snoozedCheckouts: thisMonth.moneySaved.snoozedCheckouts },
        goals: (data.goals ?? []).map((g) => {
          const target = Number(g.goalTarget) || 0;
          const saved = Number(g.goalCurrent) || 0;
          const needed = Math.max(0, Math.round((target - saved) * 100) / 100);
          return {
            name: g.goalName,
            type: g.goalType ?? 'savings',
            target: money.format(target),
            saved: money.format(saved),
            stillNeeded: money.format(needed),
            monthsToReachAtCurrentSavings: needed > 0 ? Math.ceil(needed / monthly) : 0,
            with100MoreAMonth: { extraPerMonth: money.format(100), monthlySavings: money.format(monthly + 100), monthsToReach: needed > 0 ? Math.ceil(needed / (monthly + 100)) : 0 },
            daysSoonerIfThisMonthsSpendingHadGoneToIt: spentCents > 0 ? Math.max(1, Math.ceil(spentCents / 100 / dailySavings(monthly))) : 0,
          };
        }),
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
