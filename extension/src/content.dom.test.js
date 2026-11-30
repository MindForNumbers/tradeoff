import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { installBrowser, until } from '../../test/browserGlobals.mjs';

/*
 * The content script's hold-and-release of the checkout click, on the real demo checkout page
 * (public/demo-store/checkout.html) in jsdom, with the real content.js and overlay relay:
 *   - before a choice, "Place your order" is held (the store's own handler never runs) and the
 *     overlay opens;
 *   - after "Buy anyway", the same checkout goes straight through;
 *   - after "Wait 24 hours", place-order is held again (the overlay reopens);
 *   - with TradeOff paused on the site (popup), place-order goes straight through, no overlay;
 *   - with no readable total, the click goes through.
 * Each test loads a fresh copy of content.js (a new module URL) on a fresh page.
 */

const ID = 'kcegoipihmgmfdcpflnlbafjcbgbkgnm';
const ORIGIN = `chrome-extension://${ID}`;
const PAGE = 'http://localhost:5173/demo-store/checkout.html';
const CHECKOUT_HTML = readFileSync(new URL('../../public/demo-store/checkout.html', import.meta.url), 'utf8');

let runtime = null; // the current copy's chrome.runtime, switched off after each test
const logged = []; // everything the content script logged (console.info / console.warn)
const realConsole = { info: console.info, warn: console.warn };
console.info = (...a) => logged.push(a);
console.warn = (...a) => logged.push(a);

async function loadCheckout({ html = CHECKOUT_HTML, paused = false } = {}) {
  const window = installBrowser(html, PAGE);
  const local = paused ? { pausedSites: { 'localhost:5173': true } } : {};
  const sent = [];
  const listeners = []; // chrome.runtime.onMessage: the background's messages to this tab
  runtime = {
    id: ID,
    getURL: (p) => `${ORIGIN}/${p}`,
    sendMessage: async (message) => {
      sent.push(message);
      return { ok: true, result: null };
    },
    onMessage: { addListener: (fn) => listeners.push(fn), removeListener: () => {} },
  };
  globalThis.chrome = {
    runtime,
    storage: {
      local: { get: async (k) => ({ [k]: local[k] }), set: async (o) => Object.assign(local, o) },
      onChanged: { addListener: () => {}, removeListener: () => {} },
    },
  };
  // The store's own handler for its button: counts the clicks that reach the page.
  const button = window.document.getElementById('place-order');
  const reached = [];
  button.addEventListener('click', () => reached.push('store handler'));
  await import(`./content.js?page=${Math.random()}`);
  await new Promise((r) => setTimeout(r, 50)); // readPaused, then the first route
  const fromBackground = (message) => listeners.forEach((fn) => fn(message, { id: ID }));
  return { window, button, reached, sent, fromBackground };
}

const frameOf = (window) => window.document.querySelector('iframe');

/** The overlay page's messages (from our frame, our origin), as overlay.html sends them. */
function fromOverlay(window, data) {
  const frame = frameOf(window);
  window.dispatchEvent(new window.MessageEvent('message', { data, origin: ORIGIN, source: frame.contentWindow }));
}

function press(window, button) {
  const event = new window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  button.dispatchEvent(event);
  return event;
}

afterEach(async () => {
  // The extension "goes away": this copy notices at its next check and stops its timers.
  if (runtime) runtime.id = undefined;
  await new Promise((r) => setTimeout(r, 2100));
});

