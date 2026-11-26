import { CLICKABLE, controlLabel } from './adapters.js';
import { classifyPriceText, queryAll } from './detect.js';

/*
 * Product pages (iteration I2): which control is "Add to cart" or "Buy now", and what the
 * product costs. Read-only: nothing here clicks, submits or changes the page.
 *
 * Price sources, first match wins:
 *   demo store and Amazon  their price selectors (stores.js productPriceSelectors)
 *   Shopify                the product JSON (/products/<handle>.js, fetched ahead by content.js)
 *                          for the selected variant, then the og:price meta tag, then the theme's
 *                          price element
 */

const BUY_LABEL_RE = /^(?:add\s+to\s+(?:cart|bag|basket|order)|buy\s+(?:it\s+)?now(?:\s+with\s+1-click)?|buy\s+with\s+shop\s*pay|pre-?order(?:\s+now)?)$/i;

/** Generic buy controls (any store): Shopify's product form and dynamic checkout button. */
const GENERIC_BUY_SELECTORS = [
  'form[action*="/cart/add"] [type="submit"]',
  'form[action*="/cart/add"] [name="add"]',
  '.shopify-payment-button__button',
  '[data-testid="Checkout-button"]',
];

/** Shopify themes' price elements (when there is no product JSON or meta tag). */
const SHOPIFY_PRICE_SELECTORS = [
  '.product__info-container .price-item--sale',
  '.product__info-container .price-item--regular',
  '.price__sale .price-item--sale',
  '.price__regular .price-item--regular',
  '[data-product-price]',
  '.product__price',
  '.product-single__price',
  '.price',
];

/** Rendered (not hidden, has a size), anywhere on the page: below the fold counts. */
export function rendered(el) {
  if (!el?.isConnected) return false;
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const r = el.getBoundingClientRect();
  // jsdom (tests) has no layout: a zero rect there doesn't mean hidden.
  return r.width > 0 || r.height > 0 || typeof el.checkVisibility !== 'function';
}

const shortLabel = (el) => controlLabel(el).replace(/\s+/g, ' ').trim();
// "ADD TO CART - $100", "Add to bag · $98.00 USD": the amount and separators aren't part of the label.
const withoutAmount = (label) =>
  label
    .replace(/(?:US\s?)?\$\s?\d[\d,]*(?:\.\d+)?|\b(?:USD|US)\b/gi, ' ')
    .replace(/[^\p{L}\p{N} -]+/gu, ' ')
    .replace(/\s+-(\s+|$)|\s+/g, ' ')
    .trim();

function isBuyControl(el, store) {
  if (!el || el.nodeType !== 1) return false;
  for (const selector of [...(store.buyButtonSelectors ?? []), ...GENERIC_BUY_SELECTORS]) {
    try {
      if (el.matches(selector)) return true;
    } catch {
      // an invalid selector in a store's list: skip it
    }
  }
  if (!el.matches(CLICKABLE)) return false;
  const label = shortLabel(el);
  return label.length > 0 && label.length <= 60 && BUY_LABEL_RE.test(withoutAmount(label));
}

/**
 * The Add to cart / Buy now control an event happened on (open shadow roots via the composed
 * path), or null. Walks up from the target to the nearest clickable element.
 */
export function buyControlFromEvent(event, store) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
  for (const node of path.slice(0, 12)) {
    if (!node || node.nodeType !== 1) continue;
    if (isBuyControl(node, store)) return node;
    const clickable = node.closest?.(CLICKABLE);
    if (clickable && isBuyControl(clickable, store)) return clickable;
    if (node.matches?.(CLICKABLE)) break; // another control: not a buy button
  }
  return null;
}

