import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  DECISION_LOG_SIZE,
  addEntry,
  decisionOutcome,
  parseEntry,
  publicEntry,
  settledOutcome,
  statusText,
  undeliveredFor,
  updateEntry,
} from './decisionOutcome.js';

// What became of each decision, as the store-page toast and the popup show it.

describe('the offscreen reply as an outcome', () => {
  it('saved, signed out, rules refused, other errors, still queued, rejected, unreachable', () => {
    assert.deepEqual(decisionOutcome({ ok: true, result: { saved: true, id: 'abc' } }), { status: 'saved', reason: null, id: 'abc' });
    assert.deepEqual(decisionOutcome({ ok: true, result: { saved: false, reason: 'signed-out' } }), { status: 'not-saved', reason: 'signed-out', id: null });
    assert.deepEqual(decisionOutcome({ ok: true, result: { saved: false, reason: 'error', error: 'permission-denied', id: 'x' } }).reason, 'rules');
    assert.deepEqual(decisionOutcome({ ok: true, result: { saved: false, reason: 'error', error: 'unavailable' } }).reason, 'error');
    assert.deepEqual(decisionOutcome({ ok: true, result: { saved: false, reason: 'queued', id: 'q1' } }), { status: 'pending', reason: 'timeout', id: 'q1' });
    assert.deepEqual(decisionOutcome({ ok: false, error: { name: 'InvalidMessage', message: 'Rejected …' } }).reason, 'checks');
    assert.deepEqual(decisionOutcome({ ok: false, error: { name: 'TypeError' } }).reason, 'error');
    assert.deepEqual(decisionOutcome(undefined).reason, 'unreachable');
    assert.deepEqual(decisionOutcome(null, new Error('Receiving end does not exist')).reason, 'unreachable');
  });

  it('a queued write that ended', () => {
    assert.deepEqual(settledOutcome({ saved: true, code: null }), { status: 'saved', reason: null });
    assert.deepEqual(settledOutcome({ saved: false, code: 'permission-denied' }), { status: 'not-saved', reason: 'rules' });
    assert.deepEqual(settledOutcome({ saved: false, code: 'aborted' }), { status: 'not-saved', reason: 'error' });
  });
});

describe('the log', () => {
  const entry = (key, extra = {}) => ({ key, at: 1000, kind: 'saved', status: 'pending', reason: null, tabId: 7, id: null, delivered: false, ...extra });

  it('keeps the newest 5, updates by key, and never hands out the key, tab or document id', () => {
    let log = [];
    for (let i = 0; i < 7; i++) log = addEntry(log, entry(`k${i}`));
    assert.equal(log.length, DECISION_LOG_SIZE);
    assert.deepEqual(log.map((e) => e.key), ['k6', 'k5', 'k4', 'k3', 'k2']);
    log = updateEntry(log, 'k4', { status: 'saved', id: 'doc' });
    assert.equal(log.find((e) => e.key === 'k4').status, 'saved');
    assert.deepEqual(publicEntry(log[2]), { at: 1000, kind: 'saved', status: 'saved', reason: null });
  });

  it("a tab's missed statuses: finished, not yet shown, recent, decisions only", () => {
    const now = 10 * 60 * 1000;
    const log = [
      entry('a', { status: 'saved', at: now - 5000 }),
      entry('b', { status: 'saved', at: now - 5000, delivered: true }),
      entry('c', { status: 'pending', at: now - 5000 }),
      entry('d', { status: 'saved', at: now - 5000, tabId: 8 }),
      entry('e', { status: 'not-saved', reason: 'rules', at: now - 3 * 60 * 1000 }),
      entry('f', { kind: 'skipped', status: 'skipped', reason: 'no-total', at: now - 5000 }),
    ];
    assert.deepEqual(undeliveredFor(log, 7, now).map((e) => e.key), ['a']);
    // Buy anyway, shown on the checkout, then Place order: the confirmation page shows it once more.
    const bought = [entry('g', { kind: 'continued', status: 'saved', at: now - 5000, delivered: true })];
    assert.deepEqual(undeliveredFor(bought, 7, now).map((e) => e.key), ['g']);
    assert.deepEqual(undeliveredFor([{ ...bought[0], repeated: true }], 7, now), []);
    assert.deepEqual(undeliveredFor(bought, 7, now + 60_000), []);
  });

  it('entries from the background are checked', () => {
    assert.deepEqual(parseEntry({ at: 5, kind: 'continued', status: 'not-saved', reason: 'signed-out', extra: 'x' }), { at: 5, kind: 'continued', status: 'not-saved', reason: 'signed-out' });
    for (const bad of [null, { at: -1, kind: 'saved', status: 'saved', reason: null }, { at: 1, kind: 'saved', status: 'done', reason: null }, { at: 1, kind: 'saved', status: 'saved', reason: '<b>' }]) {
      assert.equal(parseEntry(bad), null);
    }
  });
});

describe('what the toast and the popup say', () => {
  it('Saved ✓, Not saved: <reason>, Skipped: <reason>', () => {
    assert.equal(statusText({ status: 'saved', reason: null }), 'Saved ✓');
    assert.equal(statusText({ status: 'not-saved', reason: 'signed-out' }), 'Not saved: signed out');
    assert.equal(statusText({ status: 'not-saved', reason: 'checks' }), 'Not saved: rejected by checks');
    assert.equal(statusText({ status: 'not-saved', reason: 'rules' }), 'Not saved: Firestore rules refused it');
    assert.equal(statusText({ status: 'pending', reason: 'timeout' }), "Not saved yet: Firestore didn't answer in time (still trying)");
    assert.equal(statusText({ status: 'pending', reason: null }), 'Saving…');
    assert.equal(statusText({ status: 'skipped', reason: 'no-total' }), "Skipped: couldn't read the order total");
  });
});
