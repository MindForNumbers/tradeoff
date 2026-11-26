import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { domFor, fixture } from '../../test/dom.mjs';
import { adapterFor, checkoutControl, findCartView, genericPageType, isCheckoutLabel, looksLikeShopify } from './adapters.js';
import { placeOrderFromEvent, placeOrderTarget, readTotal, submitPlacesOrder, visibleCheckoutControls } from './detect.js';

const ALLBIRDS = 'https://www.allbirds.com/?openCartDrawer=true';
const shown = () => true; // jsdom has no layout: treat everything as on screen

function allbirds() {
  const window = fixture('./fixtures/allbirds-cart-drawer.html', import.meta.url, ALLBIRDS);
  const doc = window.document;
  return { window, doc, store: adapterFor(doc, new URL(ALLBIRDS)) };
}

/** A Shopify storefront page with `body` markup. */
function shopifyPage(body, url = 'https://shop.example.com/products/runner') {
  const window = domFor(
    `<!doctype html><html><head><script id="shopify-features" type="application/json">{}</script></head><body>${body}</body></html>`,
    url
  );
  return { window, doc: window.document, store: adapterFor(window.document, new URL(url)) };
}

describe('Allbirds cart drawer (real markup)', () => {
  it('is a Shopify store, and its "Proceed To Checkout" button is the checkout button', () => {
    const { doc, store } = allbirds();
    assert.equal(looksLikeShopify(doc), true);
    assert.equal(store.kind, 'shopify');
    const button = doc.getElementById('cart-drawer-checkout-button');
    assert.equal(checkoutControl(button), button);
    assert.equal(placeOrderTarget(button, store), button);
  });

  it('leaves the drawer’s other buttons alone (close, quantity, remove, upsells, wallet logos)', () => {
    const { doc, store } = allbirds();
    const others = [...doc.querySelectorAll('button, a[role="button"]')].filter((el) => el.id !== 'cart-drawer-checkout-button');
    assert.ok(others.length >= 8);
    for (const el of others) assert.equal(placeOrderTarget(el, store), null, el.outerHTML.slice(0, 80));
  });

  it('a real click on the button (dispatched in the page) is matched, with the cart total readable', () => {
    const { window, doc, store } = allbirds();
    let hit = null;
    window.addEventListener('click', (e) => (hit = placeOrderFromEvent(e, store)), true);
    doc.getElementById('cart-drawer-checkout-button').dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true }));
    assert.equal(hit?.id, 'cart-drawer-checkout-button');
    assert.equal(readTotal(doc, store).total, 15, 'the drawer’s Subtotal row, if /cart.js is not ready');
  });

  it('sees the cart and its checkout button (for the "cart seen" log)', () => {
    const { doc, store } = allbirds();
    assert.ok(findCartView(doc, shown), 'cart view found');
    assert.deepEqual(
      visibleCheckoutControls(doc, store, shown).map((el) => el.id),
      ['cart-drawer-checkout-button']
    );
  });

  it('a cart with no recognisable checkout button is reported as missing', () => {
    const { doc, store } = allbirds();
    doc.getElementById('cart-drawer-checkout-button').textContent = 'Weiter';
    doc.getElementById('cart-drawer-checkout-button').id = 'go';
    assert.ok(findCartView(doc, shown));
    assert.deepEqual(visibleCheckoutControls(doc, store, shown), []);
  });
});

