import { classifyPriceText } from './detect.js';

/*
 * The last-chance overlay on Shopify's checkout page (/checkouts/…).
 *
 * When the checkout page opens, TradeOff reads the order total from the order summary and shows
 * the overlay once per checkout. It never holds, clicks or watches any payment button, so it
 * also covers Shop Pay, PayPal and the other express buttons on that page.
 *
 * Privacy: only the text of the order summary's table cells is read (role="rowheader",
 * role="cell", the line items' names), with textContent, which never includes what is typed
 * into a field. Nothing typed into the checkout form is ever read: no input, select or
 * textarea, no .value, no key or input events.
 *
 * Pure helpers, unit-tested with a sample checkout page; content.js does the DOM waiting and
 * keeps the state in chrome.storage.local under LAST_CHANCE_KEY.
 */

/**
 * chrome.storage.local: { cart: [{ host, total, at }], checkouts: { "<host>/<token>@<total>": at } }
 * A checkout counts as shown only once the overlay was on screen (content.js writes it from
 * the overlay's onShown). The total is part of the key: the same checkout with a different
 * cart (Shopify keeps the checkout id for a cart) is asked about again.
 */
export const LAST_CHANCE_KEY = 'lastChance';
/** An overlay at the cart for the same total within this time means no second one at checkout. */
export const CART_OVERLAY_WINDOW_MS = 10 * 60 * 1000;
/** How long a shown checkout is remembered (once per checkout, also across reloads). */
export const CHECKOUT_MEMORY_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_CART_ENTRIES = 20;
const MAX_CHECKOUT_ENTRIES = 50;

const CHECKOUT_TOKEN_RE = /\/checkouts\/(?:[a-z]{1,3}\/)?([A-Za-z0-9_-]{8,128})/;

/** The checkout's id from its URL (/checkouts/cn/<token>/…), or the path if there is none. */
export function checkoutToken(url) {
  const match = CHECKOUT_TOKEN_RE.exec(url.pathname);
  return match ? match[1] : url.pathname.slice(0, 200);
}

const TOTAL_RE = /^(order\s+)?total(\s+due)?$/i;
const SUBTOTAL_RE = /^subtotal\b/i; // also "Subtotal · 2 items"
const SUMMARY_LABEL_RE = /cost summary|order summary|summary|totals?/i;

