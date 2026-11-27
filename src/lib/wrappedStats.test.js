import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeStats, computeStreak, normalizeDecision, periodRange, streakCopy } from './wrappedStats.js';

// Wednesday 25 November 2026, 20:00 local time.
const NOW = new Date(2026, 10, 25, 20, 0);
const at = (day, hour = 12, month = 10) => new Date(2026, month, day, hour, 0);
const rec = (o) => ({ decision: 'saved', amount: 10, store: 'shop.example.com', route: 'on-device', createdAt: at(25), ...o });

describe('periods', () => {
  it('this week starts on Monday; this month on the 1st (local time)', () => {
    assert.deepEqual(periodRange('week', NOW), { start: new Date(2026, 10, 23), end: new Date(2026, 10, 30) });
    assert.deepEqual(periodRange('month', NOW), { start: new Date(2026, 10, 1), end: new Date(2026, 11, 1) });
    assert.deepEqual(periodRange('week', new Date(2026, 10, 29, 23)).start, new Date(2026, 10, 23), 'Sunday is the end of the week');
  });
});

describe('stats for a week', () => {
  const records = [
    rec({ amount: 249.99, store: 'allbirds.com', intent: 'fomo', impulseLevel: 'high', createdAt: at(24, 23) }),
    rec({ amount: 0.01, store: 'allbirds.com', intent: 'boredom', impulseLevel: 'medium', route: 'cloud', createdAt: at(23, 1) }),
    rec({ decision: 'continued', confirmed: true, amount: 98, store: 'amazon.com', intent: 'planned', impulseLevel: 'low', createdAt: at(24, 10) }),
    rec({ decision: 'continued', confirmed: false, amount: 30, store: 'amazon.com', impulseLevel: 'high', createdAt: at(23, 23) }),
    rec({ decision: 'continued', amount: 50, store: 'amazon.com', intent: 'fomo', impulseLevel: 'high', createdAt: at(25, 22) }), // waiting
    rec({ decision: 'continued', amount: 70, store: 'allbirds.com', createdAt: at(24, 0) }), // no confirmation within 24 h
    rec({ decision: 'bought', amount: 5, store: 'old.example.com', route: 'fallback', createdAt: at(25, 9) }), // before R2
    rec({ amount: 999, createdAt: at(16) }), // last week
    rec({ amount: 1, createdAt: null }), // not stamped yet
  ];
  const stats = computeStats(records, { period: 'week', now: NOW });

  it('money saved and saves (summed in cents)', () => {
    assert.deepEqual(stats.saved, { count: 2, amount: 250 });
    assert.equal(stats.decisions, 7);
    assert.equal(stats.enough, true);
  });

  it('bought (confirmed, or old "bought") vs continued (waiting) vs didn’t buy; only confirmed: true is "order confirmed"', () => {
    assert.deepEqual(stats.outcomes, { bought: 2, confirmed: 1, legacyBought: 1, continued: 1, didntBuy: 2 });
  });

  it('top stores by number of decisions, then amount', () => {
    assert.deepEqual(stats.topStores, [
      { store: 'allbirds.com', count: 3, amount: 320 },
      { store: 'amazon.com', count: 3, amount: 178 },
      { store: 'old.example.com', count: 1, amount: 5 },
    ]);
  });

  it('intent counts and the top intent', () => {
    assert.deepEqual(stats.intents, { counts: { planned: 1, upgrade: 0, stress: 0, boredom: 1, fomo: 2 }, tagged: 4, top: 'fomo' });
  });

  it('riskiest hour band and day: "Ignore & Buy" and high impulse levels', () => {
    // night (21–24): 24th 23:00 high save (1) + 23rd 23:00 continued high (2) + 25th 22:00 continued high (2) = 5
    // days: Monday 2, Tuesday 3 (save high 1 + two Ignore & Buy 2), Wednesday 3: a tie goes to the earlier day
    assert.deepEqual(stats.risk, { band: 'night', day: 'Tuesday' });
  });

  it('average impulse level as a label only', () => {
    assert.deepEqual(stats.impulse, { counts: { low: 1, medium: 1, high: 3 }, rated: 5, average: 'medium' });
  });

  it('on-device vs cloud share, of AI-answered decisions', () => {
    assert.deepEqual(stats.routes, { onDevice: 5, cloud: 1, onDeviceShare: 83 });
  });

  it('this month includes last week too', () => {
    const month = computeStats(records, { period: 'month', now: NOW });
    assert.equal(month.decisions, 8);
    assert.deepEqual(month.saved, { count: 3, amount: 1249 });
  });

  it('an empty period: zeros and nulls, not enough for a summary', () => {
    const empty = computeStats([], { period: 'week', now: NOW });
    assert.equal(empty.decisions, 0);
    assert.equal(empty.enough, false);
    assert.deepEqual(empty.risk, { band: null, day: null });
    assert.equal(empty.impulse.average, null);
    assert.equal(empty.routes.onDeviceShare, null);
    assert.equal(empty.intents.top, null);
    assert.deepEqual(empty.streak, { current: 0, best: 0, started: false });
  });

  it('old records without intent or impulse level read as null; unknown values are dropped', () => {
    assert.deepEqual(normalizeDecision({ decision: 'continued', amount: 5, intent: 'revenge', impulseLevel: 99, createdAt: 'x' }), {
      decision: 'continued', confirmed: null, amount: 5, store: '', itemName: '', intent: null, impulseLevel: null, route: 'fallback', createdAt: null,
    });
  });
});

