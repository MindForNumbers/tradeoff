import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyProposal } from './agentApply.js';
import { describeCheckin, nextCheckinTime, parseCheckin } from './checkin.js';

const spies = () => {
  const calls = [];
  const w = (name) => async (...args) => calls.push([name, ...args]);
  return { calls, writers: { saveRules: w('saveRules'), saveMonthlySavings: w('saveMonthlySavings'), createGoal: w('createGoal'), saveCheckin: w('saveCheckin') } };
};

describe('Apply writes exactly one thing, through the existing validated writers', () => {
  it('a rule: added to the existing rules, switched on', async () => {
    const { calls, writers } = spies();
    const existing = [{ id: 'r1', type: 'ad_pause', enabled: true, seconds: 20 }];
    await applyProposal({ kind: 'rule', rule: { type: 'night_pause', seconds: 30, startHour: 23, endHour: 4 } }, { uid: 'u1', rules: existing, writers });
    assert.equal(calls.length, 1);
    const [name, uid, rules] = calls[0];
    assert.equal(name, 'saveRules');
    assert.equal(uid, 'u1');
    assert.equal(rules.length, 2);
    assert.deepEqual({ ...rules[1], id: 'x' }, { id: 'x', type: 'night_pause', enabled: true, seconds: 30, startHour: 23, endHour: 4 });
  });

  it('monthly savings, a goal (starting at $0), a check-in (on)', async () => {
    const { calls, writers } = spies();
    await applyProposal({ kind: 'monthly_savings', amount: 700 }, { uid: 'u1', writers });
    await applyProposal({ kind: 'goal', name: 'Lisbon', type: 'trip', target: 1500 }, { uid: 'u1', writers });
    await applyProposal({ kind: 'checkin', day: 'sunday', time: '18:30' }, { uid: 'u1', writers });
    assert.deepEqual(calls, [
      ['saveMonthlySavings', 'u1', 700],
      ['createGoal', 'u1', { goalName: 'Lisbon', goalType: 'trip', goalTarget: 1500, goalCurrent: 0 }],
      ['saveCheckin', 'u1', { day: 'sunday', time: '18:30', enabled: true }],
    ]);
  });

  it('a proposal that isn’t valid any more writes nothing', async () => {
    const { calls, writers } = spies();
    for (const p of [{ kind: 'rule', rule: { type: 'ad_pause', seconds: 900 } }, { kind: 'monthly_savings', amount: -1 }, { kind: 'goal', name: '', type: 'trip', target: 5 }, { kind: 'checkin', day: 'x', time: '9' }, { kind: 'delete_everything' }, null]) {
      await assert.rejects(applyProposal(p, { uid: 'u1', writers }), /isn’t valid/);
    }
    assert.equal(calls.length, 0);
  });
});

describe('the weekly check-in reminder', () => {
  it('only a valid { day, time, enabled }', () => {
    assert.deepEqual(parseCheckin({ day: 'sunday', time: '18:30', enabled: true }), { day: 'sunday', time: '18:30', enabled: true });
    for (const bad of [{ day: 'sunday', time: '6pm', enabled: true }, { day: 'sun', time: '18:30', enabled: true }, { day: 'sunday', time: '18:30' }, { day: 'sunday', time: '18:30', enabled: true, url: 'x' }, null]) {
      assert.equal(parseCheckin(bad), null, JSON.stringify(bad));
    }
    assert.equal(describeCheckin({ day: 'sunday', time: '18:30' }), 'Every Sunday at 18:30');
  });

  it('the next time it is due (local time): later today, or next week', () => {
    const wed = new Date(2026, 10, 25, 20, 0); // Wednesday 20:00
    assert.equal(nextCheckinTime({ day: 'sunday', time: '18:30' }, wed), new Date(2026, 10, 29, 18, 30).getTime());
    assert.equal(nextCheckinTime({ day: 'wednesday', time: '21:00' }, wed), new Date(2026, 10, 25, 21, 0).getTime());
    assert.equal(nextCheckinTime({ day: 'wednesday', time: '19:00' }, wed), new Date(2026, 11, 2, 19, 0).getTime());
  });
});
