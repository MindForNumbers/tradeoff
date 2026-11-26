import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { domFor } from '../../test/dom.mjs';

// "Shown" means the overlay page loaded (its ready message, from our frame) and the frame is
// still on the page. Opening a frame, or detecting a cart or a checkout, is not "shown":
// content.js records the last-chance and cart memory only from onShown.

const EXTENSION = 'chrome-extension://test';

async function setUp() {
  const window = domFor('<!doctype html><html><body><p>Store</p></body></html>', 'https://www.allbirds.com/checkouts/cn/abc123/en-us');
  globalThis.window = window;
  globalThis.document = window.document;
  globalThis.location = window.location;
  globalThis.HTMLElement = window.HTMLElement;
  globalThis.chrome = { runtime: { getURL: (p) => `${EXTENSION}/${p}` } };
  const { createOverlay, FRAME_ID } = await import('./overlay.js');
  const { MSG_READY } = await import('./messages.js');
  const shown = [];
  const overlay = createOverlay({ onDecision: () => {} });
  const frame = () => window.document.getElementById(FRAME_ID);
  const ready = ({ source = frame()?.contentWindow, origin = EXTENSION } = {}) =>
    window.dispatchEvent(new window.MessageEvent('message', { data: { type: MSG_READY }, origin, source }));
  return { window, overlay, frame, ready, shown, onShown: () => shown.push('shown') };
}

describe('the overlay counts as shown only once it is on screen', () => {
  it('opening the frame is not "shown"; the overlay page’s ready message is', async () => {
    const { overlay, ready, shown, onShown } = await setUp();
    assert.equal(overlay.open({ total: 597.68, store: 'allbirds.com', item: 'Tree Runner', arrivedVia: '', onShown }), true);
    assert.deepEqual(shown, [], 'nothing recorded when the frame is only added');
    ready();
    assert.deepEqual(shown, ['shown']);
    ready();
    assert.deepEqual(shown, ['shown'], 'once');
    overlay.close();
  });

  it('a ready message from anywhere else (the store page, another origin) does not count', async () => {
    const { window, overlay, ready, shown, onShown } = await setUp();
    overlay.open({ total: 597.68, store: 'allbirds.com', item: '', arrivedVia: '', onShown });
    ready({ source: window });
    ready({ origin: 'https://www.allbirds.com' });
    assert.deepEqual(shown, []);
    overlay.close();
  });

  it('the overlay never loads (removed after 8 s): never "shown"', async (t) => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const { overlay, frame, shown, onShown } = await setUp();
    overlay.open({ total: 597.68, store: 'allbirds.com', item: '', arrivedVia: '', onShown });
    t.mock.timers.tick(8000);
    assert.equal(frame(), null, 'frame removed');
    assert.deepEqual(shown, []);
  });

  it('the store removes the frame before it loads: never "shown", and not open (a click would not be held)', async () => {
    const { overlay, frame, ready, shown, onShown } = await setUp();
    overlay.open({ total: 597.68, store: 'allbirds.com', item: '', arrivedVia: '', onShown });
    const removed = frame();
    removed.remove();
    assert.equal(overlay.isOpen(), false);
    ready({ source: removed.contentWindow });
    assert.deepEqual(shown, []);
  });

  it('a hidden frame (the store’s CSS) is not "shown"', async () => {
    const { overlay, frame, ready, shown, onShown } = await setUp();
    overlay.open({ total: 597.68, store: 'allbirds.com', item: '', arrivedVia: '', onShown });
    frame().checkVisibility = () => false;
    ready();
    assert.deepEqual(shown, []);
    overlay.close();
  });
});