/** The product's price from the store's selectors: { price, element } or { price: null, reason }. */
export function readProductPrice(doc, store, isVisible = rendered) {
  const selectors = store.productPriceSelectors ?? (store.kind === 'shopify' ? SHOPIFY_PRICE_SELECTORS : []);
  let reason = 'no-total-element';
  for (const selector of selectors) {
    for (const el of queryAll(doc, selector)) {
      if (!isVisible(el) && !el.classList?.contains('a-offscreen')) continue; // Amazon's price text is visually hidden
      const result = classifyPriceText(el.textContent);
      if (result.total) return { price: result.total, element: el.classList?.contains('a-offscreen') ? el.parentElement ?? el : el };
      reason = result.reason;
    }
  }
  return { price: null, reason };
}

/* ---------- Shopify's product JSON ---------- */

const SHOPIFY_PRODUCT_PATH_RE = /^((?:\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/collections\/[^/]+)?\/products\/[^/?#.]+)/i;

/** The product JSON URL for a Shopify product page (/products/<handle>.js, same origin), or null. */
export function shopifyProductJsonUrl(url) {
  const match = SHOPIFY_PRODUCT_PATH_RE.exec(url.pathname);
  return match ? `${match[1]}.js` : null;
}

/**
 * The selected variant's price from Shopify's product JSON (prices in cents).
 * `variantId` from the URL (?variant=) or the product form; else the first available variant.
 */
export function parseShopifyProduct(json, variantId) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.variants)) return null;
  const variants = json.variants.filter((v) => v && Number.isInteger(v.price) && v.price > 0);
  const chosen =
    variants.find((v) => String(v.id) === String(variantId ?? '')) ?? variants.find((v) => v.available !== false) ?? variants[0];
  if (!chosen) return null;
  return { price: Math.round(chosen.price) / 100, variantId: String(chosen.id) };
}

/** The selected variant id: ?variant= in the URL, else the product form's id field. */
export function selectedVariantId(doc, url) {
  const fromUrl = url.searchParams.get('variant');
  if (fromUrl && /^\d{1,20}$/.test(fromUrl)) return fromUrl;
  const field = doc.querySelector('form[action*="/cart/add"] [name="id"]');
  const value = field?.value ?? field?.getAttribute('value') ?? '';
  return /^\d{1,20}$/.test(value) ? value : null;
}

/** The page's currency from its og:price / product:price meta tags ('' if none). */
export function pageCurrency(doc) {
  const raw = doc.querySelector('meta[property="og:price:currency"], meta[property="product:price:currency"]')?.getAttribute('content');
  return typeof raw === 'string' ? raw.trim().toUpperCase().slice(0, 3) : '';
}

/** The og:price / product:price meta tags, USD only. */
export function metaPrice(doc) {
  const amount = doc.querySelector('meta[property="og:price:amount"], meta[property="product:price:amount"]')?.getAttribute('content');
  const currency = pageCurrency(doc);
  if (currency && currency !== 'USD') return null;
  const n = Number(String(amount ?? '').replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 && n < 1e9 ? Math.round(n * 100) / 100 : null;
}

/* ---------- where the price is shown (the urgency pill sits next to it) ---------- */

/**
 * The visible element showing the price on this page, or null:
 *   product pages   the product price
 *   cart / checkout the store's total element
 *   Shopify checkout the order summary's "Total" row
 */
export function findPriceAnchor(doc, store, pageType, isVisible = rendered) {
  if (pageType === 'product') return readProductPrice(doc, store, isVisible).element ?? null;
  if (pageType === 'payment') {
    const header = [...doc.querySelectorAll('[role="rowheader"]')].find((h) => /^total$/i.test(h.textContent.trim()));
    const row = header?.closest('[role="row"]');
    return row && isVisible(row) ? row : null;
  }
  for (const selector of store.totalSelectors ?? []) {
    const el = queryAll(doc, selector).find((e) => isVisible(e) || e.classList?.contains('a-offscreen'));
    if (el) return el.classList?.contains('a-offscreen') ? el.parentElement ?? el : el;
  }
  return null;
}
