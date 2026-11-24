import process from 'node:process';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UPDATED_NOTICE, createStaleGate, guard, isContextInvalidated } from './stale.js';

const invalidated = () => new Error('Extension context invalidated.');

describe('isContextInvalidated', () => {
  it('spots Chrome’s error, however it arrives', () => {
    assert.equal(isContextInvalidated(invalidated()), true);
    assert.equal(isContextInvalidated('Uncaught Error: Extension context invalidated.'), true);
    assert.equal(isContextInvalidated(new Error('Could not establish connection. Receiving end does not exist.')), false);
    assert.equal(isContextInvalidated(null), false);
  });
});

describe('guard (an old content script never throws uncaught)', () => {
  const setup = () => {
    const calls = { stale: 0, warn: 0 };
    const log = { warn: () => (calls.warn += 1) };
    const wrap = (fn) => guard(fn, { onStale: () => (calls.stale += 1), log });
    return { calls, wrap };
  };

  it('turns "Extension context invalidated" into a clean stop', () => {
    const { calls, wrap } = setup();
    assert.doesNotThrow(() => wrap(() => { throw invalidated(); })());
    assert.deepEqual(calls, { stale: 1, warn: 0 });
  });

  it('logs other errors as warnings without throwing', () => {
    const { calls, wrap } = setup();
    assert.doesNotThrow(() => wrap(() => { throw new TypeError('x is undefined'); })());
    assert.deepEqual(calls, { stale: 0, warn: 1 });
  });

  it('covers async handlers too', async () => {
    const { calls, wrap } = setup();
    let unhandled = 0;
    const onUnhandled = () => (unhandled += 1);
    process.on('unhandledRejection', onUnhandled);
    wrap(async () => { throw invalidated(); })();
    await new Promise((r) => setTimeout(r, 10));
    process.off('unhandledRejection', onUnhandled);
    assert.equal(calls.stale, 1);
    assert.equal(unhandled, 0, 'no unhandled rejection');
  });

  it('passes arguments, this and return values through', () => {
    const { wrap } = setup();
    const obj = { n: 2, f: wrap(function f(x) { return this.n * x; }) };
    assert.equal(obj.f(21), 42);
  });
});

describe('the stale place-order gate', () => {
  it('shows the notice once, then lets place-order through', () => {
    const gate = createStaleGate();
    assert.equal(gate.onPlaceOrder(), 'notice');
    assert.equal(gate.onPlaceOrder(), 'allow');
    assert.equal(gate.onPlaceOrder(), 'allow');
    assert.equal(UPDATED_NOTICE.title, 'TradeOff was updated. Refresh this page.');
  });
});