describe('Shopify checkout buttons: label, link, form, attributes', () => {
  const match = (body, selector = '#t', url) => {
    const { doc, store } = shopifyPage(body, url);
    const el = doc.querySelector(selector);
    return placeOrderTarget(el, store) !== null;
  };

  it('labels: Checkout, Check out, Secure checkout, also with a price or an arrow', () => {
    for (const label of ['Checkout', 'Check out', 'CHECK OUT', 'Secure checkout', 'Checkout securely', 'Proceed to checkout', 'Checkout • $98.00', 'Check out - $1,249.50 USD', 'Checkout →']) {
      assert.equal(isCheckoutLabel(label), true, label);
      assert.equal(match(`<button id="t" type="button">${label}</button>`), true, label);
    }
    for (const label of ['View cart & check out', 'Buy now', 'Checkout options', 'Continue shopping']) {
      assert.equal(match(`<button id="t" type="button">${label}</button>`), false, label);
    }
  });

  it('name="checkout" on a cart form (and its Update button still works)', () => {
    const form = '<form action="/cart" method="post"><button id="u" type="submit" name="update">Update</button><button id="t" type="submit" name="checkout">Go</button></form>';
    assert.equal(match(form), true);
    assert.equal(match(form, '#u'), false);
    const { doc, store } = shopifyPage(form);
    const f = doc.querySelector('form');
    assert.equal(submitPlacesOrder(f, doc.getElementById('t'), store), true);
    assert.equal(submitPlacesOrder(f, doc.getElementById('u'), store), false);
  });

  it('forms posting to /checkout: any submit button, and Enter with no submitter', () => {
    const form = '<form action="/en-ca/checkout" method="post"><button id="t" type="submit">Continue</button></form>';
    assert.equal(match(form), true);
    const { doc, store } = shopifyPage(form);
    assert.equal(submitPlacesOrder(doc.querySelector('form'), null, store), true);
  });

  it('links to /checkout or /checkouts/… (relative, absolute, locale), not elsewhere', () => {
    assert.equal(match('<a id="t" href="/checkout">Continue</a>'), true);
    assert.equal(match('<a id="t" href="/checkout?locale=en">Continue</a>'), true);
    assert.equal(match('<a id="t" href="https://shop.example.com/en-ca/checkouts/cn/abc123">Continue</a>'), true);
    assert.equal(match('<a id="t" href="/collections/checkout-deals">Deals</a>'), false);
    assert.equal(match('<a id="t" href="https://evil.example.net/checkout">Continue</a>'), false);
    assert.equal(match('<a id="t" href="javascript:void(0)">Continue</a>'), false);
  });

  it('id, class or test id mentioning checkout, unless it is a close button or a wallet', () => {
    assert.equal(match('<button id="t" class="cart__checkout-btn"><svg></svg></button>'), true);
    assert.equal(match('<button id="t" data-testid="cart-checkout-cta">Continue</button>'), true);
    assert.equal(match('<button id="t" class="checkout-modal__close">Close</button>'), false);
    assert.equal(match('<button id="t" class="express-checkout-button">Continue</button>'), false);
    assert.equal(match('<shopify-accelerated-checkout-cart><button id="t">Check out</button></shopify-accelerated-checkout-cart>'), false);
  });

  it('a cart drawer added after the page loaded is covered (listeners are on window)', () => {
    const { window, doc, store } = shopifyPage('<main>Product</main>');
    const hits = [];
    window.addEventListener('click', (e) => hits.push(placeOrderFromEvent(e, store)?.id ?? null), true);
    const drawer = doc.createElement('cart-drawer');
    drawer.innerHTML = '<div class="drawer__footer"><p>Estimated total $98.00 USD</p><button type="submit" id="CartDrawer-Checkout" name="checkout" form="CartDrawer-Form">Check out</button></div>';
    doc.body.append(drawer);
    doc.getElementById('CartDrawer-Checkout').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    assert.deepEqual(hits, ['CartDrawer-Checkout']);
  });

  it('buttons inside a web component’s open shadow root', () => {
    const { window, doc, store } = shopifyPage('<side-cart></side-cart>');
    const host = doc.querySelector('side-cart');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<div><button type="button" id="inner"><span>Secure checkout</span></button></div>';
    let hit = null;
    window.addEventListener('click', (e) => (hit = placeOrderFromEvent(e, store)), true);
    root.querySelector('span').dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true }));
    assert.equal(hit?.id, 'inner');
  });
});

describe('payment pages are never intercepted', () => {
  it('a Shopify-style /checkouts/ page is a payment page for unknown stores too', () => {
    assert.equal(genericPageType(new URL('https://shop.example.com/checkouts/cn/abc123/en-us')), 'payment');
    assert.equal(genericPageType(new URL('https://shop.example.com/checkout')), 'checkout');
  });

  it('Shopify’s checkout page (no storefront markup) is recognised as Shopify', () => {
    const window = fixture('./fixtures/shopify-checkout.html', import.meta.url, 'https://shop.example.com/checkouts/cn/abc123/en-us');
    const store = adapterFor(window.document, new URL(window.location.href));
    assert.equal(store.kind, 'shopify');
    assert.equal(store.pageType(new URL(window.location.href)), 'payment');
  });
});

describe('cart on screen, drawer rendered outside its section (Allbirds’ Vue teleport)', () => {
  it('found from a visible "Subtotal $15" row when the section itself has no size', () => {
    const { doc } = allbirds();
    const section = doc.querySelector('[data-section-type="cart-drawer-section"]');
    // On the live page the section is 0px high and the panel is rendered at the end of <body>.
    const panel = section.querySelector('[role="dialog"]');
    panel.removeAttribute('role'); // the live panel carries no cart role or label
    panel.removeAttribute('aria-label');
    doc.body.append(panel);
    const visible = (el) => !el.matches('[data-section-type], .shopify-section, [id^="vue-cart-drawer-app"]');
    const view = findCartView(doc, visible);
    assert.ok(view, 'cart found');
    assert.match(view.selector, /Subtotal/);
    assert.ok(view.element.contains(doc.getElementById('cart-drawer-checkout-button')), 'the area includes the checkout button');
  });

  it('a closed drawer (nothing on screen) is not a cart on screen', () => {
    const { doc } = allbirds();
    assert.equal(findCartView(doc, () => false), null);
  });
});
