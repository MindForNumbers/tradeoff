import { detectArrival, detectArrivalSignals } from './arrival.js';
import { MSG_SIGNAL, MSG_WARM } from './messages.js';
import { createOverlay } from './overlay.js';
import { parsePrice } from './price.js';
import { findStore } from './stores.js';
import { hideSavedToast, showSavedToast } from './toast.js';

const LOG = '[TradeOff]';
const RUN_MARKER = 'tradeoffRan'; // data-tradeoff-ran on <html>
const DETECT_TIMEOUT_MS = 10_000;
const RETRY_THROTTLE_MS = 250;

/* ---------- reading the page ---------- */

/** querySelectorAll that treats an invalid selector as "no match" instead of throwing. */
function queryAll(selector) {
  try {
    return [...document.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

/** Reads a price from an element: an explicit data-order-total value first, then its text. */
function priceFromElement(el) {
  const attr = el.getAttribute('data-order-total');
  return parsePrice(attr) ?? parsePrice(el.textContent);
}

function totalFromSelectors(selectors) {
  for (const selector of selectors) {
    const [el] = queryAll(selector);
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

/** First item title on the page, plus "+ N more" when there are several. */
function detectItem(store) {
  for (const selector of store.itemSelectors) {
    const titles = queryAll(selector)
      .map((el) => el.textContent.replace(/\s+/g, ' ').trim())
      .filter(Boolean);
    if (titles.length === 1) return titles[0];
    if (titles.length > 1) return `${titles[0]} + ${titles.length - 1} more`;
  }
  return '';
}

/** The place-order button (or its wrapper) that a click landed in, if any. */
function placeOrderTarget(target, store) {
  if (!(target instanceof Element)) return null;
  for (const selector of store.placeOrderSelectors) {
    try {
      const hit = target.closest(selector);
      if (hit) return hit;
    } catch {
      // invalid selector: skip it
    }
  }
  return null;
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

/* ---------- engine warm-up ---------- */

/**
 * Asks the engine (offscreen document, via the background) to load Gemini Nano now,
 * so it is warm by the time the overlay needs it. Called once per page (main() runs
 * once per URL). Never throws: warm-up is best effort.
 */
function requestWarmUp(pageType) {
  try {
    chrome.runtime
      .sendMessage({ type: MSG_WARM })
      .then((reply) => console.info(`${LOG} engine warm-up (${pageType} page)`, reply?.ok ? reply.result : reply?.error))
      .catch((err) => console.info(`${LOG} engine warm-up unavailable:`, err?.message ?? err));
  } catch (err) {
    // e.g. "Extension context invalidated" after the extension was reloaded
    console.info(`${LOG} engine warm-up unavailable:`, err?.message ?? err);
  }
}

/* ---------- impulse signals ---------- */

/**
 * Reports an impulse signal to the background, which keeps it for this tab only
 * (chrome.storage.session). Signals never go to Firestore or the cloud. Best effort:
 * never throws and never delays the page.
 */
function sendSignal(signal) {
  try {
    chrome.runtime.sendMessage({ type: MSG_SIGNAL, ...signal }).catch(() => {});
  } catch {
    // e.g. "Extension context invalidated" after the extension was reloaded
  }
}

// A visibilitychange to 'hidden' also fires when the page is unloaded (navigating to
// the next store page). Wait briefly and cancel on pagehide, so only real tab switches count.
const HIDDEN_DELAY_MS = 400;

function watchTabSwitches() {
  let pending = null;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(pending);
    pending = null;
    if (document.visibilityState === 'hidden') {
      pending = setTimeout(() => sendSignal({ signal: 'hidden' }), HIDDEN_DELAY_MS);
    }
  });
  window.addEventListener('pagehide', () => {
    clearTimeout(pending);
    pending = null;
  });
}

/* ---------- checkout flow ---------- */

function watchCheckout(store, url) {
  let total = null;
  let decision = null; // null until the user picks: 'save' | 'buy'

  const overlay = createOverlay({
    onDecision(choice, { goalName }) {
      decision = choice;
      console.info(`${LOG} decision`, { decision: choice, total, store: store.name });
      overlay.close();
      // "Save for 24 hours": the order stays unplaced (place-order clicks reopen the overlay).
      if (choice === 'save') {
        sendSignal({ signal: 'saved' }); // coming back within 24 hours raises the next score
        showSavedToast({ total, goalName });
      }
    },
  });

  const showOverlay = () => {
    if (overlay.isOpen()) return;
    hideSavedToast();
    const item = detectItem(store);
    // Before the overlay loads, so the background knows which checkout it is scoring.
    sendSignal({ signal: 'checkout', total, item: item.slice(0, 300) });
    overlay.open({
      total,
      store: store.name,
      item,
      arrivedVia: detectArrival(location.href, document.referrer),
    });
  };

  // Capture phase on window runs before the store's own click handlers.
  window.addEventListener(
    'click',
    (event) => {
      if (decision === 'buy') return; // after "Ignore & Buy", let place-order clicks through
      const button = placeOrderTarget(event.target, store);
      if (!button) return;

      total = detectTotal(store) ?? total; // the total may have changed since load
      if (!total) return; // without a total there are no facts to show: never block checkout

      event.preventDefault();
      event.stopImmediatePropagation();
      console.info(`${LOG} place-order click intercepted`, { total, store: store.name });
      showOverlay();
    },
    true
  );

  waitForTotal(store).then((found) => {
    if (!found) {
      console.warn(`${LOG} cart total detection failed`, { url: url.href });
      return;
    }
    total = found;
    console.info(`${LOG} checkout detected`, { total, store: store.name, url: url.href });
    if (decision === null) showOverlay(); // no-op if a click already opened it
  });
}

function main() {
  // Don't run twice on the same page (e.g. if the script is injected again).
  const html = document.documentElement;
  if (html.dataset[RUN_MARKER] === location.href) return;
  html.dataset[RUN_MARKER] = location.href;

  const url = new URL(location.href);
  const store = findStore(url);
  if (!store) return;

  const pageType = store.pageType(url);
  // Impulse signals: how this page was reached (the background decides whether it
  // starts a new store visit), then tab switches while the store is open.
  sendSignal({ signal: 'page', arrival: detectArrivalSignals(location.href, document.referrer) });
  watchTabSwitches();
  if (pageType === 'product' || pageType === 'checkout') requestWarmUp(pageType);

  if (pageType === 'product') {
    console.info(`${LOG} product page detected`, { store: store.name, url: url.href });
  } else if (pageType === 'checkout') {
    watchCheckout(store, url);
  }
}

try {
  main();
} catch (err) {
  console.warn(`${LOG} content script error`, err);
}
