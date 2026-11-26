import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decisionStatus, summarizeDidntBuy } from './decisionStatus.js';

const NOW = Date.parse('2026-11-25T20:00:00Z');
const H = 3600e3;
const ago = (ms) => new Date(NOW - ms);

describe('what became of a decision (dashboard)', () => {
  it('saved, and old "bought" records read as they are', () => {
    assert.equal(decisionStatus({ decision: 'saved', createdAt: ago(H) }, NOW), 'saved');
    assert.equal(decisionStatus({ decision: 'bought', createdAt: ago(48 * H) }, NOW), 'bought');
  });

  it('"Ignore & Buy": bought once confirmed', () => {
    assert.equal(decisionStatus({ decision: 'continued', confirmed: true, createdAt: ago(H) }, NOW), 'bought');
    assert.equal(decisionStatus({ decision: 'continued', confirmed: true, createdAt: ago(48 * H) }, NOW), 'bought');
  });

  it('continued to checkout while waiting (under 24 hours, or not yet stamped)', () => {
    assert.equal(decisionStatus({ decision: 'continued', confirmed: null, createdAt: ago(23 * H) }, NOW), 'continued');
    assert.equal(decisionStatus({ decision: 'continued', confirmed: null, createdAt: null }, NOW), 'continued');
  });

  it("didn't buy: no confirmation after 24 hours (or confirmed false)", () => {
    assert.equal(decisionStatus({ decision: 'continued', confirmed: null, createdAt: ago(24 * H) }, NOW), 'didnt-buy');
    assert.equal(decisionStatus({ decision: 'continued', confirmed: false, createdAt: ago(H) }, NOW), 'didnt-buy');
  });

  it("counts didn't-buy on its own (cents, no drift)", () => {
    const records = [
      { decision: 'continued', amount: 0.1, confirmed: null, createdAt: ago(30 * H) },
      { decision: 'continued', amount: 0.2, confirmed: null, createdAt: ago(30 * H) },
      { decision: 'continued', amount: 100, confirmed: true, createdAt: ago(30 * H) },
      { decision: 'continued', amount: 50, confirmed: null, createdAt: ago(H) },
      { decision: 'saved', amount: 999, createdAt: ago(30 * H) },
    ];
    assert.deepEqual(summarizeDidntBuy(records, NOW), { count: 2, total: 0.3 });
  });
});
