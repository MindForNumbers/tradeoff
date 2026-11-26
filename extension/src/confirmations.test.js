import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pickDecisionToConfirm, similarAmount } from './confirmations.js';

const NOW = 1_800_000_000_000;
const H = 3600e3;
const rec = (o) => ({ id: 'x', decision: 'continued', store: 'allbirds.com', amount: 104.18, createdAt: NOW - H, confirmed: null, ...o });

describe('order confirmations: which "Ignore & Buy" decision', () => {
  it('a similar total allows shipping, tax, protection and small discounts', () => {
    assert.equal(similarAmount(100, 100), true);
    assert.equal(similarAmount(100, 108.88), true, 'tax');
    assert.equal(similarAmount(597.68, 641.22), true, 'tax and shipping');
    assert.equal(similarAmount(100, 91), true, 'small discount');
    assert.equal(similarAmount(100, 60), false);
    assert.equal(similarAmount(100, 200), false);
    assert.equal(similarAmount(0, 10), false);
  });

  it('marks the most recent continued decision for the store with a similar amount', () => {
    const records = [rec({ id: 'new', createdAt: NOW - H }), rec({ id: 'old', createdAt: NOW - 5 * H })];
    assert.deepEqual(pickDecisionToConfirm(records, { store: 'allbirds.com', total: 112.5, now: NOW }), { id: 'new' });
  });

  it('skips saved, old bought, other stores, other amounts and already-confirmed decisions', () => {
    const records = [
      rec({ id: 'saved', decision: 'saved' }),
      rec({ id: 'bought', decision: 'bought' }),
      rec({ id: 'other-store', store: 'amazon.com' }),
      rec({ id: 'other-amount', amount: 15 }),
      rec({ id: 'done', confirmed: true }),
      rec({ id: 'right', createdAt: NOW - 3 * H }),
    ];
    assert.deepEqual(pickDecisionToConfirm(records, { store: 'allbirds.com', total: 104.18, now: NOW }), { id: 'right' });
  });

  it('only within 24 hours', () => {
    const records = [rec({ createdAt: NOW - 25 * H })];
    assert.equal(pickDecisionToConfirm(records, { store: 'allbirds.com', total: 104.18, now: NOW }).id, null);
  });

  it('nothing to confirm: a reason, no id', () => {
    assert.match(pickDecisionToConfirm([], { store: 'allbirds.com', total: 10, now: NOW }).reason, /no "Ignore & Buy" decision/);
    assert.match(pickDecisionToConfirm([rec({ amount: 15 })], { store: 'allbirds.com', total: 104.18, now: NOW }).reason, /similar amount/);
    assert.match(pickDecisionToConfirm([rec({ confirmed: true })], { store: 'allbirds.com', total: 104.18, now: NOW }).reason, /already confirmed/);
  });

  it('no total on the page (some Amazon pages): only the latest decision for the store, within 2 hours', () => {
    assert.deepEqual(pickDecisionToConfirm([rec({ id: 'a', store: 'amazon.com' })], { store: 'amazon.com', total: null, now: NOW }), { id: 'a' });
    assert.equal(pickDecisionToConfirm([rec({ store: 'amazon.com', createdAt: NOW - 3 * H })], { store: 'amazon.com', total: null, now: NOW }).id, null);
    assert.equal(pickDecisionToConfirm([rec({ store: 'amazon.com', confirmed: true })], { store: 'amazon.com', total: null, now: NOW }).id, null);
  });
});
