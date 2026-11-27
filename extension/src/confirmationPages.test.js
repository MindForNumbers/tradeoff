import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CONFIRMATION_MEMORY_MS, confirmationPageKey, pickDecisionToConfirm, rememberedPages, shouldReportConfirmation } from './confirmations.js';

const DEMO = 'https://opportunity-cost-fe9d6.web.app/demo-store/confirmation.html';

describe('bug fix: a second order with the same total at the same store is still confirmed', () => {
  it('two demo orders ($249.99 each) are two pages, so both are reported', async () => {
    const first = await confirmationPageKey(`${DEMO}?total=249.99&order=mh1a2b`);
    const second = await confirmationPageKey(`${DEMO}?total=249.99&order=mh9z8y`);
    assert.notEqual(first, second);
    const seen = rememberedPages({ [first]: Date.now() - 60_000 });
    assert.deepEqual(shouldReportConfirmation({ navigationType: 'navigate', key: second, seen }), { report: true });
  });

  it('the same page reloaded, reopened from history, or opened again within 24 hours: not reported again', async () => {
    const key = await confirmationPageKey(`${DEMO}?total=249.99&order=mh1a2b`);
    assert.equal(shouldReportConfirmation({ navigationType: 'reload', key, seen: {} }).report, false);
    assert.equal(shouldReportConfirmation({ navigationType: 'back_forward', key, seen: {} }).report, false);
    assert.equal(shouldReportConfirmation({ navigationType: 'navigate', key, seen: rememberedPages({ [key]: Date.now() - 1000 }) }).report, false);
    assert.equal(shouldReportConfirmation({ navigationType: 'navigate', key, seen: rememberedPages({ [key]: Date.now() - CONFIRMATION_MEMORY_MS - 1 }) }).report, true);
  });

  it('only a hash of the address is kept, never the address; the old "store|total" keys are dropped', async () => {
    const key = await confirmationPageKey('https://shop.example.com/checkouts/cn/abc123/thank-you');
    assert.match(key, /^[0-9a-f]{32}$/);
    const at = Date.now() - 5;
    assert.deepEqual(rememberedPages({ 'opportunity-cost-fe9d6.web.app|249.99': at, [key]: at }), { [key]: at });
  });

  it('a decision just made (its server time estimated locally) is matched by the order', () => {
    const now = Date.now();
    const records = [{ id: 'd1', decision: 'continued', store: 'Northwind Supply (demo)', amount: 249.99, confirmed: undefined, createdAt: now - 2000 }];
    assert.deepEqual(pickDecisionToConfirm(records, { store: 'Northwind Supply (demo)', total: 249.99, now }), { id: 'd1' });
    // Before the fix the offscreen document read a pending timestamp as null, and nothing matched.
    assert.equal(pickDecisionToConfirm([{ ...records[0], createdAt: null }], { store: 'Northwind Supply (demo)', total: 249.99, now }).id, null);
  });
});
