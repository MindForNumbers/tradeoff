import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { domFor, fixture } from '../../test/dom.mjs';
import { adapterFor, genericPageType, shopifyPageType } from './adapters.js';
import { checkConfirmDecision, checkOrderConfirmed, RECORDED_DECISIONS } from './messages.js';
import { readConfirmationTotal } from './orderPage.js';
import { findStore, storeNameFor } from './stores.js';

const u = (s) => new URL(s);

describe('order confirmation pages: page types', () => {
  it('Shopify: thank-you and order status pages; not the payment step or the account’s order history', () => {
    assert.equal(shopifyPageType(u('https://www.allbirds.com/checkouts/cn/hWNJa36b/en-us/thank-you')), 'confirmation');
    assert.equal(shopifyPageType(u('https://shop.example.com/checkouts/c/abc123/thank_you')), 'confirmation');
    assert.equal(shopifyPageType(u('https://shop.example.com/11044168/orders/7f3a9c1d2e')), 'confirmation');
    assert.equal(shopifyPageType(u('https://shop.example.com/orders/7f3a9c1d2e')), 'confirmation');
    assert.equal(shopifyPageType(u('https://shop.example.com/checkouts/cn/abc123/en-us')), 'payment');
    assert.notEqual(shopifyPageType(u('https://shop.example.com/account/orders/123')), 'confirmation');
    assert.equal(genericPageType(u('https://shop.example.com/checkouts/cn/abc/thank-you')), 'confirmation');
  });

  it('Amazon and the demo store', () => {
    const amazon = findStore(u('https://www.amazon.com/gp/buy/thankyou/handlers/display.html?purchaseId=1'));
    assert.equal(amazon.pageType(u('https://www.amazon.com/gp/buy/thankyou/handlers/display.html?purchaseId=1')), 'confirmation');
    assert.equal(amazon.pageType(u('https://www.amazon.com/checkout/p/p-123/thankyou')), 'confirmation');
    assert.equal(amazon.pageType(u('https://www.amazon.com/gp/buy/spc/handlers/display.html')), 'checkout');
    const demo = u('http://localhost:5173/demo-store/confirmation.html?total=249.99');
    assert.equal(findStore(demo).pageType(demo), 'confirmation');
  });

  it('the store name decisions are recorded under', () => {
    assert.equal(storeNameFor(u('http://localhost:5173/demo-store/confirmation.html')), 'Northwind Supply (demo)');
    assert.equal(storeNameFor(u('https://www.amazon.com/gp/buy/thankyou/x')), 'amazon.com');
    assert.equal(storeNameFor(u('https://www.allbirds.com/checkouts/cn/x/thank-you')), 'allbirds.com');
    assert.equal(storeNameFor(u('http://localhost:5173/dashboard')), null);
  });
});

describe('order confirmation pages: only the order total is read', () => {
  it('the demo store’s confirmation page (real file)', () => {
    const html = readFileSync(new URL('../../public/demo-store/confirmation.html', import.meta.url), 'utf8');
    const window = domFor(html, 'http://localhost:5173/demo-store/confirmation.html');
    const store = { ...findStore(u(window.location.href)), kind: 'builtin' };
    assert.deepEqual(readConfirmationTotal(window.document, store), { total: 249.99 });
  });

  it('a Shopify thank-you page: total from the order summary, nothing else (no order number, email, address)', () => {
    const window = fixture('./fixtures/shopify-checkout.html', import.meta.url, 'https://shop.example.com/checkouts/cn/abc/thank-you');
    window.document.querySelector('main').innerHTML =
      '<h2>Thank you, Sam!</h2><p>Confirmation #K7Q2XP9</p><p>shopper@example.com</p><address>1 Market St</address><p>Visa ending in 4242</p>';
    const store = adapterFor(window.document, u(window.location.href));
    const result = readConfirmationTotal(window.document, store);
    assert.deepEqual(result, { total: 112.35 });
    assert.deepEqual(Object.keys(result), ['total']);
  });

  it('another store’s page with "Order total"', () => {
    const window = domFor('<main><p>Order #1001 · you@example.com</p><div><span>Subtotal</span> <span>$90.00</span></div><div><span>Order total</span> <span>$97.20</span></div></main>', 'https://shop.example.com/checkouts/cn/x/thank-you');
    const store = adapterFor(window.document, u(window.location.href));
    assert.deepEqual(readConfirmationTotal(window.document, store), { total: 97.2 });
  });

  it('no total on the page: null, with a reason (never a guess)', () => {
    const window = domFor('<main><p>Order placed, thanks!</p><p>Order #112-3344556-7788990</p></main>', 'https://www.amazon.com/gp/buy/thankyou/handlers/display.html');
    const store = { ...findStore(u(window.location.href)), kind: 'builtin' };
    const result = readConfirmationTotal(window.document, store);
    assert.equal(result.total, null);
  });
});

describe('order confirmation messages', () => {
  it('Ignore & Buy is recorded as continued; saved stays', () => {
    assert.deepEqual(RECORDED_DECISIONS, ['saved', 'continued']);
  });

  it('only the order total (or null) travels; nothing else is accepted', () => {
    assert.deepEqual(checkOrderConfirmed({ type: 'tradeoff:order-confirmed', total: 97.2 }), { ok: true, value: { total: 97.2 } });
    assert.deepEqual(checkOrderConfirmed({ type: 'tradeoff:order-confirmed', total: null }), { ok: true, value: { total: null } });
    for (const extra of ['orderNumber', 'email', 'address', 'payment', 'store']) {
      const r = checkOrderConfirmed({ type: 'tradeoff:order-confirmed', total: 10, [extra]: 'x' });
      assert.equal(r.ok, false, extra);
      assert.equal(r.field, extra);
    }
    assert.equal(checkOrderConfirmed({ type: 'tradeoff:order-confirmed', total: '97.20' }).field, 'total');
    assert.equal(checkOrderConfirmed({ type: 'tradeoff:order-confirmed', total: -1 }).field, 'total');
    assert.equal(checkOrderConfirmed({ type: 'tradeoff:order-confirmed' }).field, 'total');
  });

  it('the offscreen request: store name and total', () => {
    assert.equal(checkConfirmDecision({ store: 'allbirds.com', total: 10 }).ok, true);
    assert.equal(checkConfirmDecision({ store: '', total: 10 }).field, 'store');
    assert.equal(checkConfirmDecision({ store: 'a', total: 'x' }).field, 'total');
  });
});
