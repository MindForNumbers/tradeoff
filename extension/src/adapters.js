import { parsePrice } from './price.js';

/*
 * Store adapters for sites the user enabled in the popup (anything that isn't a built-in
 * store in stores.js). Two kinds:
 *   shopify  detected from the page's markup; the total and items come from the cart JSON
 *            (/cart.js) or the theme's cart page and cart drawer
 *   generic  any other store: common total selectors, "Total" / "Subtotal" labels, and as a
 *            last resort Gemini Nano on this device picks the total from short snippets
 * Neither auto-opens the overlay: TradeOff steps in only when the shopper presses a checkout
 * button, and never on a payment page (Shopify's /checkouts/ step).
 *
 * The pure helpers here (page types, cart JSON, button text, snippet checks) are unit-tested.
 */

/* ---------- page types ---------- */

// Optional locale prefix on Shopify Markets stores, e.g. /en-ca/cart.
const LOCALE = '(?:/[a-z]{2}(?:-[a-z]{2,4})?)?';
const SHOPIFY_CART_RE = new RegExp(`^${LOCALE}/cart/?$`, 'i');
const SHOPIFY_PRODUCT_RE = new RegExp(`^${LOCALE}(?:/collections/[^/]+)?/products/[^/]+`, 'i');
// Shopify's own checkout (payment step): /checkouts/…, /checkout, /<shop id>/checkouts/…
const SHOPIFY_PAYMENT_RE = /(^|\/)checkouts?(\/|$)/i;
const SHOPIFY_CHECKOUTS_RE = /(^|\/)checkouts\//i;
// Order confirmation: the checkout's thank-you page, or the order status page
// (/orders/<token>, optionally after the shop id), never the account's order history.
const SHOPIFY_THANK_YOU_RE = /(^|\/)checkouts\/.*thank[-_]?you|(^|\/)thank[-_]you\/?$/i;
const SHOPIFY_ORDER_STATUS_RE = /^\/(\d+\/)?orders\/[A-Za-z0-9_-]+/;

/** True for Shopify's order confirmation (thank-you or order status) page. */
export function isShopifyConfirmation(url) {
  return SHOPIFY_THANK_YOU_RE.test(url.pathname) || SHOPIFY_ORDER_STATUS_RE.test(url.pathname);
}

/**
 * 'product' | 'checkout' (the cart page) | 'payment' (Shopify's checkout: nothing is
 * intercepted there; only the last-chance overlay) | 'confirmation' (the order was placed:
 * only the order total is read) | 'other'.
 */
export function shopifyPageType(url) {
  if (isShopifyConfirmation(url)) return 'confirmation';
  if (url.hostname.startsWith('checkout.') || url.hostname === 'shop.app' || SHOPIFY_PAYMENT_RE.test(url.pathname)) {
    return 'payment';
  }
  if (SHOPIFY_CART_RE.test(url.pathname)) return 'checkout';
  if (SHOPIFY_PRODUCT_RE.test(url.pathname)) return 'product';
  return 'other';
}

/**
 * Page type for an unknown store, from common URL shapes. 'product' | 'checkout' | 'other', or
 * 'payment' for a Shopify-style /checkouts/… page (TradeOff never intercepts anything there).
 */
export function genericPageType(url) {
  const path = url.pathname.toLowerCase();
  if (SHOPIFY_THANK_YOU_RE.test(path)) return 'confirmation';
  if (SHOPIFY_CHECKOUTS_RE.test(path)) return 'payment';
  if (/(^|\/)(cart|basket|bag|shopping-?cart|shopping-?bag|checkout)(\/|\.|$)/.test(path)) return 'checkout';
  if (/(^|\/)(products?|item|items|p|dp)\/[^/]/.test(path)) return 'product';
  return 'other';
}

/**
 * The page type the background records for an enabled site (it can't see the page, so it
 * uses both URL shapes). Payment pages count as 'other'.
 */
export function enabledSitePageType(url) {
  const shopify = shopifyPageType(url);
  if (shopify === 'payment' || shopify === 'confirmation') return 'other';
  if (shopify !== 'other') return shopify;
  return genericPageType(url);
}

