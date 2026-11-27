import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rulesOnly } from './useImpulse.js';

describe('the 4-second unlock is for the score, not for rules that loaded', () => {
  const at = 1_800_000_000_000;
  const answer = (o) => ({ score: 75, level: 'high', reasons: [], cooldownSeconds: 50, cooldownEndsAt: at + 50_000, rules: [{ name: 'Your Northwind Supply (demo) pause', seconds: 20 }], ...o });

  it('a late answer with a rule: only the rule’s 20 s apply, ending 20 s after the checkout was scored', () => {
    const late = rulesOnly(answer());
    assert.equal(late.cooldownSeconds, 20);
    assert.equal(late.cooldownEndsAt, at + 20_000);
    assert.equal(late.lateRulesOnly, true);
  });

  it('several rules: their seconds together', () => {
    const late = rulesOnly(answer({ cooldownSeconds: 60, cooldownEndsAt: at + 60_000, rules: [{ name: 'A', seconds: 20 }, { name: 'B', seconds: 10 }] }));
    assert.equal(late.cooldownSeconds, 30);
    assert.equal(late.cooldownEndsAt, at + 30_000);
  });

  it('a late answer without rules: nothing (Ignore & Buy stays unlocked)', () => {
    assert.equal(rulesOnly(answer({ rules: [] })), null);
    assert.equal(rulesOnly(null), null);
  });
});
