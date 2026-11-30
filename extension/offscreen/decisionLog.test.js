import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkDecisionLost } from '../src/messages.js';
import { followQueuedWrite, lostDecisionLine, reportLostDecision, writeErrorCode } from './decisionLog.js';
import { writeWithOneRetry } from './retry.js';

// Every decision that doesn't reach Firestore is logged in the offscreen console with its reason.

const firestoreError = (code) => Object.assign(new Error(`Missing or insufficient permissions. ${'S3CRET'}`), { code, name: 'FirebaseError' });

describe('lost decision lines', () => {
  it('say where and why, in one line', () => {
    assert.equal(lostDecisionLine('Firestore', 'refused after 2 attempts (permission-denied, saved)'), '[TradeOff engine] decision lost (Firestore): refused after 2 attempts (permission-denied, saved)');
    const logged = [];
    reportLostDecision('offscreen', 'signed out in the extension (continued)', { log: (...a) => logged.push(a) });
    assert.deepEqual(logged, [['[TradeOff engine] decision lost (offscreen): signed out in the extension (continued)']]);
  });

  it("a Firestore error is named by its code, never its message", () => {
    assert.equal(writeErrorCode(firestoreError('permission-denied')), 'permission-denied');
    assert.equal(writeErrorCode(new TypeError('x')), 'TypeError');
    assert.equal(writeErrorCode(undefined), 'unknown error');
  });
});

describe('a write that timed out is followed to the end', () => {
  it('the timeout hands back the write that is still waiting', async () => {
    let finish;
    const result = await writeWithOneRetry(() => new Promise((r) => { finish = r; }), { timeoutMs: 20 });
    assert.equal(result.queued, true);
    assert.equal(result.attempts, 1, 'not retried: the first write is still queued');
    const info = [];
    const ended = followQueuedWrite(result.pending, { id: 'doc1', decision: 'saved' }, { info: (...a) => info.push(a), warn: () => assert.fail('not lost') });
    finish();
    assert.deepEqual(await ended, { saved: true, code: null });
    assert.match(info[0][0], /decision saved late \(saved\)/);
    assert.deepEqual(info[0][1], { id: 'doc1' });
  });

  it('refused later: logged as lost, with the code only', async () => {
    let refuse;
    const result = await writeWithOneRetry(() => new Promise((_, reject) => { refuse = reject; }), { timeoutMs: 20 });
    const warned = [];
    const ended = followQueuedWrite(result.pending, { id: 'doc2', decision: 'continued' }, { info: () => {}, warn: (...a) => warned.push(a) });
    refuse(firestoreError('permission-denied'));
    assert.deepEqual(await ended, { saved: false, code: 'permission-denied' });
    assert.equal(warned[0][0], '[TradeOff engine] decision lost (Firestore): refused after it was queued (permission-denied)');
    assert.doesNotMatch(JSON.stringify(warned), /S3CRET/);
  });

  it('a write refused twice is not queued, and a quick one is saved', async () => {
    const refused = await writeWithOneRetry(() => Promise.reject(firestoreError('permission-denied')), { timeoutMs: 50, retryDelayMs: 1 });
    assert.deepEqual([refused.ok, refused.queued, refused.attempts, refused.error.code], [false, undefined, 2, 'permission-denied']);
    assert.deepEqual(await writeWithOneRetry(async () => {}, { timeoutMs: 50 }), { ok: true, attempts: 1 });
  });
});

describe('tradeoff:decision-lost (background -> offscreen)', () => {
  it('takes a reason only', () => {
    assert.deepEqual(checkDecisionLost({ type: 'tradeoff:decision-lost', target: 'offscreen', reason: 'rejected by the background (amount: …)' }), {
      ok: true,
      value: { reason: 'rejected by the background (amount: …)' },
    });
    assert.equal(checkDecisionLost({ type: 'tradeoff:decision-lost', reason: '' }).field, 'reason');
    assert.equal(checkDecisionLost({ type: 'tradeoff:decision-lost', reason: 'x'.repeat(301) }).field, 'reason');
    assert.equal(checkDecisionLost({ type: 'tradeoff:decision-lost', reason: 'x', payload: { amount: 1 } }).field, 'payload');
    assert.equal(checkDecisionLost({ type: 'tradeoff:decision', reason: 'x' }).field, 'type');
    assert.equal(checkDecisionLost(null).ok, false);
  });
});
