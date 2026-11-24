import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DETECTION_REASONS, classifyPriceText } from './detect.js';
import { STORES, findStore } from './stores.js';

describe('classifyPriceText (checkout detection)', () => {
  it('reads dollar totals', () => {
    assert.deepEqual(classifyPriceText('Order total: $1,249.50'), { total: 1249.5 });
    assert.deepEqual(classifyPriceText('Subtotal (2 items): $24.99'), { total: 24.99 });
  });

  it('gives a reason when it cannot', () => {
    assert.deepEqual(classifyPriceText('Order total: €49.99'), { total: null, reason: 'non-usd' });
    assert.deepEqual(classifyPriceText('Total CA$49.99'), { total: null, reason: 'non-usd' });
    assert.deepEqual(classifyPriceText('Order total: $0.00'), { total: null, reason: 'zero-total' });
    assert.deepEqual(classifyPriceText('Order total: —'), { total: null, reason: 'unreadable-price' });
    assert.deepEqual(classifyPriceText(null), { total: null, reason: 'unreadable-price' });
  });

  it('explains every reason in the log', () => {
    for (const reason of ['no-total-element', 'unreadable-price', 'non-usd', 'zero-total']) assert.ok(DETECTION_REASONS[reason]);
  });
});

describe('Amazon page types', () => {
  const amazon = STORES.find((s) => s.id === 'amazon');
  const type = (path) => amazon.pageType(new URL(`https://www.amazon.com${path}`));

  it('treats the cart, "Added to cart" and checkout as checkout pages', () => {
    for (const path of ['/gp/cart/view.html?ref_=nav_cart', '/cart', '/cart/smart-wagon?newItems=1', '/gp/aw/c', '/gp/buy/spc/handlers/display.html', '/checkout/p/p-106-1234/spc'])
      assert.equal(type(path), 'checkout', path);
  });

  it('finds product pages and ignores the rest', () => {
    for (const path of ['/dp/B0TEST', '/Aurora-Earbuds/dp/B0TEST', '/gp/product/B0TEST', '/gp/aw/d/B0TEST']) assert.equal(type(path), 'product', path);
    for (const path of ['/', '/s?k=earbuds', '/cartoons', '/gp/help/customer']) assert.equal(type(path), 'unknown', path);
  });

  it('only matches www.amazon.com', () => {
    assert.equal(findStore(new URL('https://www.amazon.com/cart'))?.id, 'amazon');
    assert.equal(findStore(new URL('https://www.amazon.co.uk/cart')), null);
    assert.equal(findStore(new URL('https://amazon.com.evil.example/cart')), null);
  });

  it('has the place-order and total selectors for both the cart and checkout', () => {
    assert.ok(amazon.placeOrderSelectors.includes('input[name="proceedToRetailCheckout"]'));
    assert.ok(amazon.placeOrderSelectors.includes('input[name="placeYourOrder1"]'));
    assert.ok(amazon.totalSelectors.some((s) => s.includes('sc-subtotal-amount')));
    assert.ok(amazon.totalSelectors.some((s) => s.includes('grand-total-price')));
  });
});
