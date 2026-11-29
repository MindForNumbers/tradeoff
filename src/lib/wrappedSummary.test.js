import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

  it('"Bought (order confirmed)" counts confirmed orders only; old "bought" records are separate, on the device only', () => {
    const withLegacy = computeStats([...records, { decision: 'bought', amount: 12, store: 'old.example.com', createdAt: at(24, 9) }], { period: 'week', now: NOW });
    assert.equal(withLegacy.outcomes.bought, 2);
    assert.equal(cloudVariables(withLegacy).boughtCount, '1');
    const prompt = buildWrappedPrompt(withLegacy);
    assert.match(prompt, /- Bought \(order confirmed\): 1\n- Bought \(recorded before order confirmations existed\): 1\n/);
    assert.doesNotMatch(buildWrappedPrompt(stats), /recorded before order confirmations/);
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

describe('the on-device prompt matches the cloud template’s wording (docs/prompt-template-wrapped-v1-1-0.md)', () => {
  const prompt = buildWrappedPrompt(stats);
  const doc = readFileSync(new URL('../../docs/prompt-template-wrapped-v1-1-0.md', import.meta.url), 'utf8');

  it('the same stats lines, numbers rule and sentence 3 guidance', () => {
    for (const line of [
      'Checkouts they chose to wait on (Wait 24 hours): 2, money held back $289.99',
      "Share of TradeOff's checks done privately on their device: 75%",
      'and never mention any time period or duration.',
      "Don't describe a count of 1 or 2 as frequent or often.",
      "Sentence 3: one small, encouraging suggestion the person can act on, such as choosing Wait 24 hours on a purchase they're unsure about or checking their goal before buying.",
    ]) {
      assert.ok(prompt.includes(line), line);
    }
    for (const line of ['Checkouts they chose to wait on (Wait 24 hours):', 'Went ahead (Buy anyway), no order confirmed yet:', 'Went ahead, then changed their mind (no order):', 'Words: money from Wait 24 hours is "held back", never "saved".', "Share of TradeOff's checks done privately on their device:", 'and never mention any time period or duration.', "Don't describe a count of 1 or 2 as frequent or often.", "one small, encouraging suggestion the person can act on, such as choosing Wait 24 hours on a purchase they're unsure about or checking their goal before buying."]) {
      assert.ok(doc.includes(line), `doc: ${line}`);
    }
    assert.doesNotMatch(prompt, /Saved for 24 hours|Reality checks written|no hours, days or dates/);
  });

  it('display labels, never internal ids, in both the prompt and the cloud values', () => {
    const late = computeStats(
      [
        { decision: 'continued', amount: 20, store: 's', intent: 'boredom', impulseLevel: 'high', route: 'cloud', createdAt: at(24, 2) },
        { decision: 'saved', amount: 9, store: 's', intent: 'boredom', route: 'on-device', createdAt: at(24, 3) },
      ],
      { period: 'week', now: NOW }
    );
    const vars = cloudVariables(late);
    assert.equal(vars.topIntent, 'Boredom');
    assert.equal(vars.riskiestHourBand, 'late night');
    const p = buildWrappedPrompt(late);
    assert.match(p, /Riskiest time of day: late night\n/);
    assert.match(p, /Boredom 2/);
    assert.doesNotMatch(`${JSON.stringify(vars)} ${p}`, /late-night|\bboredom\b|\bfomo\b/);
  });
});

describe('the AI text must not invent numbers', () => {
  it('numbers from the stats pass', () => {
    const text = 'You held back $289.99 by waiting on 2 checkouts this week. FOMO came up 2 times, mostly at night. You are on 3 calm days in a row, keep going.';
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
      'You held back $289.99 by waiting on 2 checkouts this week. Your closest calls came in the night, and FOMO was the reason you tagged most. Try leaving late carts until the morning; they often look different then.'
    );
    assert.deepEqual(validateSummary(text, stats), { ok: true });
  });

  it('with no saves: changed minds, or the streak, come first', () => {
    const noSaves = computeStats(records.filter((r) => r.decision !== 'saved'), { period: 'week', now: NOW });
    assert.match(fallbackSummary(noSaves), /^You changed your mind on 1 checkout after you went ahead\./);
    assert.deepEqual(validateSummary(fallbackSummary(noSaves), noSaves), { ok: true });
  });
});
