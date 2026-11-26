import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  candidateFromText,
  enabledSitePageType,
  genericPageType,
  isCheckoutLabel,
  parseShopifyCart,
  shopifyPageType,
  verifyPickedTotal,
} from './adapters.js';

const u = (path, host = 'shop.example.com') => new URL(`https://${host}${path}`);

describe('Shopify page types', () => {
  it('finds the cart, products, and the payment step (where TradeOff does not run)', () => {
    assert.equal(shopifyPageType(u('/cart')), 'checkout');
    assert.equal(shopifyPageType(u('/cart/')), 'checkout');
    assert.equal(shopifyPageType(u('/en-ca/cart')), 'checkout', 'Markets locale prefix');
    assert.equal(shopifyPageType(u('/products/aurora-earbuds')), 'product');
    assert.equal(shopifyPageType(u('/collections/audio/products/aurora-earbuds')), 'product');
    assert.equal(shopifyPageType(u('/checkouts/cn/Z2NwLXVz')), 'payment');
    assert.equal(shopifyPageType(u('/12345678/checkouts/abc')), 'payment');
    assert.equal(shopifyPageType(u('/checkout')), 'payment');
    assert.equal(shopifyPageType(u('/', 'checkout.shop.example.com')), 'payment');
    assert.equal(shopifyPageType(u('/cart/add')), 'other');
    assert.equal(shopifyPageType(u('/')), 'other');
  });

  it('the background never records a payment page as checkout', () => {
    assert.equal(enabledSitePageType(u('/checkouts/cn/abc')), 'other');
    assert.equal(enabledSitePageType(u('/cart')), 'checkout');
    assert.equal(enabledSitePageType(u('/basket')), 'checkout');
    assert.equal(enabledSitePageType(u('/p/12345')), 'product');
  });

  it('generic stores: carts, baskets and checkouts', () => {
    for (const p of ['/cart', '/basket', '/bag', '/shopping-cart', '/checkout', '/checkout/review', '/cart.html']) assert.equal(genericPageType(u(p)), 'checkout', p);
    for (const p of ['/products/x', '/product/x', '/item/1', '/p/1', '/dp/B0X']) assert.equal(genericPageType(u(p)), 'product', p);
    for (const p of ['/', '/search?q=cart', '/blog/cartography']) assert.equal(genericPageType(u(p)), 'other', p);
  });
});

describe('Shopify cart JSON (/cart.js)', () => {
  const cart = (over = {}) => ({
    token: 't', currency: 'USD', total_price: 24999, item_count: 2,
    items: [{ product_title: 'Aurora Wireless Earbuds', title: 'Aurora Wireless Earbuds - Black' }, { product_title: 'Case', title: 'Case' }],
    ...over,
  });

  it('reads the total in dollars and the item names', () => {
    assert.deepEqual(parseShopifyCart(cart()), { total: 249.99, currency: 'USD', item: 'Aurora Wireless Earbuds + 1 more', count: 2 });
    assert.equal(parseShopifyCart(cart({ items: [{ title: 'Only a title' }] })).item, 'Only a title');
  });

  it('gives a reason for carts it cannot use', () => {
    assert.equal(parseShopifyCart(cart({ currency: 'CAD' })).reason, 'non-usd');
    assert.equal(parseShopifyCart(cart({ total_price: 0 })).reason, 'zero-total');
    assert.equal(parseShopifyCart(cart({ total_price: 0, items: [] })).reason, 'empty-cart');
  });

  it('is not fooled by other JSON', () => {
    for (const json of [null, {}, { items: [] }, { items: [], total_price: '249.99' }, { items: 'x', total_price: 1 }, [1, 2]]) {
      assert.equal(parseShopifyCart(json), null, JSON.stringify(json));
    }
  });
});

describe('checkout buttons by their label', () => {
  it('matches checkout and place-order labels', () => {
    for (const t of ['Checkout', 'Check out', 'CHECK OUT', 'Checkout →', ' Proceed to checkout ', 'Continue to secure checkout', 'Place order', 'Place your order', 'Complete purchase', 'Pay now', 'Secure checkout']) {
      assert.equal(isCheckoutLabel(t), true, t);
    }
  });

  it('ignores everything else, including Buy now (it skips the cart)', () => {
    for (const t of ['Buy now', 'Add to cart', 'View cart', 'Checkout with PayPal and save 10% today on your first order', 'Continue shopping', 'Update', '', null]) {
      assert.equal(isCheckoutLabel(t), false, String(t));
    }
  });
});

describe('Gemini Nano total: snippets and checking the answer', () => {
  it('keeps short snippets with a total label and a dollar amount', () => {
    assert.equal(candidateFromText('  Estimated total\n $268.74 USD '), 'Estimated total $268.74 USD');
    assert.equal(candidateFromText('Subtotal (2 items): $249.99'), 'Subtotal (2 items): $249.99');
    assert.equal(candidateFromText('Total savings'), null, 'no amount');
    assert.equal(candidateFromText('$249.99'), null, 'no label');
    assert.equal(candidateFromText(`Total ${'x'.repeat(200)} $1`), null, 'too long');
  });

  const candidates = ['Subtotal $249.99', 'Shipping $5.00', 'Estimated total $1,268.74'];
  const page = 'Your cart Aurora Earbuds Subtotal $249.99 Shipping $5.00 Estimated total $1,268.74 Check out';

  it('accepts an answer only if that exact amount is in a snippet and on the page', () => {
    assert.deepEqual(verifyPickedTotal('$1,268.74', candidates, page), { total: 1268.74, text: '$1,268.74' });
    assert.deepEqual(verifyPickedTotal('The order total is $249.99.', candidates, page), { total: 249.99, text: '$249.99' });
  });

  it('rejects made-up or partial numbers', () => {
    assert.equal(verifyPickedTotal('$268.74', candidates, page), null, 'part of $1,268.74');
    assert.equal(verifyPickedTotal('$999.00', candidates, page), null, 'not on the page');
    assert.equal(verifyPickedTotal('$5.00', ['Subtotal $249.99'], page), null, 'on the page but in no snippet');
    assert.equal(verifyPickedTotal('NONE', candidates, page), null);
    assert.equal(verifyPickedTotal('1268.74', candidates, page), null, 'no $ sign');
    assert.equal(verifyPickedTotal('$1,268.74', candidates, 'Estimated total $1,268.749'), null, 'longer number on the page');
  });
});
