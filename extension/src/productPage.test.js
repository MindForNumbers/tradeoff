import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { domFor, fixture } from '../../test/dom.mjs';
import { adapterFor } from './adapters.js';
import {
  buyControlFromEvent,
  findPriceAnchor,
  metaPrice,
  pageCurrency,
  parseShopifyProduct,
  readProductPrice,
  selectedVariantId,
  shopifyProductJsonUrl,
} from './productPage.js';
import { STORES } from './stores.js';

const demoStore = STORES.find((s) => s.id === 'demo');
const amazon = STORES.find((s) => s.id === 'amazon');
const demo = () => fixture('../../public/demo-store/product.html', import.meta.url, 'https://opportunity-cost-fe9d6.web.app/demo-store/product.html');
const hover = (el) => ({ target: el, composedPath: () => { const p = []; for (let e = el; e; e = e.parentNode) p.push(e); return p; } });

describe('product pages: Add to cart / Buy now and the price', () => {
  it('the demo store: both buttons (also from a child of the button), and the price', () => {
    const doc = demo().document;
    assert.equal(buyControlFromEvent(hover(doc.querySelector('#add-to-cart')), demoStore)?.id, 'add-to-cart');
    assert.ok(buyControlFromEvent(hover(doc.querySelector('[data-buy-now]')), demoStore));
    assert.equal(buyControlFromEvent(hover(doc.querySelector('.logo')), demoStore), null, 'another link');
    assert.equal(buyControlFromEvent(hover(doc.querySelector('h1')), demoStore), null);
    assert.equal(readProductPrice(doc, demoStore).price, 249.99);
    assert.equal(findPriceAnchor(doc, demoStore, 'product'), doc.querySelector('[data-product-price]'));
  });

  it('Amazon: the buy box buttons and the price (its visually hidden price text)', () => {
    const doc = domFor(
      '<body><div id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$1,249.50</span><span aria-hidden="true">$1,249<sup>50</sup></span></span></div>' +
        '<span id="submit.add-to-cart"><input id="add-to-cart-button" name="submit.add-to-cart" type="submit" value="Add to Cart"></span>' +
        '<input id="buy-now-button" name="submit.buy-now" type="submit"></body>',
      'https://www.amazon.com/dp/B000000000'
    ).document;
    assert.equal(buyControlFromEvent(hover(doc.getElementById('add-to-cart-button')), amazon)?.id, 'add-to-cart-button');
    assert.equal(buyControlFromEvent(hover(doc.getElementById('buy-now-button')), amazon)?.id, 'buy-now-button');
    assert.equal(readProductPrice(doc, amazon).price, 1249.5);
  });

  it('a Shopify product form and the dynamic "Buy it now" button, by structure or by label', () => {
    const doc = domFor(
      '<body><form action="/cart/add" method="post"><input type="hidden" name="id" value="4242"><button type="submit" name="add"><span>Add to cart</span></button></form>' +
        '<div class="shopify-payment-button"><button class="shopify-payment-button__button">Buy it now</button></div>' +
        '<button class="x">Add to bag</button><button>Add to wishlist</button></body>',
      'https://shop.example.com/products/tree-runner'
    ).document;
    const shopify = adapterFor(doc, new URL('https://shop.example.com/products/tree-runner'));
    assert.ok(buyControlFromEvent(hover(doc.querySelector('button[name="add"] span')), shopify));
    assert.ok(buyControlFromEvent(hover(doc.querySelector('.shopify-payment-button__button')), shopify));
    assert.ok(buyControlFromEvent(hover(doc.querySelector('.x')), shopify), 'label "Add to bag"');
    assert.equal(buyControlFromEvent(hover(doc.querySelectorAll('button')[3]), shopify), null, 'Add to wishlist');
    const priced = domFor('<body><button id="p">ADD TO CART\n-\n$100</button><button id="q">Add to bag · $98.00 USD</button><button id="r">Add to cart and save $5 on socks</button></body>').document;
    assert.ok(buyControlFromEvent(hover(priced.getElementById('p')), shopify), 'Allbirds: "ADD TO CART - $100"');
    assert.ok(buyControlFromEvent(hover(priced.getElementById('q')), shopify));
    assert.equal(buyControlFromEvent(hover(priced.getElementById('r')), shopify), null);
  });
});

describe("Shopify's product JSON", () => {
  const json = {
    title: 'Tree Runner',
    variants: [
      { id: 111, price: 9800, available: false },
      { id: 222, price: 10500, available: true },
      { id: 333, price: 0 },
    ],
  };

  it('the product JSON URL keeps the locale and collection path, same origin', () => {
    assert.equal(shopifyProductJsonUrl(new URL('https://s.example.com/products/tree-runner?variant=1')), '/products/tree-runner.js');
    assert.equal(shopifyProductJsonUrl(new URL('https://s.example.com/en-ca/collections/men/products/tree-runner')), '/en-ca/collections/men/products/tree-runner.js');
    assert.equal(shopifyProductJsonUrl(new URL('https://s.example.com/cart')), null);
  });

  it('the selected variant’s price in dollars; else the first available variant', () => {
    assert.deepEqual(parseShopifyProduct(json, '111'), { price: 98, variantId: '111' });
    assert.deepEqual(parseShopifyProduct(json, null), { price: 105, variantId: '222' });
    assert.equal(parseShopifyProduct({ variants: 'x' }), null);
    assert.equal(parseShopifyProduct(null), null);
  });

  it('the variant comes from ?variant= or the product form', () => {
    const doc = domFor('<form action="/cart/add"><input type="hidden" name="id" value="222"></form>').document;
    assert.equal(selectedVariantId(doc, new URL('https://s.example.com/products/x?variant=111')), '111');
    assert.equal(selectedVariantId(doc, new URL('https://s.example.com/products/x')), '222');
    assert.equal(selectedVariantId(doc, new URL('https://s.example.com/products/x?variant=abc')), '222');
  });

  it('the og:price meta tag, US dollars only', () => {
    const usd = domFor('<head><meta property="og:price:amount" content="1,049.00"><meta property="og:price:currency" content="USD"></head>').document;
    assert.equal(metaPrice(usd), 1049);
    const cad = domFor('<head><meta property="og:price:amount" content="98.00"><meta property="og:price:currency" content="CAD"></head>').document;
    assert.equal(metaPrice(cad), null);
    assert.equal(pageCurrency(cad), 'CAD');
  });
});
