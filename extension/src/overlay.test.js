import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// A minimal stand-in DOM and chrome, enough for createOverlay().open().
function fakeEnvironment() {
  const appended = [];
  const makeElement = (tag) => {
    const attrs = {};
    return {
      tagName: tag.toUpperCase(),
      attrs,
      style: {},
      title: '',
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] ?? null,
      addEventListener: () => {},
      remove: () => {},
      focus: () => {},
    };
  };
  globalThis.chrome = { runtime: { getURL: (p) => `chrome-extension://test/${p}` } };
  globalThis.window = { addEventListener: () => {}, removeEventListener: () => {} };
  globalThis.location = { origin: 'https://www.amazon.com' };
  globalThis.HTMLElement = class {};
  globalThis.document = {
    createElement: makeElement,
    getElementById: () => null,
    activeElement: null,
    documentElement: { style: {}, append: (el) => appended.push(el) },
  };
  return appended;
}

describe('the overlay frame', () => {
  it('is named for screen readers with aria-label, and has no title (no hover tooltip)', async () => {
    const appended = fakeEnvironment();
    const { createOverlay, FRAME_LABEL } = await import('./overlay.js');
    const overlay = createOverlay({ onDecision: () => {} });
    assert.equal(overlay.open({ total: 249.99, store: 'demo', item: 'Earbuds', arrivedVia: '' }), true);
    const frame = appended[0];
    assert.equal(frame.tagName, 'IFRAME');
    assert.equal(frame.getAttribute('aria-label'), FRAME_LABEL);
    assert.equal(FRAME_LABEL, 'TradeOff: before you buy');
    assert.equal(frame.getAttribute('title'), null, 'no title attribute');
    assert.equal(frame.title, '', 'no title property either');
    overlay.close();
  });
});
