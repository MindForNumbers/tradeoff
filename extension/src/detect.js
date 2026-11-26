import { CLICKABLE, checkoutControl, formGoesToCheckout, onScreen, shadowRootsIn, shadowTargetOf } from './adapters.js';
import { parsePrice } from './price.js';

/*
 * Reading a store page: the cart total (with a reason when it can't be read), the item
 * titles and the place-order control an event landed on. Selectors come from stores.js.
 * classifyPriceText() is pure and unit-tested; the rest takes a Document.
 */

/** Why a total couldn't be read. Logged as "detection failed" (never shown on the page). */
export const DETECTION_REASONS = {
  'no-total-element': 'no element matched the store’s total selectors, and no total label (such as “Order total”) was found',
  'unreadable-price': 'the total element was found, but its text has no dollar amount',
  'non-usd': 'the total is not in US dollars (TradeOff only reads USD for now)',
  'zero-total': 'the total is $0.00',
  'empty-cart': 'the cart is empty',
};

// Other currencies that a store might show instead of USD.
const OTHER_CURRENCY_RE = /[€£¥₹₩₽₺₫₪]|\b(?:EUR|GBP|JPY|INR|CAD|AUD|MXN|CHF)\b|\b(?:CA|AU|NZ|MX|HK|S)\$/;
const ZERO_RE = /(?:US\s?\$|USD\s?|\$)\s?0+(?:\.0{1,2})?(?!\d|[.,]\d*[1-9])/i;

/**
 * Reads a dollar total from text. Returns { total } or { total: null, reason } with a
 * DETECTION_REASONS key ('unreadable-price', 'non-usd' or 'zero-total').
 */
export function classifyPriceText(text) {
  const clean = String(text ?? '').replace(/\u00a0/g, ' ');
  if (OTHER_CURRENCY_RE.test(clean)) return { total: null, reason: 'non-usd' };
  const total = parsePrice(clean);
  if (total) return { total };
  if (ZERO_RE.test(clean)) return { total: null, reason: 'zero-total' };
  return { total: null, reason: 'unreadable-price' };
}

/** querySelectorAll that treats an invalid selector as "no match" instead of throwing. */
export function queryAll(root, selector) {
  try {
    return [...root.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

/** An explicit data-order-total value first, then the element's text. */
function classifyElement(el) {
  const attr = el.getAttribute('data-order-total');
  const fromAttr = attr ? classifyPriceText(attr) : null;
  return fromAttr?.total ? fromAttr : classifyPriceText(el.textContent);
}

const DEFAULT_TOTAL_LABELS = [/order\s+total/i];

/**
 * Fallback: text matching one of the store's total labels (in priority order, e.g. "Order
 * total" before "Subtotal") and the nearest price after it, looking at the label's element
 * and up to three ancestors (the summary row).
 */
function totalFromLabels(doc, labels = DEFAULT_TOTAL_LABELS) {
  if (!doc.body) return null;
  for (const label of labels) {
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (node) =>
        label.test(node.nodeValue) && !node.parentElement?.closest('script, style, noscript, template')
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_SKIP,
    });
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      let el = node.parentElement;
      for (let depth = 0; el && depth < 4; depth += 1, el = el.parentElement) {
        const text = el.textContent;
        const at = text.search(label);
        const result = classifyPriceText(text.slice(Math.max(0, at)));
        if (result.total) return { ...result, label: label.source };
      }
    }
  }
  return null;
}

/**
 * The cart total on this page.
 * Returns { total, source } or { total: null, reason, selector? }. `selector` is the
 * first total selector that matched an element it couldn't read.
 */
export function readTotal(doc, store) {
  let firstProblem = null;
  for (const selector of store.totalSelectors) {
    for (const el of queryAll(doc, selector).slice(0, 3)) {
      const result = classifyElement(el);
      if (result.total) return { total: result.total, source: selector };
      firstProblem ??= { reason: result.reason, selector };
    }
  }
  const fromLabel = totalFromLabels(doc, store.totalLabels);
  if (fromLabel) return { total: fromLabel.total, source: `label ${fromLabel.label}` };
  return { total: null, ...(firstProblem ?? { reason: 'no-total-element' }) };
}

