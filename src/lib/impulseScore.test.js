import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BASE_POINTS,
  DEFAULT_BOSS_CONFIG,
  computeImpulseScore,
  cooldownSeconds,
  formatDuration,
  impulseLevel,
  parseBossConfig,
} from './impulseScore.js';

const HOUR = 60 * 60 * 1000;
const labels = (result) => result.reasons.map((r) => r.label);
const neutral = { arrival: { ad: false, social: false }, localHour: 14, secondsToCheckout: null, tabSwitches: 0, sinceSavedMs: null };

describe('computeImpulseScore', () => {
  it('scores a calm daytime visit at the base with no reasons', () => {
    const r = computeImpulseScore(neutral);
    assert.equal(r.score, BASE_POINTS);
    assert.deepEqual(r.reasons, []);
    assert.deepEqual(r.breakdown, [{ id: 'base', label: 'Base', points: BASE_POINTS }]);
  });

  it('handles missing input', () => {
    assert.equal(computeImpulseScore().score, BASE_POINTS);
    assert.equal(computeImpulseScore({}).score, BASE_POINTS);
  });

  it('scores arrival: ad, social, and an ad on social media', () => {
    assert.deepEqual(labels(computeImpulseScore({ ...neutral, arrival: { ad: true, social: false } })), ['Arrived from an ad']);
    assert.equal(computeImpulseScore({ ...neutral, arrival: { ad: true, social: false } }).score, 35);
    assert.deepEqual(labels(computeImpulseScore({ ...neutral, arrival: { ad: false, social: true } })), ['Came from social media']);
    assert.equal(computeImpulseScore({ ...neutral, arrival: { ad: false, social: true } }).score, 25);
    const both = computeImpulseScore({ ...neutral, arrival: { ad: true, social: true } });
    assert.deepEqual(labels(both), ['Arrived from a social media ad']);
    assert.equal(both.score, 40);
  });

  it('counts 11 pm to 3:59 am as late night', () => {
    for (const h of [23, 0, 1, 2, 3]) assert.deepEqual(labels(computeImpulseScore({ ...neutral, localHour: h })), ['Late night'], `hour ${h}`);
    for (const h of [4, 12, 22]) assert.deepEqual(labels(computeImpulseScore({ ...neutral, localHour: h })), [], `hour ${h}`);
    assert.deepEqual(labels(computeImpulseScore({ ...neutral, localHour: 23.5 })), [], 'non-integer hours are ignored');
  });

  it('scores checkout speed: rushed under 60 s, quick under 120 s', () => {
    const rushed = computeImpulseScore({ ...neutral, secondsToCheckout: 38.4 });
    assert.deepEqual(rushed.reasons, [{ id: 'speed', label: 'Reached checkout in 38 s', points: 30 }]);
    assert.equal(computeImpulseScore({ ...neutral, secondsToCheckout: 59.9 }).reasons[0].points, 30);
    const quick = computeImpulseScore({ ...neutral, secondsToCheckout: 90 });
    assert.deepEqual(quick.reasons, [{ id: 'speed', label: 'Reached checkout in 1 min 30 s', points: 15 }]);
    assert.deepEqual(computeImpulseScore({ ...neutral, secondsToCheckout: 120 }).reasons, []);
    assert.deepEqual(computeImpulseScore({ ...neutral, secondsToCheckout: -5 }).reasons, []);
    assert.deepEqual(computeImpulseScore({ ...neutral, secondsToCheckout: Number.NaN }).reasons, []);
  });

  it('scores tab switches at 5 each, up to 15', () => {
    assert.deepEqual(computeImpulseScore({ ...neutral, tabSwitches: 1 }).reasons, [{ id: 'distraction', label: 'Switched tabs once', points: 5 }]);
    assert.deepEqual(computeImpulseScore({ ...neutral, tabSwitches: 2 }).reasons[0].label, 'Switched tabs 2 times');
    assert.equal(computeImpulseScore({ ...neutral, tabSwitches: 3 }).reasons[0].points, 15);
    assert.equal(computeImpulseScore({ ...neutral, tabSwitches: 40 }).reasons[0].points, 15);
    assert.deepEqual(computeImpulseScore({ ...neutral, tabSwitches: -2 }).reasons, []);
  });

  it('raises the score for a return within 24 hours of saving, and lowers it after waiting', () => {
    const soon = computeImpulseScore({ ...neutral, sinceSavedMs: 3 * HOUR });
    assert.deepEqual(soon.reasons, [{ id: 'return', label: 'Back within 24 hours', points: 25 }]);
    const waited = computeImpulseScore({ ...neutral, sinceSavedMs: 30 * HOUR });
    assert.deepEqual(waited.reasons, [{ id: 'return', label: 'Waited 24 hours', points: -25 }]);
    assert.equal(waited.score, 0, 'never below 0');
    assert.deepEqual(computeImpulseScore({ ...neutral, sinceSavedMs: 8 * 24 * HOUR }).reasons, [], 'a save over a week old no longer counts');
    assert.equal(computeImpulseScore({ ...neutral, sinceSavedMs: 24 * HOUR }).reasons[0].label, 'Waited 24 hours', 'exactly 24 h counts as waited');
  });

  it('adds everything up, caps at 100 and sorts reasons by weight', () => {
    const r = computeImpulseScore({
      arrival: { ad: true, social: true },
      localHour: 1,
      secondsToCheckout: 20,
      tabSwitches: 5,
      sinceSavedMs: HOUR,
    });
    assert.equal(r.score, 100);
    assert.deepEqual(labels(r), ['Arrived from a social media ad', 'Reached checkout in 20 s', 'Back within 24 hours', 'Late night', 'Switched tabs 5 times']);
    assert.equal(r.breakdown.reduce((s, l) => s + l.points, 0), 10 + 30 + 20 + 30 + 15 + 25);
  });

  it('gives the demo flow (paid social post, checkout under a minute) a high score', () => {
    const r = computeImpulseScore({ ...neutral, arrival: { ad: true, social: true }, secondsToCheckout: 35 });
    assert.equal(r.score, 70);
    assert.equal(impulseLevel(r.score), 'high');
  });

  it('a deliberate return can bring a high score down', () => {
    const r = computeImpulseScore({ ...neutral, arrival: { ad: true, social: true }, secondsToCheckout: 35, sinceSavedMs: 26 * HOUR });
    assert.equal(r.score, 45);
    assert.equal(impulseLevel(r.score), 'medium');
    assert.equal(r.reasons.at(-1).points, -25);
  });
});

