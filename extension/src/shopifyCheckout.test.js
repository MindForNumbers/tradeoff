import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixture } from '../../test/dom.mjs';
import {
  CART_OVERLAY_WINDOW_MS,
  checkoutToken,
  parseLastChanceState,
  readCheckoutSummary,
  shouldShowLastChance,
  withCartOverlay,
  withLastChance,
} from './shopifyCheckout.js';

const URL_ = 'https://shop.example.com/checkouts/cn/hWNJa1qW4mACBxXW/en-us?_r=AQAB';
const page = () => fixture('./fixtures/shopify-checkout.html', import.meta.url, URL_);

describe('Shopify checkout page: reading the order summary', () => {
  it('reads the total, the subtotal and the items from the sample checkout', () => {
    const summary = readCheckoutSummary(page().document);
    assert.deepEqual(summary, { total: 112.35, subtotal: 113, item: "Men's Tree Runners + 1 more" });
  });

  it('ignores the Pay now button, the note field and everything typed into the form', () => {
    const window = page();
    // Any attempt to read what was typed would throw here.
    for (const proto of [window.HTMLInputElement.prototype, window.HTMLTextAreaElement.prototype, window.HTMLSelectElement.prototype]) {
      Object.defineProperty(proto, 'value', {
        get() {
          throw new Error('a form field was read');
        },
      });
    }
    const summary = readCheckoutSummary(window.document);
    assert.equal(summary.total, 112.35);
    assert.ok(!JSON.stringify(summary).includes('shopper'), 'no contact details');
    assert.ok(!JSON.stringify(summary).includes('Market St'), 'no address');
  });

  it('no summary yet (the page is still rendering): no total', () => {
    const window = page();
    window.document.querySelector('aside').remove();
    assert.deepEqual(readCheckoutSummary(window.document), { total: null, reason: 'no-total-element' });
  });

  it('another currency: no total (USD only)', () => {
    const window = page();
    const cell = [...window.document.querySelectorAll('[role="rowheader"]')].find((h) => h.textContent.trim() === 'Total').nextElementSibling;
    cell.textContent = 'CAD $152.10';
    assert.deepEqual(readCheckoutSummary(window.document), { total: null, reason: 'non-usd' });
  });

  it('the older checkout layout (amount due in cents)', () => {
    const window = page();
    window.document.querySelector('aside').innerHTML =
      '<span class="payment-due__price" data-checkout-payment-due-target="24999">$249.99</span><span class="product__description__name">Aurora Earbuds</span>';
    assert.deepEqual(readCheckoutSummary(window.document), { total: 249.99, subtotal: null, item: 'Aurora Earbuds' });
  });

  it('the checkout id comes from the URL', () => {
    assert.equal(checkoutToken(new URL(URL_)), 'hWNJa1qW4mACBxXW');
    assert.equal(checkoutToken(new URL('https://s.example.com/123456/checkouts/c/abcdef123456/information')), 'abcdef123456');
  });
});

describe('last chance: once per checkout, not right after the cart', () => {
  const host = 'shop.example.com';
  const now = 1_800_000_000_000;
  const at = (ms) => now - ms;

  it('shows on a new checkout', () => {
    assert.deepEqual(shouldShowLastChance(undefined, { host, token: 't1', total: 112.35, subtotal: 113, now }), { show: true });
  });

  it('only once per checkout (for the same amount)', () => {
    const state = withLastChance(undefined, { host, token: 't1', total: 112.35, now: at(60_000) });
    assert.equal(shouldShowLastChance(state, { host, token: 't1', total: 112.35, now }).show, false);
    assert.equal(shouldShowLastChance(state, { host, token: 't2', total: 112.35, now }).show, true, 'a new checkout');
    assert.equal(shouldShowLastChance(state, { host, token: 't1', total: 597.68, now }).show, true, 'same checkout id, different cart');
  });

  it('nothing is recorded until the overlay was shown: detecting a cart or a checkout writes nothing', () => {
    // The only writers are withCartOverlay / withLastChance, which content.js calls from the
    // overlay's onShown (overlay.dom.test.js checks when that fires). Reading never writes.
    const state = parseLastChanceState(undefined, now);
    shouldShowLastChance(state, { host, token: 't1', total: 597.68, now });
    assert.deepEqual(state, { cart: [], checkouts: {} });
    assert.equal(shouldShowLastChance(state, { host, token: 't1', total: 597.68, now }).show, true);
  });

  it('skipped if the overlay appeared at the cart for the same total (or the subtotal) within 10 minutes', () => {
    const sameTotal = withCartOverlay(undefined, { host, total: 112.35, now: at(9 * 60_000) });
    const verdict = shouldShowLastChance(sameTotal, { host, token: 't1', total: 112.35, subtotal: 113, now });
    assert.equal(verdict.show, false);
    assert.match(verdict.reason, /already appeared at the cart for this amount 9 min ago/);

    const sameSubtotal = withCartOverlay(undefined, { host, total: 113, now: at(60_000) });
    assert.equal(shouldShowLastChance(sameSubtotal, { host, token: 't1', total: 112.35, subtotal: 113, now }).show, false);
  });

  it('shown if the cart overlay was longer ago, for another amount, or on another store', () => {
    const old = withCartOverlay(undefined, { host, total: 112.35, now: at(CART_OVERLAY_WINDOW_MS + 1000) });
    assert.equal(shouldShowLastChance(old, { host, token: 't1', total: 112.35, now }).show, true);
    const other = withCartOverlay(undefined, { host, total: 98, now: at(60_000) });
    assert.equal(shouldShowLastChance(other, { host, token: 't1', total: 112.35, subtotal: 113, now }).show, true);
    const elsewhere = withCartOverlay(undefined, { host: 'other.example.com', total: 112.35, now: at(60_000) });
    assert.equal(shouldShowLastChance(elsewhere, { host, token: 't1', total: 112.35, now }).show, true);
  });

  it('stored state is validated and pruned', () => {
    const junk = { cart: [{ host: 'x y', total: 5, at: now }, { host, total: -1, at: now }, { host, total: 5, at: 'soon' }, null], checkouts: { a: 'x', b: now + 1 } };
    assert.deepEqual(parseLastChanceState(junk, now), { cart: [], checkouts: {} });
    assert.deepEqual(parseLastChanceState('nope', now), { cart: [], checkouts: {} });
    let state;
    for (let i = 0; i < 80; i += 1) state = withLastChance(state, { host, token: `t${i}`, total: 10, now: now - 80 + i });
    assert.equal(Object.keys(state.checkouts).length, 50);
    assert.ok(state.checkouts[`${host}/t79@10.00`] && !state.checkouts[`${host}/t0@10.00`], 'oldest dropped');
  });
});