/** First item title on the page, plus "+ N more" when there are several. */
export function readItem(doc, store) {
  for (const selector of store.itemSelectors) {
    const titles = queryAll(doc, selector)
      .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (titles.length === 1) return titles[0];
    if (titles.length > 1) return `${titles[0]} + ${titles.length - 1} more`;
  }
  return '';
}

/**
 * The place-order control (or its wrapper) that `target` is inside, if any: by the store's
 * selectors, then (Shopify and unknown stores) by checkoutControl(): a checkout label such as
 * "Check out", a link to /checkout, a form posting to /checkout or a "checkout" id or class.
 */
export function placeOrderTarget(target, store) {
  if (!target || typeof target.closest !== 'function') return null;
  for (const selector of store.placeOrderSelectors) {
    try {
      const hit = target.closest(selector);
      if (hit) return hit;
    } catch {
      // invalid selector: skip it
    }
  }
  return store.placeOrderByText ? checkoutControl(target) : null;
}

/**
 * placeOrderTarget() for an event, including controls inside shadow roots (web components,
 * protection apps): if the event's target is a shadow host (a closed root shows only the host
 * to the page), the element inside it under the pointer or with focus; then the target
 * itself; then each shadow host around it. `openShadow` opens closed roots (content script:
 * chrome.dom.openOrClosedShadowRoot).
 */
export function placeOrderFromEvent(event, store, openShadow) {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  let node = path[0] ?? event.target;
  // Into shadow roots the event didn't reveal (closed), nested at most a few levels.
  for (let depth = 0; node && depth < 4; depth += 1) {
    const inner = shadowTargetOf(node, event, openShadow);
    if (!inner || inner === node) break;
    node = inner;
  }
  for (let hops = 0; node && hops < 6; hops += 1) {
    const el = node.nodeType === 1 ? node : node.parentElement;
    const hit = el ? placeOrderTarget(el, store) : null;
    if (hit) return hit;
    const root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
    node = root && root !== node && root.host ? root.host : null;
  }
  return null;
}

const CHECKOUT_TEXT_RE = /check ?out|place (my |your )?order|complete (my |your )?(order|purchase)|submit order|pay now/i;

/**
 * The checkout controls on screen (deduplicated), for the "cart seen" log: in the page and in
 * shadow roots (open, or closed ones opened by `openShadow`), including divs and paragraphs
 * labelled like checkout.
 */
export function visibleCheckoutControls(doc, store, isVisible = onScreen, openShadow) {
  const found = [];
  for (const root of [doc, ...shadowRootsIn(doc, openShadow)]) {
    const candidates = [...store.placeOrderSelectors.flatMap((s) => queryAll(root, s)), ...queryAll(root, CLICKABLE)];
    if (store.placeOrderByText) {
      for (const el of queryAll(root, 'div, p, span, li')) {
        const own = [...el.childNodes].some((n) => n.nodeType === 3 && CHECKOUT_TEXT_RE.test(n.nodeValue));
        if (own) candidates.push(el);
      }
    }
    for (const el of candidates) {
      const hit = placeOrderTarget(el, store);
      if (hit && !found.includes(hit) && isVisible(hit)) found.push(hit);
    }
  }
  return found;
}

const SUBMIT_CONTROLS = 'button:not([type]), button[type="submit"], input[type="submit"], input[type="image"]';

/**
 * True if submitting `form` places the order:
 *   - the submitter is a place-order control, or
 *   - there is no submitter (Enter in a field with no submit button, or requestSubmit()),
 *     and every submit control in the form is a place-order control.
 * A form that also has other submit buttons (Amazon's cart: Delete, Save for later; Shopify's
 * cart form posting to /cart: Update) is only intercepted through its place-order button, so
 * those keep working. A form posting to /checkout (Shopify and unknown stores) always counts.
 */
export function submitPlacesOrder(form, submitter, store) {
  if (store.placeOrderByText && formGoesToCheckout(form)) return true; // a form posting to /checkout
  if (submitter) return Boolean(placeOrderTarget(submitter, store));
  const controls = queryAll(form, SUBMIT_CONTROLS);
  const placeOrder = store.placeOrderSelectors.flatMap((s) => queryAll(form, s));
  return placeOrder.length > 0 && controls.every((c) => placeOrder.some((p) => p === c || p.contains(c)));
}