const textOf = (el) => (el?.textContent ?? '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();

/** The accessible name of a role="table": its aria-labelledby text or aria-label. */
function tableLabel(table) {
  const ids = (table.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
  const byId = ids.map((id) => textOf(table.ownerDocument.getElementById(id))).join(' ');
  return byId || table.getAttribute('aria-label') || '';
}

/** Order-summary tables first (Cost summary, Order summary), then any other role="table". */
function summaryTables(doc) {
  const tables = [...doc.querySelectorAll('[role="table"]')];
  return [...tables.filter((t) => SUMMARY_LABEL_RE.test(tableLabel(t))), ...tables.filter((t) => !SUMMARY_LABEL_RE.test(tableLabel(t)))];
}

/** "Total" and "Subtotal" rows of the order summary: { total, subtotal, reason } (numbers or null). */
function readMoneyLines(doc) {
  let total = null;
  let subtotal = null;
  let reason = null;
  for (const table of summaryTables(doc)) {
    for (const row of table.querySelectorAll('[role="row"]')) {
      const header = textOf(row.querySelector('[role="rowheader"]'));
      const cell = row.querySelector('[role="cell"]');
      if (!header || !cell) continue;
      if (TOTAL_RE.test(header) && total === null) {
        const result = classifyPriceText(textOf(cell));
        if (result.total) total = result.total;
        else reason ??= result.reason;
      } else if (SUBTOTAL_RE.test(header) && subtotal === null) {
        subtotal = classifyPriceText(textOf(cell)).total ?? null;
      }
    }
    if (total !== null) break;
  }
  if (total === null) {
    // Older checkout layout: the amount due has its value in cents in a data attribute.
    const due = doc.querySelector('[data-checkout-payment-due-target]');
    const cents = Number(due?.getAttribute('data-checkout-payment-due-target'));
    if (Number.isInteger(cents) && cents > 0) total = cents / 100;
    else if (due) reason ??= classifyPriceText(textOf(due)).reason;
  }
  return { total, subtotal, reason };
}

/** Line item names from the order summary's cart table ("Shopping cart"). */
function readItemNames(doc) {
  const names = [];
  for (const table of doc.querySelectorAll('[role="table"]')) {
    const label = tableLabel(table) || table.closest('section[aria-label]')?.getAttribute('aria-label') || '';
    if (!/cart|item|product/i.test(label)) continue;
    for (const row of table.querySelectorAll('[role="row"]')) {
      const name = [...row.querySelectorAll('[role="cell"] p')].map(textOf).find((t) => t && /\p{L}/u.test(t) && !/\$\s?\d/.test(t));
      if (name && !names.includes(name)) names.push(name.slice(0, 200));
    }
    if (names.length) break;
  }
  if (names.length === 0) {
    for (const el of doc.querySelectorAll('.product__description__name')) {
      const name = textOf(el);
      if (name && !names.includes(name)) names.push(name.slice(0, 200));
    }
  }
  return names;
}

/**
 * Reads the checkout's order summary. Returns { total, subtotal, item } or
 * { total: null, reason } with a DETECTION_REASONS key.
 */
export function readCheckoutSummary(doc) {
  const { total, subtotal, reason } = readMoneyLines(doc);
  if (!total) return { total: null, reason: reason ?? 'no-total-element' };
  const names = readItemNames(doc);
  const item = names.length === 0 ? '' : names.length === 1 ? names[0] : `${names[0]} + ${names.length - 1} more`;
  return { total, subtotal, item };
}

/**
 * The order total on an order confirmation page, and nothing else: { total } or
 * { total: null, reason }. Shopify's thank-you and order status pages show the same order
 * summary ("Total" row); other stores' pages are read by `fallback(doc)` (labels such as
 * "Order total"). The order number, address, email and payment details are never read.
 */
export function readOrderTotal(doc, fallback = () => ({ total: null, reason: 'no-total-element' })) {
  const { total, reason } = readMoneyLines(doc);
  if (total) return { total };
  const other = fallback(doc);
  return other?.total ? { total: other.total } : { total: null, reason: other?.reason ?? reason ?? 'no-total-element' };
}

/* ---------- once per checkout, and not right after the cart's overlay ---------- */

const isHost = (v) => typeof v === 'string' && v.length > 0 && v.length <= 253 && /^[a-z0-9.-]+(:\d+)?$/i.test(v);
const isAmount = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v < 1e9;
const isTime = (v) => Number.isInteger(v) && v > 0;

/** A clean copy of the stored state (anything malformed is dropped). */
export function parseLastChanceState(raw, now = Date.now()) {
  const cart = Array.isArray(raw?.cart)
    ? raw.cart
        .filter((e) => e && isHost(e.host) && isAmount(e.total) && isTime(e.at) && now - e.at < CART_OVERLAY_WINDOW_MS && e.at <= now)
        .slice(-MAX_CART_ENTRIES)
        .map(({ host, total, at }) => ({ host, total, at }))
    : [];
  const checkouts = {};
  if (raw?.checkouts && typeof raw.checkouts === 'object') {
    const entries = Object.entries(raw.checkouts)
      .filter(([key, at]) => typeof key === 'string' && key.length <= 400 && isTime(at) && now - at < CHECKOUT_MEMORY_MS && at <= now)
      .sort((a, b) => a[1] - b[1])
      .slice(-MAX_CHECKOUT_ENTRIES);
    for (const [key, at] of entries) checkouts[key] = at;
  }
  return { cart, checkouts };
}

const sameAmount = (a, b) => isAmount(a) && isAmount(b) && Math.abs(a - b) < 0.005;

/**
 * Whether to show the last-chance overlay. Returns { show: true } or { show: false, reason }.
 * Not shown twice for one checkout, and not if the overlay appeared at this store's cart within
 * the last 10 minutes for the same amount (the checkout's total or its subtotal).
 */
const checkoutKey = (host, token, total) => `${host}/${token}@${Number(total).toFixed(2)}`;

export function shouldShowLastChance(state, { host, token, total, subtotal, now = Date.now() }) {
  const clean = parseLastChanceState(state, now);
  if (clean.checkouts[checkoutKey(host, token, total)]) return { show: false, reason: 'already shown for this checkout' };
  const recent = clean.cart.find((e) => e.host === host && (sameAmount(e.total, total) || sameAmount(e.total, subtotal)));
  if (recent) {
    const minutes = Math.max(1, Math.round((now - recent.at) / 60_000));
    return { show: false, reason: `the overlay already appeared at the cart for this amount ${minutes} min ago` };
  }
  return { show: true };
}

/** The state after the overlay was shown (on screen) at a cart (for the 10-minute rule). */
export function withCartOverlay(state, { host, total, now = Date.now() }) {
  const clean = parseLastChanceState(state, now);
  return { ...clean, cart: [...clean.cart, { host, total, at: now }].slice(-MAX_CART_ENTRIES) };
}

/** The state after the last-chance overlay was shown (on screen) for a checkout. */
export function withLastChance(state, { host, token, total, now = Date.now() }) {
  const clean = parseLastChanceState(state, now);
  return parseLastChanceState({ ...clean, checkouts: { ...clean.checkouts, [checkoutKey(host, token, total)]: now } }, now);
}
