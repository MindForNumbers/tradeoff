import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { domFor, fixture } from '../../test/dom.mjs';
import { adapterFor } from './adapters.js';
import { placeOrderFromEvent } from './detect.js';
import { buyControlFromEvent, cardBuyFromEvent, productCardFor, readCardPrice } from './productPage.js';

const URL_ = 'https://www.allbirds.com/collections/mens';
const page = () => fixture('./fixtures/allbirds-grid.html', import.meta.url, URL_);
const hover = (el) => ({ target: el, composedPath: () => { const p = []; for (let e = el; e; e = e.parentNode) p.push(e); return p; } });

function setUp() {
  const doc = page().document;
  const store = adapterFor(doc, new URL(URL_));
  const at = (id) => cardBuyFromEvent(hover(doc.getElementById(id)), store, new URL(URL_));
  return { doc, store, at };
}

describe('product grids: a card’s Quick add / Add / Add+ shows the bar with that card’s price', () => {
  it('a sale card: the current price, never the struck-through original ($98, not $140)', () => {
    const { at } = setUp();
    const found = at('qa-sale');
    assert.equal(found.control.id, 'qa-sale');
    assert.equal(found.productUrl.pathname, '/products/mens-dasher-nz-blizzard');
    assert.deepEqual(readCardPrice(found.card), { price: 98 });
  });

  it('from the button’s label or icon, and from a size pill ("Add size 9 to cart")', () => {
    const { doc, store, at } = setUp();
    const span = cardBuyFromEvent(hover(doc.querySelector('#qa-sale span')), store, new URL(URL_));
    assert.equal(span.control.id, 'qa-sale');
    assert.deepEqual(readCardPrice(at('pill-9').card), { price: 98 });
  });

  it('a full-price card: its own price ($100), not a neighbour’s', () => {
    const { at } = setUp();
    assert.deepEqual(readCardPrice(at('qa-full').card), { price: 100 });
  });

  it('"$52.50 $75" with $75 struck through → $52.50; "Save $22.50" is not a price', () => {
    const { at } = setUp();
    assert.deepEqual(readCardPrice(at('add-plus').card), { price: 52.5 });
  });

  it('no readable price: the card’s product link is kept for Shopify’s product JSON', () => {
    const { at } = setUp();
    const found = at('add-noprice');
    assert.deepEqual(readCardPrice(found.card), { price: null, reason: 'no-total-element' });
    assert.equal(found.productUrl.href, 'https://www.allbirds.com/products/wool-cap?variant=4242');
  });

  it('"+ Add" in a Shopify product form, and "From $25"', () => {
    const { at } = setUp();
    assert.deepEqual(readCardPrice(at('add-gift').card), { price: 25 });
  });

  it('the card stops before the grid: one product per card', () => {
    const { doc, at } = setUp();
    const { card } = at('qa-full');
    assert.ok(!card.contains(doc.getElementById('qa-sale')));
  });

  it('not a grid button: "Add a note", the cart link; and never a checkout button (nothing is held at add to cart)', () => {
    const { doc, store, at } = setUp();
    assert.equal(at('add-note'), null);
    assert.equal(at('cart-link'), null);
    for (const id of ['qa-sale', 'qa-full', 'add-plus', 'add-noprice', 'add-gift', 'pill-9']) {
      assert.equal(placeOrderFromEvent(hover(doc.getElementById(id)), store, () => null), null, id);
    }
  });

  it('other currencies and prices only in data attributes are not read', () => {
    const doc = domFor('<div class="card"><a href="/products/x">X</a><span>CA$140</span><input data-product-price="$98"><button id="b">Quick add</button></div>', URL_).document;
    const store = adapterFor(doc, new URL(URL_));
    const found = cardBuyFromEvent(hover(doc.getElementById('b')), store, new URL(URL_));
    assert.equal(readCardPrice(found.card).price, null);
  });

  it('on a product page: the main Add to cart is not a card; a recommendation card is', () => {
    const url = new URL('https://shop.example.com/products/tree-runner');
    const doc = domFor(
      '<main><section><h1>Tree Runner</h1><p class="price">$100</p><a href="/products/tree-runner?variant=1">Size guide</a>' +
        '<form action="/cart/add"><button type="submit" id="main">Add to cart</button></form></section>' +
        '<section><h2>You may also like</h2><div class="card"><a href="/products/wool-runner">Wool Runner</a><span>$110</span><button id="rec">Add to cart</button></div></section></main>',
      url.href
    ).document;
    const store = adapterFor(doc, url);
    assert.equal(cardBuyFromEvent(hover(doc.getElementById('main')), store, url), null);
    assert.ok(buyControlFromEvent(hover(doc.getElementById('main')), store), 'the main button keeps the product price');
    const rec = cardBuyFromEvent(hover(doc.getElementById('rec')), store, url);
    assert.deepEqual(readCardPrice(rec.card), { price: 110 });
    assert.equal(productCardFor(doc.getElementById('main'), url), null);
  });
});
