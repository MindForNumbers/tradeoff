import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeStats } from './wrappedStats.js';
import { buildWrappedPrompt, cleanSummary, cloudVariables, fallbackSummary, validateSummary } from './wrappedSummary.js';

const NOW = new Date(2026, 10, 25, 20, 0);
const at = (day, hour = 12) => new Date(2026, 10, day, hour, 0);
const records = [
  { decision: 'saved', amount: 249.99, store: 'allbirds.com', itemName: 'Tree Runner', intent: 'fomo', impulseLevel: 'high', route: 'on-device', createdAt: at(24, 23) },
  { decision: 'saved', amount: 40, store: 'allbirds.com', itemName: 'Socks', intent: 'fomo', impulseLevel: 'medium', route: 'cloud', createdAt: at(23, 22) },
  { decision: 'continued', confirmed: true, amount: 98, store: 'amazon.com', itemName: 'Earbuds', intent: 'planned', impulseLevel: 'low', route: 'on-device', createdAt: at(24, 10) },
  { decision: 'continued', confirmed: false, amount: 30, store: 'amazon.com', itemName: 'Cable', impulseLevel: 'high', route: 'on-device', createdAt: at(23, 23) },
];
const stats = computeStats(records, { period: 'week', now: NOW });

describe('what the cloud template gets: totals, counts and labels only', () => {
  it('exactly these values', () => {
    assert.deepEqual(cloudVariables(stats), {
      period: 'week',
      savedAmount: '$289.99',
      savesCount: '2',
      decisionsCount: '4',
      boughtCount: '1',
      continuedCount: '0',
      didntBuyCount: '1',
      topIntent: 'FOMO',
      riskiestHourBand: 'night',
      averageImpulse: 'medium',
      onDeviceShare: '75%',
      currentStreak: '3',
      bestStreak: '3',
    });
  });

  it('no item names, store names, dates or days', () => {
    const sent = JSON.stringify(cloudVariables(stats));
    for (const secret of ['Tree Runner', 'Socks', 'Earbuds', 'allbirds', 'amazon', 'Monday', 'Tuesday', '2026', '23:00']) {
      assert.ok(!sent.includes(secret), secret);
    }
  });

  it('the on-device prompt has the full stats (they stay on the device), but never item names', () => {
    const prompt = buildWrappedPrompt(stats);
    assert.match(prompt, /Top stores: allbirds\.com \(2\), amazon\.com \(2\)/);
    assert.match(prompt, /Riskiest day of the week: Monday/);
    assert.match(prompt, /FOMO 2/);
    assert.ok(!/Tree Runner|Earbuds/.test(prompt));
  });
});

describe('the AI text must not invent numbers', () => {
  it('numbers from the stats pass', () => {
    const text = 'You saved $289.99 across 2 saves this week. FOMO came up 2 times, mostly at night. You are on 3 calm days in a row, keep going.';
    assert.deepEqual(validateSummary(text, stats), { ok: true });
  });

  it('an invented, rounded or extra number fails', () => {
    for (const [text, why] of [
      ['You saved $290 across 2 saves this week, which is great progress for you.', '$290'],
      ['You saved $289.99 this week. Try waiting 24 hours before buying anything at night.', '24'],
      ['You saved $289.99 this week and cut impulse buys by 40% compared to last week.', '40%'],
      ['You saved $289.99 across five saves this week, keep it up and stay calm.', 'five'],
    ]) {
      const result = validateSummary(text, stats);
      assert.equal(result.ok, false, why);
      assert.match(result.reason, new RegExp(why.replace(/[$%]/g, '\\$&')));
    }
  });

  it('shaming or empty text fails', () => {
    assert.equal(validateSummary('You failed at saving and wasted $98 on things.', stats).ok, false);
    assert.equal(validateSummary('', stats).ok, false);
  });

  it('cleaning keeps three plain sentences and prices intact', () => {
    assert.equal(cleanSummary('**Great** week! You saved $289.99. One pattern: night. Try mornings. Extra.'), 'Great week! You saved $289.99. One pattern: night.');
  });
});

describe('the summary built in code', () => {
  it('what went well first, then a pattern, then a suggestion; and it passes its own check', () => {
    const text = fallbackSummary(stats);
    assert.equal(
      text,
      'You saved $289.99 across 2 saves this week. Your closest calls came in the night, and FOMO was the reason you tagged most. Try leaving late carts until the morning; they often look different then.'
    );
    assert.deepEqual(validateSummary(text, stats), { ok: true });
  });

  it('with no saves: changed minds, or the streak, come first', () => {
    const noSaves = computeStats(records.filter((r) => r.decision !== 'saved'), { period: 'week', now: NOW });
    assert.match(fallbackSummary(noSaves), /^You changed your mind on 1 purchase after continuing to checkout\./);
    assert.deepEqual(validateSummary(fallbackSummary(noSaves), noSaves), { ok: true });
  });
});
