import { decisionStatus } from './decisionStatus.js';

/*
 * Wrapped stats (iteration I4a): what happened at checkout this week or this month, and the
 * calm-day streak. Pure: works on plain decision records (see normalizeDecision), so the
 * dashboard, the extension popup and the tests all use the same numbers.
 *
 * Only what a decision already stores is used: the decision and its outcome, the amount, the
 * store, the intent tag, the impulse level LABEL (low / medium / high, worked out on the device;
 * no raw signals are ever stored), the route and the time it was made.
 */

/** The overlay's optional "What's behind this one?" tags (a fixed list; also in firestore.rules). */
export const INTENTS = ['planned', 'upgrade', 'stress', 'boredom', 'fomo'];
export const INTENT_LABELS = { planned: 'Planned', upgrade: 'Upgrade', stress: 'Stress', boredom: 'Boredom', fomo: 'FOMO' };

export const IMPULSE_LEVELS = ['low', 'medium', 'high'];

/** Hour bands (local time). `label` has no digits, so it can go into AI prompts as a label. */
export const HOUR_BANDS = [
  { id: 'late-night', label: 'late night', hours: '12–5 am', from: 0, to: 5 },
  { id: 'morning', label: 'morning', hours: '5 am–12 pm', from: 5, to: 12 },
  { id: 'afternoon', label: 'afternoon', hours: '12–5 pm', from: 12, to: 17 },
  { id: 'evening', label: 'evening', hours: '5–9 pm', from: 17, to: 21 },
  { id: 'night', label: 'night', hours: '9 pm–12 am', from: 21, to: 24 },
];
export const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Below this many decisions in a period, the card shows the stats but no written summary. */
export const MIN_DECISIONS_FOR_SUMMARY = 3;

const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1e9;
const validDate = (d) => d instanceof Date && !Number.isNaN(d.getTime());

/**
 * A clean record from a Firestore document's data (createdAt already a Date or null):
 * { decision, confirmed, amount, store, itemName, intent, impulseLevel, route, createdAt }.
 * Old records without intent or impulseLevel get null.
 */
export function normalizeDecision(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    decision: r.decision === 'saved' || r.decision === 'continued' ? r.decision : 'bought',
    confirmed: typeof r.confirmed === 'boolean' ? r.confirmed : null,
    amount: isAmount(r.amount) ? r.amount : 0,
    store: typeof r.store === 'string' ? r.store.trim().slice(0, 120) : '',
    itemName: typeof r.itemName === 'string' ? r.itemName.trim().slice(0, 200) : '',
    intent: INTENTS.includes(r.intent) ? r.intent : null,
    impulseLevel: IMPULSE_LEVELS.includes(r.impulseLevel) ? r.impulseLevel : null,
    route: typeof r.route === 'string' ? r.route : 'fallback',
    createdAt: validDate(r.createdAt) ? r.createdAt : null,
  };
}

/** This week (from Monday 00:00, local time) or this month (from the 1st): { start, end }. */
export function periodRange(period, now = new Date()) {
  if (period === 'month') {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
  }
  const daysSinceMonday = (now.getDay() + 6) % 7;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysSinceMonday);
  return { start, end: new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7) };
}

/** A local calendar day as a whole number (DST-safe), for counting days in a row. */
const dayNumber = (d) => Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);

export const bandOf = (date) => HOUR_BANDS.find((b) => date.getHours() >= b.from && date.getHours() < b.to);

/**
 * Calm-day streak: consecutive days, up to today, with no confirmed purchase made at a high
 * impulse level. Calm or medium purchases, saves, "didn't buy" and decisions with no impulse
 * level never break it. Counting starts on the first day TradeOff recorded a decision.
 * Returns { current, best, started }.
 */
export function computeStreak(records, now = new Date()) {
  const dated = records.filter((r) => validDate(r.createdAt));
  if (dated.length === 0) return { current: 0, best: 0, started: false };
  const today = dayNumber(now);
  const first = Math.min(...dated.map((r) => dayNumber(r.createdAt)));
  const breaks = new Set(
    dated
      .filter((r) => r.impulseLevel === 'high' && decisionStatus(r, now.getTime()) === 'bought')
      .map((r) => dayNumber(r.createdAt))
  );
  let run = 0;
  let best = 0;
  for (let d = Math.max(first, today - 3650); d <= today; d += 1) {
    run = breaks.has(d) ? 0 : run + 1;
    best = Math.max(best, run);
  }
  return { current: run, best, started: first <= today };
}

/** Positive, never-shaming streak copy: { title, best }. */
export function streakCopy(streak) {
  if (!streak?.started) return { title: 'Your calm streak starts with your first checkout', best: '' };
  const days = (n) => `${n} ${n === 1 ? 'day' : 'days'}`;
  const title = streak.current === 0 ? 'A fresh start today' : streak.current === 1 ? '1 calm day' : `${streak.current} calm days in a row`;
  return { title, best: streak.best > 0 ? `Best: ${days(streak.best)}` : '' };
}

