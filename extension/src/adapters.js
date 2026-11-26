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

/**
 * 'product' | 'checkout' (the cart page) | 'payment' (Shopify's checkout: TradeOff doesn't
 * run there) | 'other'.
 */
export function shopifyPageType(url) {
  if (url.hostname.startsWith('checkout.') || url.hostname === 'shop.app' || SHOPIFY_PAYMENT_RE.test(url.pathname)) {
    return 'payment';
  }
  if (SHOPIFY_CART_RE.test(url.pathname)) return 'checkout';
  if (SHOPIFY_PRODUCT_RE.test(url.pathname)) return 'product';
  return 'other';
}

/** Page type for an unknown store, from common URL shapes. 'product' | 'checkout' | 'other'. */
export function genericPageType(url) {
  const path = url.pathname.toLowerCase();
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
  if (shopify === 'payment') return 'other';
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

/* ---------- checkout buttons by their text ---------- */

// Labels of buttons that go to checkout or place the order. "Buy now" is left out: it
// skips the cart, so the cart total wouldn't be the price of what's being bought.
const CHECKOUT_LABEL_RE =
  /^(check ?out( now)?|secure check ?out|(proceed|continue|go) to (secure )?check ?out|place (my |your )?order|complete (my |your )?(order|purchase)|submit order|pay now)$/i;

/** True if a button's visible label means "go to checkout" or "place the order". */
export function isCheckoutLabel(text) {
  const label = String(text ?? '')
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return label.length > 0 && label.length <= 40 && CHECKOUT_LABEL_RE.test(label);
}

const CLICKABLE = 'button, a[href], input[type="submit"], input[type="button"], [role="button"]';

/** The clickable element around `target` whose label reads like checkout, or null. */
export function checkoutButtonByText(target) {
  if (!target || typeof target.closest !== 'function') return null;
  const el = target.closest(CLICKABLE);
  if (!el) return null;
  const text = el.value || el.getAttribute('aria-label') || el.textContent;
  return isCheckoutLabel(text) ? el : null;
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
    'a[href="/checkout"]',
    'a[href^="/checkout?"]',
  ],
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