/* ---------- Shopify detection and cart JSON ---------- */

// Markup only Shopify storefronts have. (window.Shopify isn't visible to a content script.)
const SHOPIFY_MARKERS = [
  'meta[name="shopify-checkout-api-token"]',
  'meta[name="shopify-digital-wallet"]',
  'script#shopify-features',
  'link[href*="cdn.shopify.com"]',
  'script[src*="cdn.shopify.com"]',
  'link[href*="/cdn/shop/"]',
  'script[src*="/cdn/shop/"]',
  // Shopify's own checkout page (/checkouts/…), which has none of the storefront's markup.
  'script[src*="/shopifycloud/checkout-web/"]',
  'link[href*="/shopifycloud/checkout-web/"]',
  'meta[name="serialized-checkoutSessionIdentifier"]',
];

/** True if the document looks like a Shopify storefront. */
export function looksLikeShopify(doc) {
  for (const selector of SHOPIFY_MARKERS) {
    try {
      if (doc.querySelector(selector)) return true;
    } catch {
      // ignore an invalid selector
    }
  }
  return false;
}

/**
 * Reads Shopify's cart JSON (GET /cart.js). Returns null if it isn't one, else
 * { total, currency, item, count } or { total: null, reason, currency }.
 * total_price is in the currency's minor units (cents for USD).
 */
