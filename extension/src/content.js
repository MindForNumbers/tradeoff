import { formatPrice, parsePrice } from './price.js';
import { showPill } from './pill.js';
import { findStore } from './stores.js';

const LOG = '[TradeOff]';
const RUN_MARKER = 'tradeoffRan'; // data-tradeoff-ran on <html>
const DETECT_TIMEOUT_MS = 10_000;
const RETRY_THROTTLE_MS = 250;

/** Reads a price from an element: an explicit data-order-total value first, then its text. */
function priceFromElement(el) {
  const attr = el.getAttribute('data-order-total');
  return parsePrice(attr) ?? parsePrice(el.textContent);
}

function totalFromSelectors(selectors) {
  for (const selector of selectors) {
    let el;
    try {
      el = document.querySelector(selector);
    } catch {
      continue; // an invalid selector should never break detection
    }
    const total = el && priceFromElement(el);
    if (total) return total;
  }
  return null;
}

/**
 * Fallback: find text containing "Order total" and read the nearest price after it,
 * looking at the label's element and up to three ancestors (the summary row).
 */
function totalFromOrderTotalLabel() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      /order\s+total/i.test(node.nodeValue) && !node.parentElement?.closest('script, style, noscript')
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP,
  });
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let el = node.parentElement;
    for (let depth = 0; el && depth < 4; depth += 1, el = el.parentElement) {
      const text = el.textContent;
      const after = text.slice(text.search(/order\s+total/i));
      const total = parsePrice(after);
      if (total) return total;
    }
  }
  return null;
}

function detectTotal(store) {
  return totalFromSelectors(store.totalSelectors) ?? totalFromOrderTotalLabel();
}

/**
 * Calls detectTotal now, then again whenever the page changes (throttled),
 * until it finds a total or the timeout passes. Resolves with the total or null.
 */
function waitForTotal(store) {
  return new Promise((resolve) => {
    const first = detectTotal(store);
    if (first) return resolve(first);

    let pending = null;
    let done = false;
    const finish = (total) => {
      if (done) return;
      done = true;
      observer.disconnect();
      clearTimeout(pending);
      clearTimeout(deadline);
      resolve(total);
    };
    const check = () => {
      pending = null;
      const total = detectTotal(store);
      if (total) finish(total);
    };
    const observer = new MutationObserver(() => {
      if (!pending) pending = setTimeout(check, RETRY_THROTTLE_MS);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    const deadline = setTimeout(() => finish(detectTotal(store)), DETECT_TIMEOUT_MS);
  });
}

async function main() {
  // Don't run twice on the same page (e.g. if the script is injected again).
  const html = document.documentElement;
  if (html.dataset[RUN_MARKER] === location.href) return;
  html.dataset[RUN_MARKER] = location.href;

  const url = new URL(location.href);
  const store = findStore(url);
  if (!store) return;

  const pageType = store.pageType(url);
  if (pageType === 'product') {
    console.info(`${LOG} product page detected`, { store: store.name, url: url.href });
    return;
  }
  if (pageType !== 'checkout') return;

  const total = await waitForTotal(store);
  if (!total) {
    console.warn(`${LOG} cart total detection failed`, { url: url.href });
    return;
  }

  console.info(`${LOG} checkout detected`, { total, store: store.name, url: url.href });
  showPill(`TradeOff is watching this checkout · ${formatPrice(total)}`);
}

main().catch((err) => console.warn(`${LOG} content script error`, err));
