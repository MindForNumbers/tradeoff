import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkBareRequest,
  checkCredential,
  checkDecisionRecord,
  checkPauseRequest,
  checkRunPayload,
  checkSignal,
  checkToneRequest,
  describeValue,
  formatRejection,
  parseRunPayload,
} from './messages.js';

const SECRET = 'S3CRET-goal-name-do-not-log';
const run = () => ({
  goal: { goalName: 'Trip', goalTarget: 3000, goalCurrent: 1400 },
  cartTotal: 249.99,
  monthlySavings: 500,
  privateContext: { impulseScore: 70, impulseLevel: 'high', impulseReasons: ['Late night'], itemCategory: 'Earbuds', store: 'demo', arrivedVia: 'social media' },
});

describe('rejections name the field and reason, never the value', () => {
  const cases = [
    ['goal.goalName', (p) => { p.goal.goalName = SECRET.repeat(20); }, /text of at most 200 characters, got text of 540 characters/],
    ['goal.goalTarget', (p) => { p.goal.goalTarget = '3000'; }, /got text of 4 characters/],
    ['cartTotal', (p) => { p.cartTotal = 0; }, /from 0.01 to 1000000000, got a number out of range/],
    ['cartTotal', (p) => { p.cartTotal = Number.NaN; }, /NaN or infinite/],
    ['monthlySavings', (p) => { delete p.monthlySavings; }, /got missing/],
    ['privateContext.itemCategory', (p) => { p.privateContext.itemCategory = SECRET.repeat(10); }, /got text of 270 characters/],
    ['privateContext.impulseLevel', (p) => { p.privateContext.impulseLevel = SECRET; }, /one of low, medium, high, got another value/],
    ['privateContext.impulseReasons', (p) => { p.privateContext.impulseReasons = ['ok', SECRET.repeat(3)]; }, /lengths 2, 81/],
    ['privateContext.impulseScore', (p) => { p.privateContext.impulseScore = null; }, /no score, but a level or reasons were sent/],
    ['privateContext', (p) => { p.privateContext = [SECRET]; }, /expected an object, got a list of 1/],
  ];
  for (const [field, mutate, reason] of cases) {
    it(`${field}: ${reason.source}`, () => {
      const payload = run();
      mutate(payload);
      const result = checkRunPayload(payload);
      assert.equal(result.ok, false);
      assert.equal(result.field, field);
      assert.match(result.reason, reason);
      assert.ok(!formatRejection(result).includes(SECRET), 'no values in the reason');
      assert.equal(parseRunPayload(payload), null, 'parseRunPayload still returns null');
    });
  }

  it('accepts a good payload and drops extra fields (a tone, for example)', () => {
    const result = checkRunPayload({ ...run(), tone: 'tough' });
    assert.equal(result.ok, true);
    assert.equal('tone' in result.value, false);
  });

  it('covers the other messages', () => {
    const fails = [
      [checkDecisionRecord({ decision: 'saved', amount: 5, goalId: null, goalName: null, store: '', itemName: '', route: 'pending', validated: true, daysDelayed: null, percentOfRemaining: null }), 'validated', /not an AI route/],
      [checkDecisionRecord({ decision: 'kept' }), 'decision', /one of saved, continued/],
      [checkSignal({ signal: 'checkout', total: 5, item: SECRET.repeat(20) }), 'item', /at most 300 characters, got text of 540/],
      [checkSignal({ signal: 'page', arrival: { ad: 'yes', social: false } }), 'arrival.ad', /true or false, got text of 3/],
      [checkToneRequest({ tone: SECRET }), 'tone', /gentle, direct, tough, got another value/],
      [checkPauseRequest({ paused: 1 }), 'paused', /got a number/],
      [checkBareRequest({ type: 'tradeoff:status', tabId: 3 }, 'tradeoff:status'), 'tabId', /unexpected field/],
      [checkCredential({ idToken: `${SECRET}${SECRET}` }), 'idToken', /not a JWT/],
    ];
    for (const [result, field, reason] of fails) {
      assert.equal(result.ok, false);
      assert.equal(result.field, field);
      assert.match(result.reason, reason);
      assert.ok(!result.reason.includes(SECRET));
    }
  });

  it('describes values by type and size only', () => {
    assert.equal(describeValue(undefined), 'missing');
    assert.equal(describeValue('abc'), 'text of 3 characters');
    assert.equal(describeValue([1, 2]), 'a list of 2');
    assert.equal(describeValue({ a: 1 }), 'an object');
    assert.equal(describeValue(true), 'a boolean');
  });
});