export function parseShopifyCart(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.items) || !Number.isInteger(json.total_price)) return null;
  const currency = typeof json.currency === 'string' ? json.currency.toUpperCase() : '';
  const names = json.items
    .map((i) => (typeof i?.product_title === 'string' && i.product_title.trim() ? i.product_title : i?.title))
    .filter((t) => typeof t === 'string' && t.trim())
    .map((t) => t.replace(/\s+/g, ' ').trim().slice(0, 200));
  const item = names.length === 0 ? '' : names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`;
  if (currency && currency !== 'USD') return { total: null, reason: 'non-usd', currency, item };
  if (json.total_price <= 0) return { total: null, reason: json.items.length ? 'zero-total' : 'empty-cart', currency, item };
  return { total: Math.round(json.total_price) / 100, currency: currency || 'USD', item, count: names.length };
}

/* ---------- checkout buttons: label, link, form, attributes ---------- */

// Labels of buttons that go to checkout or place the order. "Buy now" is left out: it
// skips the cart, so the cart total wouldn't be the price of what's being bought.
// "Checkout with(out) …" covers package-protection apps (Redo's Checkout+, Route, Corso, …):
// "Checkout without package protection", "Checkout with Route protection".
const CHECKOUT_LABEL_RE =
  /^((?:(?:proceed|continue|go) to (?:secure )?|secure )?check ?out(?: now| securely)?(?: with(?:out)?(?: [\p{L}\p{N}]+){1,6})?|place (my |your )?order|complete (my |your )?(order|purchase)|submit order|pay now)$/iu;
// A price or currency in the label ("Checkout+ | $597.68", "Check out - $15 USD") is ignored,
// and so are symbols (the "+" and "|" in "Checkout+ | $597.68").
const LABEL_MONEY_RE = /(?:US\s?)?\$\s?\d[\d,]*(?:\.\d+)?|\b(?:USD|US)\b/gi;
// "Checkout with PayPal", "Check out with Shop Pay": wallets, left alone (see EXPRESS_RE).
const WALLET_LABEL_RE = /paypal|shop ?pay|apple ?pay|google ?pay|\bg ?pay\b|amazon ?pay|venmo|klarna|afterpay|affirm|sezzle|\blink\b/i;

/** True if a button's visible label means "go to checkout" or "place the order". */
export function isCheckoutLabel(text) {
  const label = String(text ?? '')
    .replace(LABEL_MONEY_RE, ' ')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return label.length > 0 && label.length <= 60 && CHECKOUT_LABEL_RE.test(label) && !WALLET_LABEL_RE.test(label);
}

export const CLICKABLE = 'button, a[href], input[type="submit"], input[type="button"], input[type="image"], [role="button"]';

// Express and wallet buttons (Shop Pay, PayPal, Apple Pay, …) open their own payment flow in
// frames or popups; they're left alone here and covered on Shopify's checkout page instead.
const EXPRESS_RE = /accelerated|express|dynamic[-_]?checkout|wallet|paypal|shop[-_ ]?pay|apple[-_ ]?pay|google[-_ ]?pay|gpay|amazon[-_ ]?pay|venmo|klarna|afterpay|affirm|sezzle/i;
const EXPRESS_CONTAINERS =
  'shopify-accelerated-checkout, shopify-accelerated-checkout-cart, .shopify-payment-button, [data-shopify="payment-button"], .additional-checkout-buttons, .dynamic-checkout__content';
// Buttons near the checkout one whose attributes may mention "checkout" but which don't go there.
const NOT_CHECKOUT_LABEL_RE =
  /^(close|cancel|dismiss|remove|delete|edit|update|apply|back|continue shopping|keep shopping|view\b.*|more info.*|learn more.*|what'?s this.*|x|×|\+|-|−)$/i;
const HINT_ATTRIBUTES = ['id', 'name', 'class', 'data-testid', 'data-test-id', 'data-action', 'data-role'];
const CHECKOUT_HINT_RE = /check[-_ ]?out/i;
// Shopify's checkout, with an optional Markets locale prefix: /checkout, /en-ca/checkouts/…
const CHECKOUT_PATH_RE = new RegExp(`^${LOCALE}/checkouts?(?:/|$)`, 'i');

/** The control's visible label: an input's value, else its aria-label, else its text. */
export function controlLabel(el) {
  if (el.tagName === 'INPUT') return el.value || el.getAttribute('aria-label') || el.getAttribute('alt') || '';
  return el.getAttribute('aria-label') || el.textContent || '';
}

/** True if `href` (relative to `base`) is the store's checkout: /checkout, /checkouts/…, or a checkout.* host. */
export function isCheckoutUrl(href, base) {
  if (typeof href !== 'string' || !href.trim() || /^\s*(javascript|mailto|tel):/i.test(href)) return false;
  try {
    const url = new URL(href, base);
    const page = new URL(base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    if (url.origin === page.origin) return CHECKOUT_PATH_RE.test(url.pathname);
    return url.hostname.startsWith('checkout.') && url.hostname.endsWith(page.hostname.replace(/^www\./, ''));
  } catch {
    return false;
  }
}

function hasCheckoutHint(el) {
  for (const name of HINT_ATTRIBUTES) {
    const value = el.getAttribute(name);
    if (value && CHECKOUT_HINT_RE.test(value) && !EXPRESS_RE.test(value)) return true;
  }
  return false;
}

/** The URL a submit control sends its form to (formaction wins over the form's action), or null. */
function submitDestination(el) {
  const isSubmit =
    (el.tagName === 'BUTTON' && (el.getAttribute('type') ?? 'submit').toLowerCase() === 'submit') ||
    (el.tagName === 'INPUT' && ['submit', 'image'].includes((el.getAttribute('type') ?? '').toLowerCase()));
  if (!isSubmit || !el.form) return null;
  return el.getAttribute('formaction') ?? el.form.getAttribute('action');
}

// Non-semantic controls (a div or p with a click handler, as protection apps inject): only
// with a checkout label, and only if the element looks clickable.
const LOOKS_CLICKABLE = '[tabindex], [onclick], [role="link"], [data-action], label';
const MAX_PLAIN_DEPTH = 4;

function looksClickable(el) {
  if (el.matches(LOOKS_CLICKABLE) || el.tagName.includes('-')) return true;
  try {
    return el.ownerDocument?.defaultView?.getComputedStyle(el).cursor === 'pointer';
  } catch {
    return false;
  }
}

const labelText = (el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim();

/**
 * The element around `target` (a few levels up) labelled like checkout that looks clickable:
 * the outermost such wrapper (cursor: pointer is inherited, so the label's own <p> looks
 * clickable too).
 */
function plainCheckoutControl(target) {
  for (let el = target, depth = 0; el && depth < MAX_PLAIN_DEPTH; el = el.parentElement, depth += 1) {
    const text = labelText(el);
    if (text.length > 80) return null;
    if (!isCheckoutLabel(text)) continue;
    // The label's element, or a wrapper just above it, must look clickable.
    let hit = null;
    for (let up = el, d = 0; up && d < 3 && !up.matches('body, html'); up = up.parentElement, d += 1) {
      const upText = labelText(up);
      if (upText.length > 80 || (d > 0 && upText !== text && !isCheckoutLabel(upText))) break;
      if (looksClickable(up)) hit = up;
    }
    return hit;
  }
  return null;
}

/**
 * The clickable element around `target` that goes to checkout, or null. Matches, in order:
 * a checkout label ("Checkout", "Check out", "Proceed to checkout", "Secure checkout",
 * "Checkout without package protection", also with symbols or a price, as in
 * "Checkout+ | $597.68"), a link to /checkout, a submit button of a form posting to
 * /checkout, or an id/name/class/test id mentioning "checkout". Divs, paragraphs and custom
 * elements count too when labelled like checkout and clickable-looking (cursor: pointer,
 * tabindex, role="link"). Express and wallet buttons never match, nor do buttons labelled
 * like "Close", "Remove", "View cart" or "More information".
 */
export function checkoutControl(target) {
  if (!target || typeof target.closest !== 'function') return null;
  if (target.closest(EXPRESS_CONTAINERS)) return null;
  const el = target.closest(CLICKABLE);
  if (!el) return plainCheckoutControl(target);
  const label = controlLabel(el);
  if (isCheckoutLabel(label)) return el;
  const clean = label.replace(/\s+/g, ' ').trim();
  if (NOT_CHECKOUT_LABEL_RE.test(clean) || EXPRESS_RE.test(clean)) return null;
  const base = el.ownerDocument?.URL ?? '';
  if (el.tagName === 'A' && isCheckoutUrl(el.getAttribute('href'), base)) return el;
  const destination = submitDestination(el);
  if (destination != null && isCheckoutUrl(destination, base)) return el;
  return hasCheckoutHint(el) ? el : null;
}

/** True if a form's action is the store's checkout (submitting it goes there, whichever button). */
export function formGoesToCheckout(form) {
  return isCheckoutUrl(form.getAttribute('action') ?? '', form.ownerDocument?.URL ?? '');
}

/* ---------- shadow roots (web components, protection apps) ---------- */

/**
 * The shadow root of `host`: open ones directly, closed ones through `openShadow` (in the
 * content script, chrome.dom.openOrClosedShadowRoot; protection apps such as Redo's
 * Checkout+ put their checkout buttons in a closed shadow root).
 */
export function shadowRootOf(host, openShadow) {
  if (!host || host.nodeType !== 1) return null;
  if (host.shadowRoot) return host.shadowRoot;
  try {
    return openShadow?.(host) ?? null;
  } catch {
    return null;
  }
}

/** All shadow roots in `root` (nested too, at most `max`), open or opened by `openShadow`. */
export function shadowRootsIn(root, openShadow, max = 50) {
  const found = [];
  const visit = (r) => {
    for (const el of r.querySelectorAll('*')) {
      if (found.length >= max) return;
      // Closed roots are only looked up on custom elements (cheap); open ones on anything.
      const shadow = el.shadowRoot ?? (el.tagName.includes('-') ? shadowRootOf(el, openShadow) : null);
      if (shadow && !found.includes(shadow)) {
        found.push(shadow);
        visit(shadow);
      }
    }
  };
  visit(root);
  return found;
}

/**
 * The element inside `host`'s shadow root that an event was aimed at: under the pointer for
 * mouse events (the event only names the host when the root is closed), else the root's
 * focused element (keyboard). Null without a shadow root.
 */
export function shadowTargetOf(host, event, openShadow) {
  const root = shadowRootOf(host, openShadow);
  if (!root) return null;
  const hasPoint = typeof event?.clientX === 'number' && typeof event?.clientY === 'number' && (event.clientX !== 0 || event.clientY !== 0);
  if (hasPoint && typeof root.elementFromPoint === 'function') {
    const hit = root.elementFromPoint(event.clientX, event.clientY);
    if (hit && hit !== host && root.contains(hit)) return hit;
  }
  return root.activeElement ?? null;
}

/* ---------- carts on screen (for the "no checkout button found" log) ---------- */

// Cart drawers, mini carts and cart pages of common Shopify themes and other stores.
const CART_VIEW_SELECTORS = [
  'cart-drawer',
  'cart-notification',
  '#CartDrawer',
  '[id*="cart-drawer" i]',
  '[class*="cart-drawer" i]',
  '[id*="mini-cart" i]',
  '[class*="mini-cart" i]',
  '[data-section-type*="cart" i]',
  'form[action$="/cart"]',
  '#main-cart-items',
  '[role="dialog"][aria-label*="cart" i]',
];

/** Whether an element is on screen (overridable in tests, where nothing has a size). */
export function onScreen(el) {
  const view = el.ownerDocument?.defaultView;
  if (!view || (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) {
    return false;
  }
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < view.innerWidth && r.top < view.innerHeight;
}

const CART_TOTAL_LABEL_RE = /^(sub ?total|estimated total|cart total|order total|total)\b/i;

/**
 * A cart on screen: { element, selector } or null. First the cart containers of common themes
 * (on screen, or with a child on screen, showing a price); then, for drawers rendered elsewhere
 * in the page (e.g. Allbirds' Vue drawer), a visible "Subtotal" / "Estimated total" label
 * with a price next to it. `element` is the area around it, for listing its buttons.
 */
export function findCartView(doc, isVisible = onScreen) {
  for (const selector of CART_VIEW_SELECTORS) {
    let found;
    try {
      found = [...doc.querySelectorAll(selector)];
    } catch {
      continue;
    }
    for (const el of found) {
      if (el.matches(CLICKABLE)) continue;
      // A drawer's wrapper can be zero-sized (its panel is position: fixed): look one level down too.
      const shown = isVisible(el) || [...el.children].some((child) => isVisible(child));
      if (shown && parsePrice(el.textContent)) return { element: el, selector };
    }
  }
  if (!doc.body) return null;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.nodeValue.length < 60 && CART_TOTAL_LABEL_RE.test(node.nodeValue.trim()) && !node.parentElement?.closest('script, style, noscript, template')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  for (let node = walker.nextNode(), seen = 0; node && seen < 30; node = walker.nextNode(), seen += 1) {
    const label = node.parentElement;
    if (!label || !isVisible(label)) continue;
    let row = label;
    for (let depth = 0; row && depth < 3 && !parsePrice(row.textContent); depth += 1) row = row.parentElement;
    if (!row || !parsePrice(row.textContent) || row.textContent.length > 200) continue;
    // The area around the total: a few levels up, so the log can list the buttons near it.
    let area = row;
    for (let depth = 0; area.parentElement && area.parentElement !== doc.body && depth < 4; depth += 1) area = area.parentElement;
    return { element: area, selector: `label “${node.nodeValue.trim().slice(0, 30)}”` };
  }
  return null;
}

/** Up to `max` short labels of clickable controls inside `root` (for the log; store UI text only). */
export function controlLabels(root, max = 6) {
  const labels = [];
  for (const el of root.querySelectorAll(CLICKABLE)) {
    const label = controlLabel(el).replace(/\s+/g, ' ').trim().slice(0, 40);
    if (label && !labels.includes(label)) labels.push(label);
    if (labels.length >= max) break;
  }
  return labels;
}

/* ---------- adapters ---------- */

const SHOPIFY = {
  id: 'shopify',
  kind: 'shopify',
  autoOpen: false,
  interceptAnywhere: true, // the cart drawer can open on any page
  pageType: shopifyPageType,
  // Common themes (Dawn and its relatives), cart page and cart drawer. /cart.js comes first.
  totalSelectors: [
    '.totals__total-value',
    '.totals__subtotal-value',
    '[data-cart-subtotal]',
    '.cart-subtotal__price',
    '.cart__subtotal',
    '.cart-drawer__subtotal',
    '.js-cart-subtotal',
  ],
  totalLabels: [/estimated\s+total|order\s+total|\btotal\b/i, /subtotal/i],
  itemSelectors: ['.cart-item__name', '.cart__product-title', '.cart-item__title', '.cart-drawer__item-title'],
  placeOrderSelectors: [
    'button[name="checkout"]',
    'input[name="checkout"]',
    '#CartDrawer-Checkout',
    '#checkout',
    '.cart__checkout-button',
    '[data-checkout-button]',
  ],
  // Links to /checkout, forms posting to /checkout and buttons labelled like "Checkout" or
  // "Secure checkout" are matched by checkoutControl().
  placeOrderByText: true,
};

const GENERIC = {
  id: 'generic',
  kind: 'generic',
  autoOpen: false,
  interceptAnywhere: true,
  pageType: genericPageType,
  totalSelectors: [
    '[data-order-total]',
    '[data-cart-total]',
    '[data-testid*="order-total" i]',
    '[data-testid*="grand-total" i]',
    '[class*="order-total" i]',
    '[class*="grand-total" i]',
    '[id*="order-total" i]',
    '[id*="grand-total" i]',
    '[class*="cart-total" i]',
    '[id*="cart-total" i]',
  ],
  totalLabels: [/order\s+total|grand\s+total|estimated\s+total|total\s+due/i, /subtotal/i],
  itemSelectors: ['[class*="cart-item" i] [class*="name" i]', '[class*="line-item" i] [class*="title" i]'],
  placeOrderSelectors: ['button[name="checkout"]', 'input[name="checkout"]', '#checkout', '[data-checkout-button]'],
  placeOrderByText: true,
};

/** The adapter for an enabled site, named after its host. */
export function adapterFor(doc, url) {
  const base = looksLikeShopify(doc) ? SHOPIFY : GENERIC;
  return { ...base, name: url.hostname.replace(/^www\./, '') };
}

/* ---------- unknown totals: snippets for Gemini Nano, and checking its answer ---------- */

export const MAX_CANDIDATES = 8;
export const MAX_CANDIDATE_LENGTH = 160;
const LABEL_RE = /\b(sub)?total\b/i;
const MONEY_RE = /\$\s?\d/;

/** Cleans one snippet; null if it isn't a short "Total … $X" style line. */
export function candidateFromText(text) {
  const clean = String(text ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean || clean.length > MAX_CANDIDATE_LENGTH) return null;
  return LABEL_RE.test(clean) && MONEY_RE.test(clean) ? clean : null;
}

/**
 * Short snippets near "Total" or "Subtotal" that contain a dollar amount: the text node's
 * element or one of its three nearest ancestors, whichever is first short enough.
 */
export function collectTotalCandidates(doc) {
  if (!doc.body) return [];
  const found = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      LABEL_RE.test(node.nodeValue) && !node.parentElement?.closest('script, style, noscript, template, [hidden], [aria-hidden="true"]')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  for (let node = walker.nextNode(); node && found.length < MAX_CANDIDATES; node = walker.nextNode()) {
    let el = node.parentElement;
    for (let depth = 0; el && depth < 4; depth += 1, el = el.parentElement) {
      const candidate = candidateFromText(el.textContent);
      if (candidate) {
        if (!found.includes(candidate)) found.push(candidate);
        break;
      }
      if (el.textContent.length > MAX_CANDIDATE_LENGTH) break;
    }
  }
  return found;
}

const AMOUNT_RE = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?/;

/**
 * Checks Gemini Nano's answer. Accepted only if it is a dollar amount that appears, exactly
 * as written, in one of the snippets AND in the page's text (so a made-up number is never
 * used). Returns { total, text } or null.
 */
export function verifyPickedTotal(answer, candidates, pageText) {
  const match = AMOUNT_RE.exec(String(answer ?? ''));
  if (!match) return null;
  const digits = match[2] ? `${match[1]}.${match[2]}` : match[1];
  const exact = new RegExp(`(?<![\\d.,])${digits.replace(/[.,]/g, '\\$&')}(?![\\d]|[.,]\\d)`);
  const page = String(pageText ?? '').replace(/\u00a0/g, ' ');
  if (!candidates.some((c) => exact.test(c)) || !exact.test(page)) return null;
  const total = parsePrice(`$${digits}`);
  return total ? { total, text: `$${digits}` } : null;
}