describe('content.js holds the checkout click until a choice, then releases it', () => {
  it('the overlay opens on the checkout page; place-order is held while it is up', async () => {
    const { window, button, reached } = await loadCheckout();
    await until(() => frameOf(window), 2000, 'the overlay');
    assert.match(frameOf(window).src, /^chrome-extension:\/\/[a-z]+\/overlay\.html\?/);
    assert.match(frameOf(window).src, /total=249\.99/);
    assert.match(frameOf(window).src, /[?&]theme=(system|light|dark)(&|$)/, "the user's light / dark setting, so it paints in it at once");
    fromOverlay(window, { type: 'tradeoff:ready' });
    const event = press(window, button);
    assert.equal(event.defaultPrevented, true, 'held');
    assert.deepEqual(reached, [], 'the store’s handler never ran');
  });

  it('after "Buy anyway": the overlay closes and the same checkout goes straight through', async () => {
    const { window, button, reached } = await loadCheckout();
    await until(() => frameOf(window), 2000, 'the overlay');
    fromOverlay(window, { type: 'tradeoff:ready' });
    fromOverlay(window, { type: 'tradeoff:decision', decision: 'buy' });
    assert.equal(frameOf(window), null, 'closed');
    const event = press(window, button);
    assert.equal(event.defaultPrevented, false, 'released');
    assert.deepEqual(reached, ['store handler']);
    assert.equal(frameOf(window), null, 'no second overlay');
  });

  it('after "Wait 24 hours": place-order is held again and the overlay reopens', async () => {
    const { window, button, reached, sent } = await loadCheckout();
    await until(() => frameOf(window), 2000, 'the overlay');
    fromOverlay(window, { type: 'tradeoff:ready' });
    fromOverlay(window, { type: 'tradeoff:decision', decision: 'save', goalName: 'Stocks' });
    assert.equal(frameOf(window), null, 'closed');
    assert.ok(sent.some((m) => m.type === 'tradeoff:signal' && m.signal === 'saved'), 'the save is remembered on this device');
    const event = press(window, button);
    assert.equal(event.defaultPrevented, true, 'held again');
    assert.deepEqual(reached, []);
    assert.ok(frameOf(window), 'the overlay reopened');
  });

  it('Buy anyway, Place order, then Back: the restored checkout asks again (the decisions were being lost)', async () => {
    const { window, button, reached } = await loadCheckout();
    await until(() => frameOf(window), 2000, 'the overlay');
    fromOverlay(window, { type: 'tradeoff:ready' });
    fromOverlay(window, { type: 'tradeoff:decision', decision: 'buy' });
    assert.equal(press(window, button).defaultPrevented, false, 'Place order goes through after Buy anyway');
    // The confirmation page, then Back: Chrome restores this page from its back/forward cache,
    // this script's memory and all. A plain pageshow (the first load) changes nothing.
    window.dispatchEvent(new window.Event('pageshow'));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(frameOf(window), null);
    const restored = new window.Event('pageshow');
    Object.defineProperty(restored, 'persisted', { value: true });
    window.dispatchEvent(restored);
    await until(() => frameOf(window), 2000, 'the overlay, opened again by itself');
    fromOverlay(window, { type: 'tradeoff:ready' });
    const event = press(window, button);
    assert.equal(event.defaultPrevented, true, 'held: this checkout gets its own decision');
    assert.deepEqual(reached, ['store handler'], 'only the first Place order reached the store');
  });

  it('the toast says "Saving…" at the choice, then what the background reports', async () => {
    const { window, fromBackground } = await loadCheckout();
    await until(() => frameOf(window), 2000, 'the overlay');
    fromOverlay(window, { type: 'tradeoff:ready' });
    const start = logged.length;
    fromOverlay(window, { type: 'tradeoff:decision', decision: 'buy', sent: true });
    assert.ok(window.document.getElementById('tradeoff-toast-host'), 'a toast at once');
    fromBackground({ type: 'tradeoff:decision-status', entry: { at: Date.now(), kind: 'continued', status: 'not-saved', reason: 'rules' } });
    fromBackground({ type: 'tradeoff:decision-status', entry: { at: Date.now(), kind: 'continued', status: 'weird', reason: '<b>x</b>' } }); // ignored
    const lines = logged.slice(start).map((a) => String(a[0]));
    assert.deepEqual(lines.filter((l) => l.includes('decision status')), ['[TradeOff] decision status: not-saved (rules)']);
    assert.ok(window.document.getElementById('tradeoff-toast-host'), 'the toast now says why');
  });

  it('a Place order click that goes through without the overlay says so, and tells the popup', async () => {
    const html = CHECKOUT_HTML.replace(/\$\d[\d,]*\.\d\d/g, '—');
    const { window, button, sent } = await loadCheckout({ html });
    await new Promise((r) => setTimeout(r, 300));
    press(window, button);
    assert.ok(window.document.getElementById('tradeoff-toast-host'), '"TradeOff skipped this checkout"');
    assert.ok(sent.some((m) => m.type === 'tradeoff:checkout-skipped' && m.reason === 'no-total'));
  });

  it('messages from anything but our overlay frame are ignored (the page can’t release the click)', async () => {
    const { window, button, reached } = await loadCheckout();
    await until(() => frameOf(window), 2000, 'the overlay');
    // The store page posts a fake "buy": wrong source, then wrong origin.
    window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'tradeoff:decision', decision: 'buy' }, origin: ORIGIN, source: window }));
    window.dispatchEvent(new window.MessageEvent('message', { data: { type: 'tradeoff:decision', decision: 'buy' }, origin: 'http://localhost:5173', source: frameOf(window).contentWindow }));
    assert.ok(frameOf(window), 'still open');
    const event = press(window, button);
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(reached, []);
  });

  it('paused on this site (toolbar popup): no overlay, and place-order goes straight through', async () => {
    const { window, button, reached } = await loadCheckout({ paused: true });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(frameOf(window), null);
    const event = press(window, button);
    assert.equal(event.defaultPrevented, false);
    assert.deepEqual(reached, ['store handler']);
  });

  it('no readable total: the click goes through untouched', async () => {
    const html = CHECKOUT_HTML.replace(/\$\d[\d,]*\.\d\d/g, '—');
    const { window, button, reached } = await loadCheckout({ html });
    await new Promise((r) => setTimeout(r, 300));
    assert.equal(frameOf(window), null);
    const event = press(window, button);
    assert.equal(event.defaultPrevented, false);
    assert.deepEqual(reached, ['store handler']);
  });

  it('outside dev builds, no log line carries a total, an amount or a page address', () => {
    assert.ok(logged.length > 5, 'the content script logged as usual');
    const text = logged.map((args) => args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')).join('\n');
    assert.match(text, /place order \(click\) intercepted/);
    assert.match(text, /detection failed/);
    assert.doesNotMatch(text, /249\.99|\$\d/, 'no totals');
    assert.doesNotMatch(text, /https?:\/\//, 'no URLs');
    Object.assign(console, realConsole);
  });
});
