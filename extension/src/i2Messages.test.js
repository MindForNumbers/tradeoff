import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readOverlayInputs } from '../overlay/inputs.js';
import { checkGoalPreviewForward, parseGoalPreview, parseUrgencyReply } from './messages.js';

describe('I2 replies are checked before use', () => {
  it('goal preview: signed out, signed in with or without a goal; anything else is refused', () => {
    assert.deepEqual(parseGoalPreview({ signedIn: false, goals: ['leak'] }), { signedIn: false });
    const goal = { goalName: 'Stocks', goalTarget: 5000, goalCurrent: 1200, id: 'x', extra: 1 };
    assert.deepEqual(parseGoalPreview({ signedIn: true, goal, monthlySavings: 900 }), {
      signedIn: true,
      goal: { goalName: 'Stocks', goalTarget: 5000, goalCurrent: 1200 },
      monthlySavings: 900,
    });
    assert.deepEqual(parseGoalPreview({ signedIn: true, goal: null, monthlySavings: 500 }), { signedIn: true, goal: null, monthlySavings: 500 });
    for (const bad of [null, {}, { signedIn: true, goal: null }, { signedIn: true, goal: { goalName: 5 }, monthlySavings: 1 }, { signedIn: true, goal: null, monthlySavings: -1 }]) {
      assert.equal(parseGoalPreview(bad), null, JSON.stringify(bad));
    }
  });

  it('the forwarded goal preview: a goal id or null', () => {
    assert.equal(checkGoalPreviewForward({ selectedGoalId: null }).ok, true);
    assert.equal(checkGoalPreviewForward({ selectedGoalId: 'g1' }).ok, true);
    assert.equal(checkGoalPreviewForward({ selectedGoalId: 'x'.repeat(201) }).ok, false);
    assert.equal(checkGoalPreviewForward({ selectedGoalId: 5 }).ok, false);
  });

  it('the urgency answer: items or null with a reason', () => {
    assert.deepEqual(parseUrgencyReply({ items: null, reason: 'not-available' }), { items: null, reason: 'not-available' });
    assert.deepEqual(parseUrgencyReply({ items: [{ index: 1, urgency: true, phrase: 'Countdown', x: 1 }], reason: 'ok' }), {
      items: [{ index: 1, urgency: true, phrase: 'Countdown' }],
      reason: 'ok',
    });
    for (const bad of [null, { items: [] }, { items: [{ index: 0, urgency: true, phrase: '' }], reason: 'ok' }, { items: [{ index: 1, urgency: 'yes', phrase: '' }], reason: 'ok' }, { items: [{ index: 1, urgency: true, phrase: 'x'.repeat(91) }], reason: 'ok' }]) {
      assert.equal(parseUrgencyReply(bad), null, JSON.stringify(bad));
    }
  });

  it('the overlay reads the urgency count from its URL: known kinds only, at most 8', () => {
    const read = (urgency) => readOverlayInputs(`?${new URLSearchParams({ total: '249.99', urgency })}`).urgency;
    assert.deepEqual(read('countdown,pre-checked'), ['countdown', 'pre-checked']);
    assert.deepEqual(read('countdown,<script>,lies'), ['countdown']);
    assert.deepEqual(read(''), []);
    assert.equal(read(Array(20).fill('low-stock').join(',')).length, 8);
    assert.deepEqual(readOverlayInputs('?total=5').urgency, []);
  });
});
