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

  it('"Buy anyway": bought once confirmed', () => {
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

describe('one decision listener: everything the dashboard shows is derived from it', async () => {
  const { deriveDecisionViews } = await import('./decisionStatus.js');
  const at = (h) => new Date(Date.now() - h * 3600e3);
  const items = [
    { id: 'a', decision: 'saved', amount: 10.1, createdAt: at(1) },
    { id: 'b', decision: 'continued', amount: 50, confirmed: null, createdAt: at(2) },
    { id: 'c', decision: 'saved', amount: 20.2, createdAt: at(3) },
    { id: 'd', decision: 'continued', amount: 80, confirmed: false, createdAt: at(30) },
    { id: 'e', decision: 'bought', amount: 99, createdAt: at(40) },
    { id: 'f', decision: 'saved', amount: 0, createdAt: at(50) },
  ];

  it('Total Money Saved (in cents, no drift), the continued ones, and the newest 10', () => {
    const v = deriveDecisionViews(items);
    assert.deepEqual(v.saved, { total: 30.3, count: 2 });
    assert.deepEqual(v.continued.map((r) => r.id), ['b', 'd']);
    assert.deepEqual(v.recent.map((r) => r.id), ['a', 'b', 'c', 'd', 'e', 'f']);
    assert.deepEqual(summarizeDidntBuy(v.continued), { count: 1, total: 80 });
    assert.equal(deriveDecisionViews(Array.from({ length: 30 }, (_, i) => ({ id: String(i), decision: 'saved', amount: 1 }))).recent.length, 10);
    assert.deepEqual(deriveDecisionViews([]), { saved: { total: 0, count: 0 }, continued: [], recent: [] });
  });

  it('the dashboard opens one listener on intercepts', async () => {
    const { readFileSync } = await import('node:fs');
    const intercepts = readFileSync(new URL('./intercepts.js', import.meta.url), 'utf8');
    assert.equal((intercepts.match(/onSnapshot\(/g) ?? []).length, 1);
    const dashboard = readFileSync(new URL('../components/DashboardData.jsx', import.meta.url), 'utf8');
    assert.equal((dashboard.match(/subscribeToDecisions\(/g) ?? []).length, 1);
    assert.doesNotMatch(dashboard, /subscribeToSavedTotal|subscribeToContinued|subscribeToRecentDecisions/);
  });
});
