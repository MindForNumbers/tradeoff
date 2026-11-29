import { CONFIRM_WINDOW_MS, decisionStatus } from './decisionStatus.js';
import { computeFacts } from './opportunityMath.js';

/*
 * "Explore with sample data" (pure): a realistic, made-up history for new users and judges. The
 * stores and items are invented. It's written to users/{uid}/sampleDecisions, sampleGoals and
 * sampleSettings (src/lib/sample.js), shown only in the dashboard's Sample view, labelled "Sample"
 * everywhere, never added to real totals, and never read by the extension.
 */

export const SAMPLE_MONTHLY_SAVINGS = 600;

export const SAMPLE_GOALS = [
  { id: 'sample-lisbon', goalName: 'Lisbon trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 1350 },
  { id: 'sample-emergency', goalName: 'Emergency fund', goalType: 'savings', goalTarget: 5000, goalCurrent: 2100 },
  { id: 'sample-index', goalName: 'Index fund', goalType: 'investment', goalTarget: 10000, goalCurrent: 2600 },
];

export const SAMPLE_RULES = [
  { id: 'sample-night', type: 'night_pause', enabled: true, seconds: 30, startHour: 23, endHour: 4 },
  { id: 'sample-lumen', type: 'site_cooldown', enabled: true, seconds: 20, store: 'lumenaudio.example', weekdaysOnly: false },
];

// Invented stores (".example" addresses) and items, with price ranges.
const CATALOG = [
  { store: 'lumenaudio.example', items: ['Aurora wireless earbuds', 'Studio headphones', 'Bookshelf speakers'], min: 79, max: 349 },
  { store: 'northwind.example', items: ['Trail running shoes', 'Rain shell jacket', 'Merino base layer'], min: 45, max: 220 },
  { store: 'fernwayhome.example', items: ['Linen bedding set', 'Ceramic table lamp', 'Wool throw'], min: 39, max: 260 },
  { store: 'cobaltoutdoor.example', items: ['Ultralight tent', 'Insulated bottle', 'Camp stove'], min: 25, max: 420 },
  { store: 'pebbleandpine.example', items: ['Scented candle trio', 'Leather notebook', 'Desk organizer'], min: 18, max: 85 },
];
const INTENTS = ['planned', 'upgrade', 'stress', 'boredom', 'fomo', null, null];

/** A small seeded random generator (mulberry32), so the same seed gives the same history. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The sample history: { decisions, goals, rules, monthlySavings }. Decisions spread over the last
 * 6 weeks, more of them late in the evening and at night, about 40% "Wait 24 hours", the rest
 * "Buy anyway" (most confirmed as bought, some changed minds, the newest still waiting).
 */
export function makeSampleData(now = new Date(), { seed = 7, count = 46 } = {}) {
  const rand = rng(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const decisions = [];
  for (let i = 0; i < count; i += 1) {
    const daysAgo = Math.floor((i / count) * 42 + rand() * 1.5);
    const r = rand();
    const hour = r < 0.35 ? 21 + Math.floor(rand() * 3) : r < 0.5 ? Math.floor(rand() * 3) : 9 + Math.floor(rand() * 11);
    const createdAt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, Math.floor(rand() * 60));
    if (createdAt > now) createdAt.setTime(now.getTime() - (i + 1) * 3_600_000);
    const shop = pick(CATALOG);
    const amount = Math.round((shop.min + rand() * (shop.max - shop.min)) * 100 - 1) / 100;
    const goal = SAMPLE_GOALS[i % SAMPLE_GOALS.length];
    const facts = computeFacts({ cartTotal: amount, goal, monthlySavings: SAMPLE_MONTHLY_SAVINGS });
    const late = hour >= 21 || hour < 4;
    const impulseLevel = late ? (rand() < 0.6 ? 'high' : 'medium') : rand() < 0.25 ? 'medium' : 'low';
    const saved = rand() < (late ? 0.35 : 0.45);
    const base = {
      decision: saved ? 'saved' : 'continued',
      amount,
      goalId: goal.id,
      goalName: goal.goalName,
      store: shop.store,
      itemName: pick(shop.items),
      route: rand() < 0.7 ? 'on-device' : 'cloud',
      validated: true,
      daysDelayed: facts.daysDelayed,
      percentOfRemaining: facts.percentOfRemaining,
      createdAt,
      intent: late ? pick(['boredom', 'fomo', 'stress', null]) : pick(INTENTS),
      impulseLevel,
    };
    if (saved) base.revisitAfter = new Date(createdAt.getTime() + CONFIRM_WINDOW_MS);
    else if (now.getTime() - createdAt.getTime() >= CONFIRM_WINDOW_MS) base.confirmed = rand() < 0.65;
    // Newer than a day and not confirmed: still "Went ahead", waiting for an order.
    decisions.push({ id: `sample-${String(i + 1).padStart(2, '0')}`, ...base });
  }
  decisions.sort((a, b) => b.createdAt - a.createdAt);
  return { decisions, goals: SAMPLE_GOALS.map((g) => ({ ...g })), rules: SAMPLE_RULES.map((r) => ({ ...r })), monthlySavings: SAMPLE_MONTHLY_SAVINGS };
}

/**
 * All-time totals from a full list of decisions (the sample view, or the fallback while
 * Firestore's aggregation indexes build). Same meaning as the aggregation queries in intercepts.js.
 */
export function totalsFromRecords(records, now = Date.now()) {
  const t = { heldBack: { amount: 0, count: 0 }, changedMind: { amount: 0, count: 0 }, wentAhead: 0, bought: 0, waitingForOrder: 0, decisions: records.length };
  let held = 0;
  let changed = 0;
  for (const r of records) {
    const status = decisionStatus(r, now);
    const cents = Math.round((Number(r.amount) || 0) * 100);
    if (status === 'saved') {
      held += cents;
      t.heldBack.count += 1;
    } else {
      if (r.decision === 'continued') t.wentAhead += 1;
      if (status === 'bought') t.bought += 1;
      if (status === 'continued') t.waitingForOrder += 1;
      if (status === 'didnt-buy') {
        changed += cents;
        t.changedMind.count += 1;
      }
    }
  }
  t.heldBack.amount = held / 100;
  t.changedMind.amount = changed / 100;
  return t;
}
