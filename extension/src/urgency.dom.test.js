import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { domFor, fixture } from '../../test/dom.mjs';
import { classifyUrgencyText, findUrgency } from './urgency.js';

const demo = (page) => fixture(`../../public/demo-store/${page}`, import.meta.url, `https://opportunity-cost-fe9d6.web.app/demo-store/${page}`);
const kinds = (found) => found.map((f) => f.kind);

describe('urgency messaging: pattern checks', () => {
  it('the demo product page: timer, low stock, other shoppers’ carts and the pre-checked subscription', () => {
    const found = findUrgency(demo('product.html').document, { pageType: 'product', firstSeen: new WeakMap() });
    assert.deepEqual(kinds(found), ['countdown', 'low-stock', 'social-proof', 'pre-checked']);
    assert.deepEqual(found.map((f) => f.text), [
      'Deal ends in 14:59',
      'Only 3 left in stock',
      '14 people have this in their cart',
      'Subscribe & save 5%: new ear tips delivered every 3 months',
    ]);
  });

  it('the demo checkout page: the reservation timer and the pre-checked box (counted in the overlay)', () => {
    const found = findUrgency(demo('checkout.html').document, { pageType: 'checkout' });
    assert.deepEqual(kinds(found), ['countdown', 'pre-checked']);
  });

  it('a ticking timer stays one finding (the key ignores digits)', () => {
    const window = demo('product.html');
    const before = findUrgency(window.document, { pageType: 'product' })[0].key;
    window.document.querySelector('[data-countdown]').textContent = '9:07';
    assert.equal(findUrgency(window.document, { pageType: 'product' })[0].key, before);
  });

  it('ordinary text is not urgency messaging', () => {
    for (const text of ['In stock', 'Delivery by 10:30 AM', 'Order total $249.99', 'Free delivery in 2 days', 'Opens 9:00 to 17:00 daily', 'Add to cart', 'Sale', '4.4 · 1,812 ratings', 'Subtotal (2 items)']) {
      assert.equal(classifyUrgencyText(text), null, text);
    }
    for (const [text, kind] of [
      ['Only 2 left in stock - order soon.', 'low-stock'],
      ['Order within 3 hrs 12 mins', 'countdown'],
      ['Offer ends 02h 15m 09s', 'countdown'],
      ['Sale ends tonight', 'deal-ending'],
      ['Limited-time deal', 'deal-ending'],
      ['In 37 carts', 'social-proof'],
      ['1,200 bought in past month', 'social-proof'],
      ['Selling fast!', 'low-stock'],
    ]) {
      assert.equal(classifyUrgencyText(text), kind, text);
    }
  });

  it('pre-checked means checked by the page: a box the shopper ticked or changed does not count', () => {
    const window = domFor(
      '<body><label><input type="checkbox" id="a" checked> Add 2-year protection plan for $29.99</label>' +
        '<label><input type="checkbox" id="b"> Subscribe to monthly delivery</label>' +
        '<label><input type="checkbox" id="c" checked> Remember me</label></body>'
    );
    const doc = window.document;
    const firstSeen = new WeakMap();
    const touched = new WeakSet();
    assert.deepEqual(kinds(findUrgency(doc, { firstSeen, touched })), ['pre-checked'], 'only the add-on, not "Remember me"');
    doc.getElementById('b').checked = true; // the shopper ticked it
    touched.add(doc.getElementById('b'));
    assert.equal(findUrgency(doc, { firstSeen, touched }).length, 1);
    doc.getElementById('a').checked = false; // the shopper unticked the add-on
    assert.equal(findUrgency(doc, { firstSeen, touched }).length, 0);
  });

  it('a box the page ticks with script (no checked attribute) counts when it was checked on first sight', () => {
    const window = domFor('<body><label><input type="checkbox" id="a"> Auto-renew membership</label></body>');
    window.document.getElementById('a').checked = true;
    assert.equal(findUrgency(window.document, { firstSeen: new WeakMap() }).length, 1);
  });

  it('on the checkout (payment) page: nothing in the payment form, no checkboxes, nothing with an email address', () => {
    const window = domFor(
      '<body><div class="banner">Your cart is reserved for 9:59</div>' +
        '<form><p>Only 2 left in stock</p><label><input type="checkbox" checked> Add shipping protection</label>' +
        '<input name="email" value="shopper@example.com"><address>100 Hurry Lane</address></form>' +
        '<aside><p>Deal ends soon · shopper@example.com</p></aside></body>',
      'https://shop.example.com/checkouts/cn/abc/en-us'
    );
    // Reading what was typed would throw.
    Object.defineProperty(window.HTMLInputElement.prototype, 'value', {
      get() {
        throw new Error('a form field was read');
      },
    });
    const found = findUrgency(window.document, { pageType: 'payment' });
    assert.deepEqual(found.map((f) => [f.kind, f.text]), [['countdown', 'Your cart is reserved for 9:59']]);
  });

  it('hidden text and TradeOff’s own UI are skipped; at most 8 findings', () => {
    const many = Array.from({ length: 12 }, (_, i) => `<p>Only ${i + 1} left in stock</p>`).join('');
    const window = domFor(`<body><div id="tradeoff-toast-host"><p>Only 1 left</p></div><p id="h">Only 9 left</p>${many}</body>`);
    const isVisible = (el) => el.id !== 'h';
    const found = findUrgency(window.document, { isVisible });
    assert.equal(found.length, 8);
    assert.ok(found.every((f) => f.text !== 'Only 9 left' && f.text !== 'Only 1 left'));
  });
});