describe('levels and cooldowns', () => {
  it('uses the default thresholds 40 and 70', () => {
    assert.equal(impulseLevel(0), 'low');
    assert.equal(impulseLevel(39), 'low');
    assert.equal(impulseLevel(40), 'medium');
    assert.equal(impulseLevel(69), 'medium');
    assert.equal(impulseLevel(70), 'high');
    assert.equal(impulseLevel(100), 'high');
  });

  it('locks Ignore & Buy for 0, 10 and 30 seconds by default', () => {
    assert.equal(cooldownSeconds('low'), 0);
    assert.equal(cooldownSeconds('medium'), 10);
    assert.equal(cooldownSeconds('high'), 30);
  });

  it('follows tuned settings', () => {
    const config = parseBossConfig({ mediumThreshold: 30, highThreshold: 60, mediumCooldownSeconds: 5, highCooldownSeconds: 45 });
    assert.equal(impulseLevel(30, config), 'medium');
    assert.equal(impulseLevel(60, config), 'high');
    assert.equal(cooldownSeconds('medium', config), 5);
    assert.equal(cooldownSeconds('high', config), 45);
    assert.equal(cooldownSeconds('low', config), 0);
  });
});

describe('parseBossConfig', () => {
  it('returns the defaults for missing or junk input', () => {
    for (const raw of [undefined, null, 'x', 42, {}, []]) assert.deepEqual(parseBossConfig(raw), { ...DEFAULT_BOSS_CONFIG });
  });

  it('replaces only the invalid values', () => {
    assert.deepEqual(
      parseBossConfig({ mediumThreshold: 35, highThreshold: 75, mediumCooldownSeconds: -1, highCooldownSeconds: 12.5 }),
      { mediumThreshold: 35, highThreshold: 75, mediumCooldownSeconds: 10, highCooldownSeconds: 30, maxCooldownSeconds: 60 }
    );
    assert.equal(parseBossConfig({ highCooldownSeconds: 301 }).highCooldownSeconds, 30);
    assert.equal(parseBossConfig({ highCooldownSeconds: 0 }).highCooldownSeconds, 0, '0 switches a cooldown off');
    assert.equal(parseBossConfig({ mediumThreshold: Number.NaN }).mediumThreshold, 40);
  });

  it('boss_max_cooldown_seconds: 60 by default; invalid values fall back to 60', () => {
    assert.equal(parseBossConfig(null).maxCooldownSeconds, 60);
    assert.equal(parseBossConfig({ maxCooldownSeconds: 90 }).maxCooldownSeconds, 90);
    for (const bad of [0, -5, 301, 45.5, Number.NaN, '60', null]) {
      assert.equal(parseBossConfig({ maxCooldownSeconds: bad }).maxCooldownSeconds, 60, String(bad));
    }
  });

  it('resets the thresholds as a pair if they are out of order', () => {
    const c = parseBossConfig({ mediumThreshold: 80, highThreshold: 60 });
    assert.equal(c.mediumThreshold, 40);
    assert.equal(c.highThreshold, 70);
    const d = parseBossConfig({ mediumThreshold: 80 });
    assert.equal(d.mediumThreshold, 40, 'medium 80 with the default high 70 is out of order');
  });
});

describe('formatDuration', () => {
  it('formats seconds and minutes', () => {
    assert.equal(formatDuration(0), '0 s');
    assert.equal(formatDuration(38.4), '38 s');
    assert.equal(formatDuration(60), '1 min');
    assert.equal(formatDuration(95), '1 min 35 s');
    assert.equal(formatDuration(-3), '0 s');
  });
});