describe('calm-day streak: no confirmed purchase at a high impulse level', () => {
  it('counts days in a row up to today, from the first decision', () => {
    assert.deepEqual(computeStreak([rec({ createdAt: at(21) })].map(normalizeDecision), NOW), { current: 5, best: 5, started: true });
  });

  it('a confirmed high-impulse purchase breaks it that day; the next day starts again', () => {
    const records = [rec({ createdAt: at(10) }), rec({ decision: 'continued', confirmed: true, impulseLevel: 'high', createdAt: at(20) })];
    assert.deepEqual(computeStreak(records.map(normalizeDecision), NOW), { current: 5, best: 10, started: true });
  });

  it('a calm (low or medium) purchase never breaks it, nor does "didn’t buy", a save or a waiting decision', () => {
    const records = [
      rec({ createdAt: at(20) }),
      rec({ decision: 'continued', confirmed: true, impulseLevel: 'low', createdAt: at(22) }),
      rec({ decision: 'continued', confirmed: true, impulseLevel: 'medium', createdAt: at(23) }),
      rec({ decision: 'continued', confirmed: false, impulseLevel: 'high', createdAt: at(24) }),
      rec({ decision: 'saved', impulseLevel: 'high', createdAt: at(25, 9) }),
      rec({ decision: 'continued', impulseLevel: 'high', createdAt: at(25, 19) }),
      rec({ decision: 'bought', createdAt: at(21) }), // old record: no impulse level
    ];
    assert.equal(computeStreak(records.map(normalizeDecision), NOW).current, 6);
  });

  it('a high-impulse purchase confirmed today: a fresh start, with the best kept', () => {
    const records = [rec({ createdAt: at(1) }), rec({ decision: 'continued', confirmed: true, impulseLevel: 'high', createdAt: at(25, 9) })];
    const streak = computeStreak(records.map(normalizeDecision), NOW);
    assert.deepEqual(streak, { current: 0, best: 24, started: true });
    assert.deepEqual(streakCopy(streak), { title: 'A fresh start today', best: 'Best: 24 days' });
  });

  it('copy is positive and never shaming', () => {
    assert.equal(streakCopy({ current: 5, best: 9, started: true }).title, '5 calm days in a row');
    assert.equal(streakCopy({ current: 1, best: 1, started: true }).title, '1 calm day');
    assert.equal(streakCopy({ current: 1, best: 1, started: true }).best, 'Best: 1 day');
    assert.equal(streakCopy({ current: 0, best: 0, started: false }).title, 'Your calm streak starts with your first checkout');
    for (const s of [{ current: 0, best: 3, started: true }, { current: 0, best: 0, started: false }]) {
      assert.doesNotMatch(Object.values(streakCopy(s)).join(' '), /broke|lost|fail|ruin|shame/i);
    }
  });
});