/** The key with the highest score (ties: the first in `order`), or null if every score is 0. */
function topOf(scores, order) {
  let top = null;
  for (const key of order) if ((scores[key] ?? 0) > 0 && (top === null || scores[key] > scores[top])) top = key;
  return top;
}

/**
 * The stats for this week or this month:
 *   { period, range, decisions, enough, saved: { count, amount }, outcomes: { bought, confirmed,
 *     legacyBought, continued, didntBuy }, topStores: [{ store, count, amount }], intents: { counts, tagged, top },
 *     risk: { band, day }, impulse: { counts, rated, average }, routes: { onDevice, cloud,
 *     onDeviceShare }, streak }
 * Bought counts confirmed orders and old 'bought' records (before R2); only confirmed: true
 * decisions are "order confirmed".
 * Riskiest hour band and day: where "Ignore & Buy" decisions and high impulse levels clustered
 * (each counts one point). Average impulse level: the mean of low = 1, medium = 2, high = 3,
 * as a label. On-device share: of the decisions an AI answered for (on-device or cloud).
 */
export function computeStats(records, { period = 'week', now = new Date() } = {}) {
  const range = periodRange(period, now);
  const all = records.map(normalizeDecision);
  const inPeriod = all.filter((r) => r.createdAt && r.createdAt >= range.start && r.createdAt < range.end);
  const cents = (n) => Math.round(n * 100);

  let savedCents = 0;
  let savedCount = 0;
  // bought = confirmed (order confirmation seen) + legacy (records from before R2 that say 'bought')
  const outcomes = { bought: 0, confirmed: 0, legacyBought: 0, continued: 0, didntBuy: 0 };
  const stores = new Map();
  const intentCounts = Object.fromEntries(INTENTS.map((k) => [k, 0]));
  const bandScores = {};
  const dayScores = {};
  const levelCounts = { low: 0, medium: 0, high: 0 };
  const routes = { onDevice: 0, cloud: 0 };

  for (const r of inPeriod) {
    if (r.decision === 'saved') {
      savedCents += cents(r.amount);
      savedCount += 1;
    } else {
      const status = decisionStatus(r, now.getTime());
      if (status === 'bought') {
        outcomes.bought += 1;
        if (r.decision === 'continued' && r.confirmed === true) outcomes.confirmed += 1;
        else outcomes.legacyBought += 1;
      }
      else if (status === 'didnt-buy') outcomes.didntBuy += 1;
      else outcomes.continued += 1;
    }
    if (r.store) {
      const s = stores.get(r.store) ?? { store: r.store, count: 0, cents: 0 };
      s.count += 1;
      s.cents += cents(r.amount);
      stores.set(r.store, s);
    }
    if (r.intent) intentCounts[r.intent] += 1;
    if (r.impulseLevel) levelCounts[r.impulseLevel] += 1;
    if (r.route === 'on-device') routes.onDevice += 1;
    if (r.route === 'cloud') routes.cloud += 1;
    const risk = (r.decision !== 'saved' ? 1 : 0) + (r.impulseLevel === 'high' ? 1 : 0);
    if (risk > 0) {
      const band = bandOf(r.createdAt).id;
      bandScores[band] = (bandScores[band] ?? 0) + risk;
      dayScores[r.createdAt.getDay()] = (dayScores[r.createdAt.getDay()] ?? 0) + risk;
    }
  }

  const rated = levelCounts.low + levelCounts.medium + levelCounts.high;
  const mean = rated ? (levelCounts.low + 2 * levelCounts.medium + 3 * levelCounts.high) / rated : null;
  const answered = routes.onDevice + routes.cloud;
  const topDay = topOf(dayScores, [1, 2, 3, 4, 5, 6, 0]);

  return {
    period: period === 'month' ? 'month' : 'week',
    range,
    decisions: inPeriod.length,
    enough: inPeriod.length >= MIN_DECISIONS_FOR_SUMMARY,
    saved: { count: savedCount, amount: savedCents / 100 },
    outcomes,
    topStores: [...stores.values()]
      .sort((a, b) => b.count - a.count || b.cents - a.cents || a.store.localeCompare(b.store))
      .slice(0, 3)
      .map((s) => ({ store: s.store, count: s.count, amount: s.cents / 100 })),
    intents: {
      counts: intentCounts,
      tagged: Object.values(intentCounts).reduce((a, b) => a + b, 0),
      top: topOf(intentCounts, INTENTS),
    },
    risk: {
      band: topOf(bandScores, HOUR_BANDS.map((b) => b.id)),
      day: topDay === null ? null : DAYS[topDay],
    },
    impulse: { counts: levelCounts, rated, average: mean === null ? null : IMPULSE_LEVELS[Math.round(mean) - 1] },
    routes: { ...routes, onDeviceShare: answered ? Math.round((routes.onDevice / answered) * 100) : null },
    streak: computeStreak(all, now),
  };
}
