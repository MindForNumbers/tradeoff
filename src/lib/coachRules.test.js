import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyRules, describeRule, matchRules, parseRule, parseRules, ruleName } from './coachRules.js';

const night = { id: 'r1', type: 'night_pause', enabled: true, seconds: 30, startHour: 23, endHour: 4 };
const ad = { id: 'r2', type: 'ad_pause', enabled: true, seconds: 20 };
const site = { id: 'r3', type: 'site_cooldown', enabled: true, seconds: 15, store: 'allbirds.com', weekdaysOnly: true };
const cap = { id: 'r4', type: 'daily_cap', enabled: true, seconds: 20, amount: 100 };
const at = (day, hour) => new Date(2026, 10, day, hour, 0); // 23 Nov 2026 is a Monday

describe('rules: only known types, bounded values', () => {
  it('accepts each type with its parameters', () => {
    for (const r of [night, ad, site, cap]) assert.deepEqual(parseRule(r), r);
  });

  it('refuses unknown types, extra or missing fields, and out-of-range values', () => {
    for (const bad of [
      { ...ad, type: 'block_checkout' },
      { ...ad, seconds: 9 },
      { ...ad, seconds: 61 },
      { ...ad, seconds: 20.5 },
      { ...ad, note: 'x' },
      { ...night, startHour: 24 },
      { ...night, endHour: 23 },
      { id: 'r1', type: 'night_pause', enabled: true, seconds: 30, startHour: 23 },
      { ...site, store: '' },
      { ...site, weekdaysOnly: 'yes' },
      { ...cap, amount: 0 },
      { ...cap, amount: 100_001 },
      { ...ad, id: 'has space' },
      { ...ad, enabled: 1 },
      null,
      [ad],
    ]) {
      assert.equal(parseRule(bad), null, JSON.stringify(bad));
    }
  });

  it('a stored list keeps the valid rules, at most 5', () => {
    assert.deepEqual(parseRules([night, { type: 'x' }, ad]), [night, ad]);
    assert.equal(parseRules(Array(8).fill(ad)).length, 5);
    assert.deepEqual(parseRules('nope'), []);
  });

  it('names and descriptions', () => {
    assert.equal(ruleName(night), 'Your late-night pause');
    assert.equal(ruleName(site), 'Your allbirds.com pause');
    assert.equal(describeRule(night), '+30 s on Ignore & Buy from 11 pm to 4 am');
    assert.equal(describeRule(cap), "+20 s on Ignore & Buy once today's confirmed purchases pass $100.00");
  });
});

describe('enforcing rules: only ever adding friction', () => {
  it('night pause between 23 and 04, wrapping past midnight (end exclusive)', () => {
    assert.equal(matchRules([night], { now: at(24, 23) }).length, 1);
    assert.equal(matchRules([night], { now: at(24, 2) }).length, 1);
    assert.equal(matchRules([night], { now: at(24, 4) }).length, 0);
    assert.equal(matchRules([night], { now: at(24, 12) }).length, 0);
    assert.equal(matchRules([{ ...night, startHour: 20, endHour: 22 }], { now: at(24, 21) }).length, 1);
  });

  it('ad pause only after an ad or social arrival; site pause on that store (weekdays only when set); cap once passed', () => {
    assert.equal(matchRules([ad], { arrival: { ad: false, social: true } }).length, 1);
    assert.equal(matchRules([ad], { arrival: {} }).length, 0);
    assert.equal(matchRules([site], { store: 'allbirds.com', now: at(24, 12) }).length, 1);
    assert.equal(matchRules([site], { store: 'allbirds.com', now: at(29, 12) }).length, 0, 'Sunday');
    assert.equal(matchRules([{ ...site, weekdaysOnly: false }], { store: 'allbirds.com', now: at(29, 12) }).length, 1);
    assert.equal(matchRules([site], { store: 'amazon.com', now: at(24, 12) }).length, 0);
    assert.equal(matchRules([cap], { todayConfirmedTotal: 100.01 }).length, 1);
    assert.equal(matchRules([cap], { todayConfirmedTotal: 100 }).length, 0);
    assert.equal(matchRules([cap], { todayConfirmedTotal: null }).length, 0, 'unknown: not applied');
  });

  it('switched-off rules never apply', () => {
    assert.equal(matchRules([{ ...night, enabled: false }], { now: at(24, 23) }).length, 0);
  });

  it('extras add on top; "at least" raises to a minimum; never lowers; capped at 300 s', () => {
    const m = matchRules([night, ad], { now: at(24, 23), arrival: { ad: true } });
    assert.deepEqual(applyRules(0, m), { seconds: 30, applied: [{ name: 'Your late-night pause', seconds: 30 }] });
    assert.deepEqual(applyRules(30, matchRules([ad], { arrival: { ad: true } })), { seconds: 30, applied: [] }, 'already 30 s: the ad pause adds nothing');
    assert.deepEqual(applyRules(10, matchRules([ad], { arrival: { ad: true } })), { seconds: 20, applied: [{ name: 'Your ad pause', seconds: 10 }] });
    assert.equal(applyRules(290, m).seconds, 300);
    assert.deepEqual(applyRules(45, []), { seconds: 45, applied: [] });
  });
});
