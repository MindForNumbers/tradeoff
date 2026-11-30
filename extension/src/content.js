import {
  adapterFor,
  collectTotalCandidates,
  controlLabel,
  controlLabels,
  findCartView,
  parseShopifyCart,
  verifyPickedTotal,
} from './adapters.js';
import { reviewFindings } from '../../src/lib/urgencyReview.js';
import { detectArrival, detectArrivalSignals } from './arrival.js';
import {
  DETECTION_REASONS,
  placeOrderFromEvent,
  readItem,
  readTotal,
  submitPlacesOrder,
  visibleCheckoutControls,
} from './detect.js';
import { createGoalBar, goalBarView } from './goalBar.js';
import {
  MSG_CHECKOUT_SKIPPED,
  MSG_DECISION_STATUS,
  MSG_DESCRIBE_URGENCY,
  MSG_GOAL_PREVIEW,
  MSG_ORDER_CONFIRMED,
  MSG_PICK_TOTAL,
  MSG_SIGNAL,
  MSG_SITE_DISABLED,
  MSG_WARM,
  PAUSED_SITES_KEY,
  parseGoalPreview,
  parsePickTotalReply,
  parseUrgencyReply,
} from './messages.js';
import { confirmationPageKey, rememberedPages, shouldReportConfirmation } from './confirmations.js';
import { readConfirmationTotal } from './orderPage.js';
import { startContentTheme } from './contentTheme.js';
import { createOverlay } from './overlay.js';
import {
  buyControlFromEvent,
  cardBuyFromEvent,
  findPriceAnchor,
  metaPrice,
  pageCurrency,
  parseShopifyProduct,
  readCardPrice,
  readProductPrice,
  selectedVariantId,
  shopifyProductJsonUrl,
} from './productPage.js';
import {
  LAST_CHANCE_KEY,
  checkoutToken,
  readCheckoutSummary,
  shouldShowLastChance,
  withCartOverlay,
  withLastChance,
} from './shopifyCheckout.js';
import { UPDATED_NOTICE, createStaleGate, guard, isContextInvalidated } from './stale.js';
import { BUILT_IN_HOSTS, findStore } from './stores.js';
import { hideSavedToast, showNotice, showStatusToast } from './toast.js';
import { KIND_LABEL, SKIP_REASONS, parseEntry, statusText } from './decisionOutcome.js';
import { formatPrice, parsePrice } from './price.js';
import { findUrgency } from './urgency.js';
import { createUrgencyPill } from './urgencyPill.js';

/*
 * Content script for supported stores. One controller per page:
 *   - Place-order is intercepted by click, by keyboard (Enter or Space on the control) and by
 *     form submit, in the capture phase, before the store's own handlers.
 *   - Single-page checkouts: URL changes (Navigation API, history, hash) and DOM updates are
 *     watched, so a checkout reached without a page load is still detected. One overlay at most.
 *   - Never blocks the page: if the total can't be read, the overlay can't open or TradeOff is
 *     paused on this site, the event goes through untouched.
 *   - Stores: the built-in ones (stores.js), or on a site the user enabled, the Shopify or
 *     generic adapter (adapters.js). Those never auto-open the overlay at the cart; they step
 *     in only when a checkout button is pressed (in the page or in a cart drawer added later:
 *     the listeners are on window, so new buttons are covered without re-scanning).
 *   - Order confirmation pages (Shopify's thank-you and order status pages, Amazon's "Order
 *     placed", the demo store's confirmation): nothing is intercepted; only the order total is
 *     read and sent, so the latest "Buy anyway" decision for this store can be marked as
 *     confirmed. The order number, address, email and payment details are never read.
 *   - Shopify's checkout page (/checkouts/…): no click, key or submit is ever intercepted or
 *     read there. Instead a last-chance overlay opens once per checkout when the page opens,
 *     with the total from the order summary (shopifyCheckout.js). That covers Shop Pay, PayPal
 *     and the other express buttons, which TradeOff never holds.
 *   - The click is decided synchronously (it can't wait for a network answer), so slow totals
 *     are fetched ahead of time: Shopify's /cart.js, and for unknown stores Gemini Nano's
 *     pick of the total, on this device, checked against the page text.
 *   - Product and cart pages (I2): hovering or focusing Add to cart / Buy now (or the cart's
 *     checkout button), or a product grid card's Quick add / Add / Add+ on any page, shows the
 *     goal-damage bar beside it (goalBar.js); nothing is held there. The overlay's numbers,
 *     worked out here; the goal comes from a field-less request, so no page data leaves.
 *   - Urgency messaging (I2): product, cart and checkout pages are checked for timers, low-stock
 *     and other-shoppers notes, sale-ending banners and pre-checked add-ons (urgency.js), shown
 *     in a pill by the price and counted in the overlay. Gemini Nano describes the snippets on
 *     this device when it's ready. Nothing is written to Firestore or sent to the cloud.
 *   - TradeOff never clicks or submits anything itself; the shopper always does.
 *   - After the extension is reloaded or updated, this copy is stale: chrome.* calls throw
 *     "Extension context invalidated". Every listener, observer, timer and promise callback
 *     is guarded, so nothing throws uncaught; the copy stops its watchers, closes its overlay,
 *     and on the first place-order shows "TradeOff was updated. Refresh this page." (that one
 *     event is held so the notice is seen; the next goes through).
 */

const LOG = '[TradeOff]';

// Dev builds (npm run watch:extension, or TRADEOFF_DEV=1) log totals and page addresses; other
// builds log the same lines without them (__TRADEOFF_DEV__ is set by vite.extension.config.js).
/* global __TRADEOFF_DEV__ */
const DEV_LOGS = typeof __TRADEOFF_DEV__ !== 'undefined' && __TRADEOFF_DEV__ === true;
const SENSITIVE_LOG_KEYS = ['total', 'url', 'amount'];
/** console.info's detail, minus totals, amounts and URLs outside dev builds. */
function logDetail(detail, dev = DEV_LOGS) {
  if (dev || !detail || typeof detail !== 'object') return detail;
  return Object.fromEntries(Object.entries(detail).filter(([k]) => !SENSITIVE_LOG_KEYS.includes(k)));
}
const logInfo = (message, detail) => (detail === undefined ? console.info(message) : console.info(message, logDetail(detail)));
const INSTANCE_ATTR = 'tradeoffInstance'; // data-tradeoff-instance on <html>: the copy in charge
const DETECT_TIMEOUT_MS = 10_000;
const RETRY_THROTTLE_MS = 250;
const URL_CHECK_THROTTLE_MS = 300;
const ALIVE_CHECK_MS = 2000; // notices an extension reload even when nothing happens on the page
const LAST_CHANCE_WAIT_MS = 15_000; // how long the checkout page may take to show its order summary
const BACK_TO_CART_DELAY_MS = 1800; // after Save on the checkout page: time to read the confirmation
const CART_SCAN_MS = 1500; // "cart seen, no checkout button" check: at most this often
const CONFIRMATION_WAIT_MS = 10_000; // how long an order confirmation page may take to show its total
const CONFIRMATIONS_KEY = 'orderConfirmations'; // chrome.storage.local: { <hash of the page's address>: reportedAt }
const GOAL_PREVIEW_MAX_AGE_MS = 60_000; // the hover bar's goal: asked again after a minute
const FOCUS_AFTER_PRESS_MS = 400; // focus that follows a click is not keyboard focus
const URGENCY_FIRST_SCAN_MS = 600;
const URGENCY_SCAN_MS = 2000; // at most this often, on page changes
const URGENCY_MAX_SCANS = 30; // per page (a ticking timer changes the page every second)
const URGENCY_NANO_MAX_RUNS = 3; // per page
const URGENCY_NANO_GAP_MS = 4000;
const URGENCY_PAGES = ['product', 'checkout', 'payment'];

const html = document.documentElement;
const instanceId = Math.random().toString(36).slice(2);

/** False once the extension was reloaded or updated: chrome.* calls would throw. */
function contextAlive() {
  try {
    return Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

/** True while this copy owns the page (a newer copy of the script may take over). */
const ownsPage = () => html.dataset[INSTANCE_ATTR] === instanceId;

// Set by start(): what to do when this copy finds out it's stale.
let handleStale = () => {};
/** Wraps a callback so it never throws (see stale.js). */
const safe = (fn) => guard(fn, { onStale: () => handleStale() });

/* ---------- messages to the background (best effort, never throw) ---------- */

function send(message) {
  if (!contextAlive()) {
    handleStale();
    return Promise.resolve(null);
  }
  try {
    return chrome.runtime.sendMessage(message).catch((err) => {
      if (isContextInvalidated(err)) handleStale();
      return null;
    });
  } catch (err) {
    if (isContextInvalidated(err)) handleStale();
    return Promise.resolve(null);
  }
}

/**
 * Reports an impulse signal to the background, which keeps it for this tab only
 * (chrome.storage.session). Signals never go to Firestore or the cloud.
 */
const sendSignal = (signal) => void send({ type: MSG_SIGNAL, ...signal });

/** Asks the engine to load Gemini Nano now, so it's warm when the overlay needs it. */
function requestWarmUp(pageType) {
  send({ type: MSG_WARM }).then(
    safe((reply) => {
      if (reply) console.info(`${LOG} engine warm-up (${pageType} page)`, reply.ok ? reply.result : reply.error);
    })
  );
}

/* ---------- pause on this site (set in the toolbar popup) ---------- */

async function readPaused() {
  try {
    const { [PAUSED_SITES_KEY]: sites } = await chrome.storage.local.get(PAUSED_SITES_KEY);
    return Boolean(sites && typeof sites === 'object' && sites[location.host] === true);
  } catch (err) {
    if (isContextInvalidated(err)) handleStale();
    return false;
  }
}

/**
 * Opens a closed shadow root (content scripts only: chrome.dom.openOrClosedShadowRoot).
 * Protection apps such as Redo's Checkout+ put their checkout buttons in one.
 */
function openShadow(el) {
  try {
    return chrome.dom?.openOrClosedShadowRoot?.(el) ?? null;
  } catch {
    return null;
  }
}

/* ---------- chrome.storage.local (best effort, never throw) ---------- */

async function readLocal(key) {
  try {
    return (await chrome.storage.local.get(key))[key];
  } catch (err) {
    if (isContextInvalidated(err)) handleStale();
    return undefined;
  }
}

async function writeLocal(key, value) {
  try {
    await chrome.storage.local.set({ [key]: value });
  } catch (err) {
    if (isContextInvalidated(err)) handleStale();
  }
}

/* ---------- URL changes (single-page checkouts) ---------- */

const routeOf = (href) => {
  const u = new URL(href);
  return `${u.origin}${u.pathname}${u.search}`; // the hash doesn't change the page type
};

/** Calls onChange() after the URL changes without a page load. Returns a stop function. */
function watchUrl(onChange) {
  let last = routeOf(location.href);
  let pending = null;
  const check = safe(() => {
    pending = null;
    const now = routeOf(location.href);
    if (now === last) return;
    last = now;
    onChange();
  });
  const soon = safe(() => {
    if (!pending) pending = setTimeout(check, URL_CHECK_THROTTLE_MS);
  });
  const nav = globalThis.navigation;
  nav?.addEventListener?.('navigatesuccess', soon);
  window.addEventListener('popstate', soon);
  window.addEventListener('hashchange', soon);
  // history.pushState() fires no event in this isolated world; the DOM update that follows does.
  const observer = new MutationObserver(soon);
  observer.observe(html, { childList: true, subtree: true });
  return () => {
    clearTimeout(pending);
    nav?.removeEventListener?.('navigatesuccess', soon);
    window.removeEventListener('popstate', soon);
    window.removeEventListener('hashchange', soon);
    observer.disconnect();
  };
}

/* ---------- tab switches ---------- */

// A visibilitychange to 'hidden' also fires when the page is unloaded (navigating to
// the next store page). Wait briefly and cancel on pagehide, so only real tab switches count.
const HIDDEN_DELAY_MS = 400;

function watchTabSwitches(isActive) {
  let pending = null;
  const onVisibility = safe(() => {
    clearTimeout(pending);
    pending = null;
    if (document.visibilityState === 'hidden' && isActive()) {
      pending = setTimeout(
        safe(() => sendSignal({ signal: 'hidden' })),
        HIDDEN_DELAY_MS
      );
    }
  });
  const onPageHide = () => {
    clearTimeout(pending);
    pending = null;
  };
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', onPageHide);
  return () => {
    clearTimeout(pending);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pagehide', onPageHide);
  };
}

/* ---------- stores ---------- */

/**
 * The store for this page: a built-in store by URL, or (on a site the user enabled) the
 * Shopify or generic adapter. Null on a built-in store's host outside its store pages
 * (e.g. the dashboard on localhost).
 */
function resolveStore(url) {
  const builtIn = findStore(url);
  if (builtIn) return { ...builtIn, kind: 'builtin', autoOpen: true, interceptAnywhere: false };
  if (BUILT_IN_HOSTS.includes(url.host)) return null;
  return adapterFor(document, url);
}

/* ---------- Shopify's cart JSON, fetched ahead of the click ---------- */

const CART_REFRESH_DELAYS_MS = [900, 2500]; // after a cart change: Shopify updates by AJAX
const CART_MAX_AGE_MS = 120_000;

function createShopifyCart() {
  let data = null;
  let fetchedAt = 0;
  let startedAt = 0;
  let lastChangeAt = 0;
  let inflight = null;
  let failures = 0;
  const timers = new Set();

  function refresh() {
    if (inflight || failures >= 5) return;
    const started = Date.now();
    inflight = fetch('/cart.js', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        const parsed = parseShopifyCart(json);
        if (!parsed) throw new Error('not a Shopify cart');
        data = parsed;
        fetchedAt = Date.now();
        startedAt = started;
        failures = 0;
      })
      .catch(() => {
        failures += 1;
      })
      .finally(() => {
        inflight = null;
      });
  }

  return {
    refresh,
    /** Something that can change the cart happened (a click, an input, a form submit). */
    changed() {
      lastChangeAt = Date.now();
      for (const delay of CART_REFRESH_DELAYS_MS) {
        const t = setTimeout(() => {
          timers.delete(t);
          refresh();
        }, delay);
        timers.add(t);
      }
    },
    /** The last cart: { total, reason, item, fresh, age } or null. fresh: fetched after the last change. */
    read() {
      if (!data) return null;
      return { ...data, fresh: startedAt > lastChangeAt, age: Date.now() - fetchedAt };
    },
    stop() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}

/* ---------- Shopify's product JSON (the hover goal bar's price) ---------- */

const PRODUCT_JSON_CACHE = 60;

/**
 * GET /products/<handle>.js (same origin, read-only), cached per product: the product page's
 * own JSON, fetched ahead, and a grid card's when the card shows no readable price.
 */
function createProductJson() {
  const cache = new Map(); // jsonUrl -> Promise<json | null>
  let current = null;
  let currentData = null;
  let failures = 0;

  function load(jsonUrl) {
    if (!jsonUrl) return Promise.resolve(null);
    if (cache.has(jsonUrl)) return cache.get(jsonUrl);
    if (failures >= 5) return Promise.resolve(null);
    const pending = fetch(jsonUrl, { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => (json && typeof json === 'object' ? json : null))
      .catch(() => null)
      .then((json) => {
        if (!json) {
          failures += 1;
          cache.delete(jsonUrl); // may try again later
        }
        return json;
      });
    cache.set(jsonUrl, pending);
    if (cache.size > PRODUCT_JSON_CACHE) cache.delete(cache.keys().next().value);
    return pending;
  }

  return {
    load,
    /** This product page's JSON, fetched ahead of the hover. */
    refresh(pageUrl) {
      const jsonUrl = shopifyProductJsonUrl(pageUrl);
      if (jsonUrl === current) return;
      current = jsonUrl;
      currentData = null;
      load(jsonUrl).then((json) => {
        if (current === jsonUrl) currentData = json;
      });
    },
    read: () => currentData,
  };
}

/* ---------- unknown stores: Gemini Nano picks the total, on this device ---------- */

const NANO_MIN_GAP_MS = 8000;
const NANO_MAX_RUNS = 4; // per page

function createNanoTotals(isActive) {
  let picked = null; // { total, text }
  let lastRun = 0;
  let runs = 0;
  let inflight = false;
  let lastReason = 'not run';

  function maybeRun() {
    if (!isActive() || inflight || runs >= NANO_MAX_RUNS || Date.now() - lastRun < NANO_MIN_GAP_MS) return;
    const candidates = collectTotalCandidates(document);
    if (candidates.length === 0) {
      lastReason = 'no "Total" or "Subtotal" snippets on the page';
      return;
    }
    inflight = true;
    runs += 1;
    lastRun = Date.now();
    // The snippets go to the extension's offscreen document only; never to the cloud.
    send({ type: MSG_PICK_TOTAL, candidates })
      .then(
        safe((reply) => {
          const result = reply?.ok ? parsePickTotalReply(reply.result) : null;
          if (!result) {
            lastReason = 'no answer from the extension';
            return;
          }
          if (!result.answer) {
            lastReason = `Gemini Nano: ${result.reason}`;
            return;
          }
          const verified = verifyPickedTotal(result.answer, candidates, document.body?.innerText ?? '');
          if (verified) {
            picked = verified;
            lastReason = 'ok';
            logInfo(`${LOG} total picked on this device by Gemini Nano and found on the page`, { total: verified.total });
          } else {
            lastReason = "Gemini Nano's answer isn't on the page, so it was ignored";
            console.info(`${LOG} ${lastReason}`);
          }
        })
      )
      .finally(() => {
        inflight = false;
      });
  }

  return {
    maybeRun,
    /** The picked total if its amount is still on the page; null otherwise. */
    read() {
      if (!picked) return null;
      const still = verifyPickedTotal(picked.text, collectTotalCandidates(document), document.body?.innerText ?? '');
      return still ?? null;
    },
    reason: () => lastReason,
  };
}

/* ---------- the page controller ---------- */

function start() {
  html.dataset[INSTANCE_ATTR] = instanceId;

  let paused = false;
  let stale = false; // the extension was reloaded or updated since this copy started
  let overlayBroken = false; // the overlay failed to load once: stay out of the way on this page
  let firstRoute = true;
  let store = null;
  let pageType = 'unknown';
  let total = null;
  let decision = null; // 'save' | 'buy' for decisionTotal, or null
  let decisionTotal = null;
  let stopWaiting = null;
  const autoOpened = new Set(); // routes where the overlay already opened by itself
  const warmed = new Set();
  const loggedFailures = new Set();
  const watchers = []; // stopped when stale or superseded
  const listeners = []; // the place-order listeners: removed when nothing is left to do
  const staleGate = createStaleGate();

  const active = () =>
    !paused && !stale && !overlayBroken && ownsPage() && store !== null && pageType !== 'payment' && pageType !== 'confirmation';
  const realStore = () => store !== null && store.kind !== 'builtin';
  // Shopify's checkout (payment) page or an order confirmation page: nothing there is
  // intercepted or read, except the order summary (last-chance overlay) or the order total
  // (confirmation). Every input listener checks this first.
  const onPaymentPage = () => pageType === 'payment' || pageType === 'confirmation';
  const confirmationTried = new Set(); // confirmation routes handled on this page
  const lastChanceTried = new Set(); // "<host>/<checkout token>" handled on this page
  const shopifyCart = createShopifyCart();
  const shopifyProduct = createProductJson();
  startContentTheme(); // light / dark for the overlay and the widgets: the user's setting
  const goalBar = createGoalBar();
  const urgencyPill = createUrgencyPill();
  watchers.push(() => goalBar.destroy(), () => urgencyPill.destroy());
  const nanoTotals = createNanoTotals(() => active() && realStore());
  watchers.push(() => shopifyCart.stop());

  /*
   * What the toast says about the last decision on this page: "Saving…" at once, then the
   * background's answer (decisionOutcome.js): "Saved ✓" once Firestore confirms the write, or
   * "Not saved: <reason>". The title stays the one shown at the choice.
   */
  let decisionToast = null; // { title, extra, timer } while waiting for this page's status
  const NO_ANSWER_MS = 40_000;

  function showDecisionStatus(entry) {
    const fresh = decisionToast;
    clearTimeout(fresh?.timer);
    decisionToast = null;
    const title = fresh?.title ?? `Your choice: ${KIND_LABEL[entry.kind] ?? 'Decision'}`;
    const saved = entry.status === 'saved';
    const sub = saved && fresh?.extra ? `${statusText(entry)} · ${fresh.extra}` : statusText(entry);
    showStatusToast({ title, sub, state: saved ? 'ok' : entry.status === 'pending' ? 'pending' : 'bad' });
    // Still queued in Firestore: its final status follows (tradeoff:decision-settled), same title.
    if (entry.status === 'pending') decisionToast = { title, extra: fresh?.extra ?? null, timer: null };
    logInfo(`${LOG} decision status: ${entry.status}${entry.reason ? ` (${entry.reason})` : ''}`);
  }

  function showDecisionPending({ title, extra = null, sent }) {
    clearTimeout(decisionToast?.timer);
    decisionToast = null;
    if (!sent) {
      showStatusToast({ title, sub: 'Not saved: signed out', state: 'bad' });
      return;
    }
    const timer = setTimeout(
      safe(() => {
        if (decisionToast?.timer === timer) showDecisionStatus({ at: Date.now(), kind: 'unknown', status: 'not-saved', reason: 'no-answer' });
      }),
      NO_ANSWER_MS
    );
    decisionToast = { title, extra, timer };
    showStatusToast({ title, sub: extra ? `Saving your choice… · ${extra}` : 'Saving your choice…', state: 'pending' });
  }

  /** "TradeOff skipped this checkout: <reason>", and a line in the popup's log. */
  function reportSkipped(reason) {
    if (!Object.hasOwn(SKIP_REASONS, reason)) return;
    console.info(`${LOG} checkout skipped: ${reason}`);
    if (!decisionToast) showStatusToast({ title: 'TradeOff skipped this checkout', sub: SKIP_REASONS[reason], state: 'bad', showMs: 5000 });
    if (reason !== 'extension-updated') send({ type: MSG_CHECKOUT_SKIPPED, reason });
  }

  const overlay = createOverlay({
    onDecision: safe((choice, { goalName, sent }) => {
      decision = choice;
      decisionTotal = total;
      logInfo(`${LOG} decision`, { decision: choice, total, store: store?.name });
      overlay.close();
      const heldBack = goalName ? `Held back ${formatPrice(total)} for ${goalName}` : `Held back ${formatPrice(total)}`;
      // "Wait 24 hours": the order stays unplaced (place-order reopens the overlay).
      if (choice === 'save') {
        sendSignal({ signal: 'saved' }); // coming back within 24 hours raises the next score
        if (onPaymentPage()) {
          // Last chance on the checkout page: leave the checkout by going back to the cart.
          // Nothing in the checkout form is touched; this is an ordinary navigation.
          showDecisionPending({ title: heldBack, extra: 'Taking you back to your cart…', sent });
          const cartUrl = new URL('/cart', location.origin).href;
          setTimeout(
            safe(() => {
              if (onPaymentPage() && !stale) location.assign(cartUrl);
            }),
            BACK_TO_CART_DELAY_MS
          );
        } else {
          showDecisionPending({ title: heldBack, extra: 'Come back in 24 hours if you still want it.', sent });
        }
      } else {
        // "Buy anyway" closes the overlay; the toast shows whether the choice was saved.
        showDecisionPending({ title: 'Buy anyway', sent });
      }
    }),
    onFailed() {
      overlayBroken = true;
    },
  });

  function stopWatchers() {
    stopWaiting?.();
    for (const stop of watchers.splice(0)) stop();
  }

  function stopAll() {
    stopWatchers();
    for (const remove of listeners.splice(0)) remove();
  }

  /** The extension was reloaded or updated: stop cleanly; place-order shows the notice once. */
  handleStale = () => {
    if (stale) return;
    stale = true;
    stopWatchers();
    try {
      overlay.close();
    } catch {
      // the frame is already gone
    }
    console.info(`${LOG} the extension was updated, so this page's copy of TradeOff stopped. Refresh to use it again.`);
  };

  function logDetectionFailed(result, when) {
    const key = `${routeOf(location.href)}|${result.reason}|${when}`;
    if (loggedFailures.has(key)) return;
    loggedFailures.add(key);
    console.warn(
      `${LOG} detection failed: couldn't read the cart total (${DETECTION_REASONS[result.reason] ?? result.reason}). ` +
        'TradeOff stays out of the way and checkout is not blocked.',
      logDetail({
        store: store.name,
        when,
        url: location.href,
        ...(result.selector ? { selector: result.selector } : {}),
        ...(result.nano ? { geminiNano: result.nano } : {}),
      })
    );
  }

  /**
   * The total to show, read synchronously at the moment of the click:
   *   Shopify: /cart.js if fetched after the last cart change, else the page, else a recent /cart.js
   *   others:  the page (selectors, then "Total" labels), then Gemini Nano's checked pick
   * Returns { total, source, item? } or { total: null, reason, ... }.
   */
  function currentTotal() {
    if (store.kind === 'shopify') {
      const cart = shopifyCart.read();
      if (cart?.fresh) return cart.total ? { total: cart.total, source: '/cart.js', item: cart.item } : { total: null, reason: cart.reason };
    }
    const fromPage = readTotal(document, store);
    if (fromPage.total) return fromPage;
    if (store.kind === 'shopify') {
      const cart = shopifyCart.read();
      if (cart && cart.age < CART_MAX_AGE_MS) {
        return cart.total ? { total: cart.total, source: '/cart.js (recent)', item: cart.item } : { total: null, reason: cart.reason };
      }
    }
    if (realStore()) {
      const picked = nanoTotals.read();
      if (picked) return { total: picked.total, source: 'Gemini Nano on this device' };
      return { ...fromPage, nano: nanoTotals.reason() };
    }
    return fromPage;
  }

  /**
   * Opens the overlay for `found`. Returns true if the frame was added (so the click can be
   * held). onShown() runs later, only once the overlay has loaded and is on screen: anything
   * recorded as "shown" is recorded there, never here.
   */
  function showOverlay(found, knownItem, onShown) {
    if (overlay.isOpen()) return true;
    if (found !== decisionTotal) decision = null; // a different cart: ask again
    total = found;
    hideSavedToast();
    hideBar();
    const item = knownItem || readItem(document, store);
    // Before the overlay loads, so the background knows which checkout it is scoring.
    sendSignal({ signal: 'checkout', total, item: item.slice(0, 300) });
    if (stale) return false; // sending found out the extension was updated
    const opened = overlay.open({
      total,
      store: store.name,
      item,
      arrivedVia: detectArrival(location.href, document.referrer),
      urgency: urgencyForOverlay(),
      onShown: safe(() => onShown?.()),
    });
    return opened;
  }

  function rememberCartOverlay(amount) {
    const host = location.host;
    readLocal(LAST_CHANCE_KEY).then(
      safe((state) => writeLocal(LAST_CHANCE_KEY, withCartOverlay(state, { host, total: amount })))
    );
  }

  const block = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  /** A stale copy: the first place-order shows the "updated" notice, later ones go through. */
  function staleIntercept(event) {
    if (!ownsPage()) {
      stopAll(); // a newer copy of the script runs this page
      return;
    }
    if (staleGate.onPlaceOrder() === 'notice') {
      block(event);
      showNotice({
        title: UPDATED_NOTICE.title,
        sub: UPDATED_NOTICE.sub,
        actionLabel: UPDATED_NOTICE.action,
        onAction: () => location.reload(),
      });
      return;
    }
    stopAll(); // the notice was shown: from now on this copy does nothing
  }

  /**
   * The amount on the clicked control, if its label has one ("Checkout+ | $597.68": the cart
   * plus a protection add-on, which /cart.js doesn't include yet). Null otherwise.
   */
  function amountOnControl(control) {
    if (!control || !realStore()) return null;
    const label = controlLabel(control).replace(/\s+/g, ' ').trim();
    return label.length <= 80 ? parsePrice(label) : null;
  }

  /** Place-order by click, key or submit. Blocks the event only once the overlay is open. */
  function intercept(event, how, control = null) {
    if (!stale && !contextAlive()) handleStale();
    if (stale) {
      staleIntercept(event);
      return;
    }
    if (!ownsPage()) {
      stopAll(); // a newer copy of the script runs this page
      return;
    }
    if (!active() || (pageType !== 'checkout' && !store.interceptAnywhere)) {
      if (store && pageType === 'checkout') reportSkipped(paused ? 'paused' : overlayBroken ? 'overlay-failed' : 'extension-updated');
      return;
    }
    const onControl = amountOnControl(control);
    // Read now: it may have changed. With the button's amount, the items still come from the
    // cart (Shopify's /cart.js), so the decision doesn't say just "A purchase".
    const result = onControl
      ? { total: onControl, source: 'checkout button label', item: store.kind === 'shopify' ? shopifyCart.read()?.item : undefined }
      : currentTotal();
    if (!result.total) {
      logDetectionFailed(result, `place order (${how})`);
      nanoTotals.maybeRun(); // maybe ready next time
      reportSkipped('no-total');
      return;
    }
    if (decision === 'buy' && result.total === decisionTotal) return; // after "Buy anyway", let it through
    let opened = false;
    try {
      // Remembered (for 10 minutes) only once the overlay is really on screen, so the checkout
      // page doesn't ask again for the same amount.
      const cartTotal = result.total;
      opened = showOverlay(result.total, result.item, () => {
        if (realStore() && !onPaymentPage()) rememberCartOverlay(cartTotal);
      });
    } catch (err) {
      if (isContextInvalidated(err)) {
        handleStale();
        staleIntercept(event);
        return;
      }
      console.warn(`${LOG} couldn't open the overlay; checkout continues`, err);
    }
    if (!opened) {
      if (!stale) reportSkipped('overlay-busy');
      return;
    }
    block(event);
    logInfo(`${LOG} place order (${how}) intercepted`, { total: result.total, store: store.name, source: result.source });
  }

  // Each listener first returns on the checkout (payment) page, before looking at the event,
  // so nothing typed or pressed there is ever read.
  const onClick = safe((event) => {
    if (!store || onPaymentPage()) return;
    const control = placeOrderFromEvent(event, store, openShadow);
    if (control) intercept(event, 'click', control);
  });
  // Some checkout buttons act on the press itself, before any click: protection apps built on
  // react-aria (Redo's Checkout+) navigate on pointerup and no click follows. So a primary
  // press on a checkout control is intercepted at pointerdown too: the overlay opens and
  // covers the button before the press completes. Its click is then held as usual.
  const onPointerDown = safe((event) => {
    if (!store || onPaymentPage()) return;
    if (event.button !== 0 || event.isPrimary === false) return;
    const control = placeOrderFromEvent(event, store, openShadow);
    if (control) intercept(event, 'press', control);
  });
  const onKeyDown = safe((event) => {
    if (!store || onPaymentPage()) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.isComposing || event.repeat) return;
    const control = placeOrderFromEvent(event, store, openShadow);
    if (control) intercept(event, event.key === 'Enter' ? 'Enter key' : 'Space key', control);
  });
  const onSubmit = safe((event) => {
    if (!store || onPaymentPage() || !(event.target instanceof HTMLFormElement)) return;
    if (submitPlacesOrder(event.target, event.submitter ?? null, store)) intercept(event, 'form submit', event.submitter ?? null);
  });

  // Capture phase on window runs before the store's own handlers.
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('submit', onSubmit, true);
  listeners.push(() => {
    window.removeEventListener('pointerdown', onPointerDown, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('submit', onSubmit, true);
  });

  // Real stores: get slow totals ready before the click. Pointing at (or focusing) a checkout
  // button refreshes Shopify's cart and lets Gemini Nano look for the total; anything that
  // can change the cart (clicks, edits, submits) refreshes the cart shortly after.
  const onApproach = safe((event) => {
    if (onPaymentPage() || !realStore() || !active() || !placeOrderFromEvent(event, store, openShadow)) return;
    if (store.kind === 'shopify') shopifyCart.refresh();
    if (!readTotal(document, store).total) nanoTotals.maybeRun();
  });
  const onCartChange = safe((event) => {
    if (onPaymentPage() || store?.kind !== 'shopify' || !active()) return;
    if (event.type === 'click' && placeOrderFromEvent(event, store, openShadow)) return;
    shopifyCart.changed();
  });
  for (const type of ['pointerover', 'focusin']) window.addEventListener(type, onApproach, true);
  for (const type of ['click', 'change', 'submit']) window.addEventListener(type, onCartChange, true);
  watchers.push(() => {
    for (const type of ['pointerover', 'focusin']) window.removeEventListener(type, onApproach, true);
    for (const type of ['click', 'change', 'submit']) window.removeEventListener(type, onCartChange, true);
  });

  // The user turned TradeOff off on this site in the popup: stop now, not at the next reload.
  const onExtensionMessage = (message, sender) => {
    if (sender?.id !== chrome.runtime.id) return;
    if (message?.type === MSG_DECISION_STATUS) {
      const entry = parseEntry(message.entry);
      if (entry && !stale && ownsPage()) safe(showDecisionStatus)(entry);
      return;
    }
    if (message?.type !== MSG_SITE_DISABLED) return;
    console.info(`${LOG} turned off on ${location.host}`);
    try {
      overlay.close();
    } catch {
      // already gone
    }
    stopAll();
  };
  chrome.runtime.onMessage.addListener(onExtensionMessage);
  listeners.push(() => {
    try {
      chrome.runtime.onMessage.removeListener(onExtensionMessage);
    } catch {
      // the extension context is gone
    }
  });

  /**
   * Watches the page for a total (DOM updates, throttled) until found or timed out.
   * Defaults: a built-in store's checkout page. The last-chance overlay passes its own reader.
   */
  function waitForTotal(
    route,
    {
      read = () => readTotal(document, store),
      onFound = (result) => onTotalFound(route, result),
      onGiveUp = () => {},
      when = 'checkout page load',
      timeoutMs = DETECT_TIMEOUT_MS,
    } = {}
  ) {
    stopWaiting?.();
    let pendingCheck = null;
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      observer.disconnect();
      clearTimeout(pendingCheck);
      clearTimeout(deadline);
      stopWaiting = null;
      if (result) onFound(result);
    };
    const check = safe((final) => {
      pendingCheck = null;
      const result = read();
      if (result.total) finish(result);
      else if (final) {
        logDetectionFailed(result, when);
        finish(null);
        onGiveUp();
      }
    });
    const observer = new MutationObserver(
      safe(() => {
        if (!pendingCheck) pendingCheck = setTimeout(() => check(false), RETRY_THROTTLE_MS);
      })
    );
    observer.observe(html, { childList: true, subtree: true, characterData: true });
    const deadline = setTimeout(() => check(true), timeoutMs);
    stopWaiting = () => finish(null);
    check(false);
  }

  function onTotalFound(route, result) {
    if (!active() || routeOf(location.href) !== route) return;
    total = result.total;
    logInfo(`${LOG} checkout detected`, { total, store: store.name, url: location.href, source: result.source });
    if (autoOpened.has(route) || (decision !== null && total === decisionTotal)) return;
    autoOpened.add(route);
    try {
      showOverlay(total); // no-op if it's already open
    } catch (err) {
      if (isContextInvalidated(err)) handleStale();
      else console.warn(`${LOG} couldn't open the overlay`, err);
    }
  }

  /* ----- the hover goal-damage bar (product and cart pages) ----- */

  let barControl = null; // the control the bar is shown for
  let lastPressAt = 0;
  let goalPreview = null; // { at, value: parseGoalPreview() result }
  let goalPreviewLoading = null;

  /** The selected goal (signed in) or { signedIn: false }; cached for a minute. */
  function loadGoalPreview() {
    if (goalPreview && Date.now() - goalPreview.at < GOAL_PREVIEW_MAX_AGE_MS) return Promise.resolve(goalPreview.value);
    // No fields: the price and the page stay here.
    goalPreviewLoading ??= send({ type: MSG_GOAL_PREVIEW })
      .then((reply) => {
        const value = (reply?.ok ? parseGoalPreview(reply.result) : null) ?? { signedIn: false };
        goalPreview = { at: Date.now(), value };
        return value;
      })
      .finally(() => {
        goalPreviewLoading = null;
      });
    return goalPreviewLoading;
  }

  /** The product's price on a product page (Shopify: the product JSON for the selected variant first). */
  function productPrice() {
    if (store.kind === 'shopify') {
      const currency = pageCurrency(document);
      if (currency && currency !== 'USD') return null;
      const product = parseShopifyProduct(shopifyProduct.read(), selectedVariantId(document, new URL(location.href)));
      if (product) return product.price;
      const meta = metaPrice(document);
      if (meta) return meta;
    }
    return readProductPrice(document, store).price;
  }

  /**
   * A product grid card's price (collection, search, recommendations): the card's own current
   * price; else, on Shopify, the product JSON from the card's product link (same origin only).
   */
  function cardPrice({ card, productUrl }) {
    const fromCard = readCardPrice(card).price;
    if (fromCard) return Promise.resolve(fromCard);
    const currency = store.kind === 'shopify' ? shopifyCart.read()?.currency : null;
    if (store.kind !== 'shopify' || productUrl.origin !== location.origin || (currency && currency !== 'USD')) return Promise.resolve(null);
    return shopifyProduct
      .load(shopifyProductJsonUrl(productUrl))
      .then((json) => parseShopifyProduct(json, productUrl.searchParams.get('variant'))?.price ?? null);
  }

  /**
   * The control the bar is for and what it would cost (a number, or a promise of one):
   *   a grid card's Quick add / Add / Add+ (any page)   that card's price
   *   Add to cart / Buy now on a product page           the product's price
   *   the checkout button on a cart page                the cart total
   */
  function barTargetFor(event) {
    const card = cardBuyFromEvent(event, store, new URL(location.href));
    if (card) return { control: card.control, price: () => cardPrice(card) };
    if (pageType === 'product') {
      const control = buyControlFromEvent(event, store);
      return control && { control, price: productPrice };
    }
    if (pageType === 'checkout') {
      const control = placeOrderFromEvent(event, store, openShadow);
      return control && { control, price: () => amountOnControl(control) ?? currentTotal().total ?? null };
    }
    return null;
  }

  function hideBar() {
    barControl = null;
    goalBar.hide();
  }

  function showBar({ control, price }, how) {
    barControl = control;
    Promise.all([Promise.resolve(price()), loadGoalPreview()]).then(
      safe(([amount, preview]) => {
        if (barControl !== control) return;
        if (!amount || !active() || overlay.isOpen()) {
          barControl = null;
          return;
        }
        const view = goalBarView({
          price: amount,
          goal: preview.signedIn ? preview.goal : null,
          monthlySavings: preview.signedIn ? preview.monthlySavings : undefined,
          signedIn: preview.signedIn,
        });
        goalBar.show(control, view, { announce: how === 'focus' });
      })
    );
  }

  // Shown on hover or keyboard focus; gone on mouse-out, blur, Escape, a press or a scroll.
  const onBarEnter = safe((event) => {
    if (!store || onPaymentPage()) return;
    if (!active() || overlay.isOpen()) return;
    if (event.type === 'focusin' && Date.now() - lastPressAt < FOCUS_AFTER_PRESS_MS) return;
    const target = barTargetFor(event);
    if (target && target.control !== barControl) showBar(target, event.type === 'focusin' ? 'focus' : 'hover');
  });
  const onBarLeave = safe((event) => {
    if (!barControl || onPaymentPage()) return;
    if (event.relatedTarget instanceof Node && barControl.contains(event.relatedTarget)) return;
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
    if (path.includes(barControl)) hideBar();
  });
  const onBarDismiss = safe((event) => {
    if (!store || onPaymentPage()) return;
    if (event.type === 'pointerdown') lastPressAt = Date.now();
    else if (event.key !== 'Escape') return;
    if (barControl) hideBar();
  });
  const onBarScroll = safe(() => {
    if (barControl) hideBar();
  });
  for (const type of ['pointerover', 'focusin']) window.addEventListener(type, onBarEnter, true);
  for (const type of ['pointerout', 'focusout']) window.addEventListener(type, onBarLeave, true);
  for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, onBarDismiss, true);
  window.addEventListener('scroll', onBarScroll, { capture: true, passive: true });
  window.addEventListener('resize', onBarScroll);
  watchers.push(() => {
    for (const type of ['pointerover', 'focusin']) window.removeEventListener(type, onBarEnter, true);
    for (const type of ['pointerout', 'focusout']) window.removeEventListener(type, onBarLeave, true);
    for (const type of ['pointerdown', 'keydown']) window.removeEventListener(type, onBarDismiss, true);
    window.removeEventListener('scroll', onBarScroll, { capture: true });
    window.removeEventListener('resize', onBarScroll);
  });

  /* ----- urgency messaging (product, cart and checkout pages) ----- */

  const urgency = {
    route: null,
    scans: 0,
    candidates: [],
    findings: [],
    reviews: new Map(), // candidate key -> { urgency, phrase } from Gemini Nano, or null (no answer)
    touched: new WeakSet(), // checkboxes the shopper changed
    firstSeen: new WeakMap(), // checkbox -> checked when first seen
    nanoRuns: 0,
    nanoLast: 0,
    nanoBusy: false,
    nanoOff: false, // Gemini Nano isn't available here: patterns only
    logged: '',
  };
  let urgencyTimer = null;

  const urgencyAllowed = () => !paused && !stale && ownsPage() && store !== null && URGENCY_PAGES.includes(pageType);

  /** Checks the page now and updates the pill. Returns the findings. */
  function scanUrgency() {
    if (!urgencyAllowed()) {
      urgency.findings = [];
      urgencyPill.destroy();
      return [];
    }
    const route = routeOf(location.href);
    if (route !== urgency.route) {
      urgency.route = route;
      urgency.scans = 0;
      urgency.nanoRuns = 0;
    }
    urgency.scans += 1;
    const candidates = findUrgency(document, { pageType, touched: urgency.touched, firstSeen: urgency.firstSeen });
    urgency.candidates = candidates;
    const review = candidates.flatMap((c, i) => (urgency.reviews.get(c.key) ? [{ index: i + 1, ...urgency.reviews.get(c.key) }] : []));
    urgency.findings = reviewFindings(candidates, review);
    urgencyPill.update(urgency.findings, findPriceAnchor(document, store, pageType));
    const summary = urgency.findings.map((f) => `${f.kind}:${f.source}`).join(',');
    if (summary !== urgency.logged) {
      urgency.logged = summary;
      if (urgency.findings.length) {
        console.info(`${LOG} urgency messaging detected · ${urgency.findings.length} (on this device)`, {
          store: store.name,
          kinds: urgency.findings.map((f) => f.kind),
          described: urgency.findings.some((f) => f.source === 'gemini-nano') ? 'Gemini Nano on this device' : 'pattern checks only',
        });
      }
    }
    describeUrgency();
    return urgency.findings;
  }

  /** Asks Gemini Nano (on this device) to confirm and describe snippets it hasn't seen yet. */
  function describeUrgency() {
    const pending = urgency.candidates.filter((c) => !urgency.reviews.has(c.key));
    if (!pending.length || urgency.nanoBusy || urgency.nanoOff || urgency.nanoRuns >= URGENCY_NANO_MAX_RUNS) return;
    const wait = urgency.nanoLast + URGENCY_NANO_GAP_MS - Date.now();
    if (wait > 0) {
      scanUrgencySoon(wait + 50);
      return;
    }
    urgency.nanoBusy = true;
    urgency.nanoRuns += 1;
    urgency.nanoLast = Date.now();
    const batch = pending.slice(0, 8);
    // Only the matched snippets, never the page; the background sends them to Gemini Nano on this device.
    send({ type: MSG_DESCRIBE_URGENCY, candidates: batch.map((c) => ({ kind: c.kind, text: c.text })) })
      .then(
        safe((reply) => {
          const result = reply?.ok ? parseUrgencyReply(reply.result) : null;
          if (!result?.items) {
            const reason = result?.reason ?? reply?.error?.message ?? 'no answer';
            if (['not-available', 'disabled', 'unreadable', 'error'].includes(reason) || !result) urgency.nanoOff = true;
            console.info(`${LOG} urgency: Gemini Nano isn't ready (${reason}), so the pattern checks are shown as they are`);
            return;
          }
          for (const item of result.items) {
            const c = batch[item.index - 1];
            if (c) urgency.reviews.set(c.key, { urgency: item.urgency, phrase: item.phrase });
          }
          for (const c of batch) if (!urgency.reviews.has(c.key)) urgency.reviews.set(c.key, null);
          scanUrgency();
        })
      )
      .finally(() => {
        urgency.nanoBusy = false;
      });
  }

  function scanUrgencySoon(delay = URGENCY_SCAN_MS) {
    if (urgencyTimer) return;
    urgencyTimer = setTimeout(
      safe(() => {
        urgencyTimer = null;
        if (urgency.route === routeOf(location.href) && urgency.scans >= URGENCY_MAX_SCANS) return;
        scanUrgency();
      }),
      delay
    );
  }

  /** The kinds to count in the overlay: this page's findings (checked now if not yet). */
  function urgencyForOverlay() {
    if (!urgencyAllowed()) return [];
    const findings = urgency.route === routeOf(location.href) && urgency.scans > 0 ? urgency.findings : scanUrgency();
    return findings.map((f) => f.kind);
  }

  // A checkbox the shopper changed is theirs, not pre-checked.
  const onBoxChange = safe((event) => {
    if (!store || onPaymentPage()) return;
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox') return;
    urgency.touched.add(box);
    clearTimeout(urgencyTimer);
    urgencyTimer = null;
    scanUrgency();
  });
  window.addEventListener('change', onBoxChange, true);
  const urgencyObserver = new MutationObserver(
    safe(() => {
      if (urgencyAllowed()) scanUrgencySoon();
    })
  );
  urgencyObserver.observe(html, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['checked', 'aria-checked', 'hidden'] });
  watchers.push(() => {
    window.removeEventListener('change', onBoxChange, true);
    urgencyObserver.disconnect();
    clearTimeout(urgencyTimer);
  });

  /* ----- last chance: Shopify's checkout page ----- */

  /**
   * Once per checkout: waits for the order summary, then shows the overlay (holds nothing).
   * Called again when the checkout rewrites its URL; a wait cut short that way starts over.
   */
  function lastChance() {
    const token = checkoutToken(new URL(location.href));
    const key = `${location.host}/${token}`;
    if (lastChanceTried.has(key)) return;
    if (!warmed.has(key)) {
      warmed.add(key);
      requestWarmUp('checkout');
    }
    const sameCheckout = () => onPaymentPage() && checkoutToken(new URL(location.href)) === token;
    waitForTotal(routeOf(location.href), {
      read: () => readCheckoutSummary(document),
      onFound: (summary) => {
        lastChanceTried.add(key);
        if (sameCheckout()) openLastChance(token, summary);
      },
      onGiveUp: () => lastChanceTried.add(key),
      when: 'checkout page (last chance)',
      timeoutMs: LAST_CHANCE_WAIT_MS,
    });
  }

  async function openLastChance(token, summary) {
    const host = location.host;
    const canShow = () => !paused && !stale && !overlayBroken && ownsPage() && store !== null && onPaymentPage();
    if (!canShow()) return;
    const verdict = shouldShowLastChance(await readLocal(LAST_CHANCE_KEY), {
      host,
      token,
      total: summary.total,
      subtotal: summary.subtotal,
    });
    if (!verdict.show) {
      logInfo(`${LOG} last-chance overlay skipped: ${verdict.reason}`, { store: store.name, total: summary.total });
      return;
    }
    if (!canShow() || checkoutToken(new URL(location.href)) !== token) return;
    // Recorded as shown for this checkout only once the overlay has loaded and is on screen.
    const onShown = async () => {
      logInfo(`${LOG} last chance: overlay shown on the checkout page (no payment button is held)`, {
        total: summary.total,
        store: store.name,
        source: 'order summary',
      });
      await writeLocal(LAST_CHANCE_KEY, withLastChance(await readLocal(LAST_CHANCE_KEY), { host, token, total: summary.total }));
    };
    try {
      if (!showOverlay(summary.total, summary.item, onShown)) console.info(`${LOG} last-chance overlay couldn't open; checkout continues`);
    } catch (err) {
      if (isContextInvalidated(err)) handleStale();
      else console.warn(`${LOG} couldn't open the last-chance overlay; checkout continues`, err);
    }
  }

  /* ----- order confirmation: mark the latest "Buy anyway" as confirmed ----- */

  function orderConfirmation() {
    const route = routeOf(location.href);
    if (confirmationTried.has(route)) return;
    waitForTotal(route, {
      read: () => readConfirmationTotal(document, store), // the order total only
      onFound: (result) => {
        confirmationTried.add(route);
        reportConfirmation(result.total);
      },
      onGiveUp: () => {
        confirmationTried.add(route);
        reportConfirmation(null);
      },
      when: 'order confirmation page',
      timeoutMs: CONFIRMATION_WAIT_MS,
    });
  }

  /**
   * Sends only the total (or null). Once per confirmation page: a reload, or reopening the page
   * from history, confirms nothing twice; a new order (a new confirmation page) is reported even
   * with the same total at the same store. Only a hash of the page's address is remembered.
   */
  async function reportConfirmation(orderTotal) {
    if (stale || !ownsPage() || paused) return;
    const now = Date.now();
    const key = await confirmationPageKey(location.href);
    const seen = rememberedPages(await readLocal(CONFIRMATIONS_KEY), now);
    const navigationType = performance.getEntriesByType?.('navigation')?.[0]?.type ?? 'navigate';
    const verdict = shouldReportConfirmation({ navigationType, key, seen });
    if (!verdict.report) {
      logInfo(`${LOG} order confirmation page: not reported (${verdict.reason})`, { store: store.name, total: orderTotal });
      return;
    }
    const reply = await send({ type: MSG_ORDER_CONFIRMED, total: orderTotal });
    const result = reply?.ok ? reply.result : null;
    if (result?.confirmed) {
      logInfo(`${LOG} order confirmation page: your "Buy anyway" decision is now marked as bought`, { store: store.name, total: orderTotal });
      await writeLocal(CONFIRMATIONS_KEY, { ...seen, [key]: now });
    } else {
      logInfo(`${LOG} order confirmation page: nothing marked (${result?.reason ?? reply?.error?.message ?? 'no answer'})`, {
        store: store.name,
        total: orderTotal,
      });
    }
  }

  /* ----- "cart seen, but no checkout button found" ----- */

  // Checks (throttled, on DOM changes) whether a cart is on screen and has a checkout button
  // TradeOff recognises. Logs once per page: the button it found, or a warning if none.
  function watchCarts() {
    let pending = null;
    let missingSince = 0;
    const logged = new Set();
    const scan = safe(() => {
      pending = null;
      if (!realStore() || !active()) return;
      const view = findCartView(document);
      const cart = store.kind === 'shopify' ? shopifyCart.read() : null;
      if (!view || cart?.reason === 'empty-cart') {
        missingSince = 0;
        return;
      }
      const route = routeOf(location.href);
      const buttons = visibleCheckoutControls(document, store, undefined, openShadow);
      if (buttons.length > 0) {
        missingSince = 0;
        if (logged.has(`${route}|found`)) return;
        logged.add(`${route}|found`);
        const labels = buttons.slice(0, 3).map((b) => controlLabel(b).replace(/\s+/g, ' ').trim().slice(0, 60));
        console.info(`${LOG} cart seen; checkout button ready`, { store: store.name, button: labels.join(' / ') });
        return;
      }
      // Drawers render in steps: only warn if the button is still missing on the next check.
      if (!missingSince) {
        missingSince = Date.now();
        soon();
        return;
      }
      if (Date.now() - missingSince < CART_SCAN_MS || logged.has(`${route}|missing`)) return;
      logged.add(`${route}|missing`);
      console.warn(
        `${LOG} cart seen, but no checkout button found: TradeOff can't step in on this cart, so checkout works as usual.`,
        { store: store.name, cart: view.selector, url: location.href, buttonsInCart: controlLabels(view.element) }
      );
    });
    const soon = () => {
      if (!pending) pending = setTimeout(scan, CART_SCAN_MS);
    };
    const observer = new MutationObserver(safe(soon));
    observer.observe(html, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'hidden', 'class', 'aria-hidden', 'aria-expanded'],
    });
    soon();
    return () => {
      clearTimeout(pending);
      observer.disconnect();
    };
  }

  /** The page (or, in a single-page checkout, the URL) changed. */
  function onRoute() {
    stopWaiting?.();
    hideBar();
    if (!ownsPage()) {
      stopAll();
      return;
    }
    if (!contextAlive()) {
      handleStale();
      return;
    }
    const url = new URL(location.href);
    store = resolveStore(url);
    pageType = store ? store.pageType(url) : 'unknown';
    clearTimeout(urgencyTimer);
    urgencyTimer = null;
    if (!store || paused || stale) {
      urgencyPill.destroy();
      return;
    }
    if (URGENCY_PAGES.includes(pageType)) scanUrgencySoon(URGENCY_FIRST_SCAN_MS);
    else urgencyPill.destroy();
    if (pageType === 'confirmation') {
      orderConfirmation(); // reads only the order total; nothing is intercepted here
      return;
    }
    if (pageType === 'payment') {
      if (store.kind === 'shopify') {
        lastChance(); // shows the overlay once when the page opens; never holds a payment button
      } else {
        console.info(`${LOG} payment page: TradeOff doesn't run here`, { store: store.name });
      }
      return;
    }

    // Impulse signals: how this page was reached. After a client-side URL change the
    // referrer is stale, so only the new URL's tags count.
    sendSignal({ signal: 'page', arrival: detectArrivalSignals(location.href, firstRoute ? document.referrer : '') });
    firstRoute = false;

    const route = routeOf(location.href);
    if ((pageType === 'product' || pageType === 'checkout') && !warmed.has(route)) {
      warmed.add(route);
      requestWarmUp(pageType);
    }
    if (pageType === 'product') logInfo(`${LOG} product page detected`, { store: store.name, url: url.href });
    if (realStore()) {
      console.info(`${LOG} ${store.kind === 'shopify' ? 'Shopify store' : 'store'} detected`, { store: store.name, pageType });
      if (store.kind === 'shopify') shopifyCart.refresh();
      if (store.kind === 'shopify' && pageType === 'product') shopifyProduct.refresh(url);
      if (pageType === 'checkout' && !readTotal(document, store).total && store.kind !== 'shopify') nanoTotals.maybeRun();
    } else if (pageType === 'checkout' && store.autoOpen) {
      waitForTotal(route);
    }
  }

  /*
   * Back / Forward can restore this page from Chrome's back/forward cache, with this copy's memory
   * intact: the overlay already opened by itself here, and "Buy anyway" already chosen for this
   * total. Kept, that memory let "Place your order" go straight through with no overlay and no
   * decision saved (Buy anyway, Place order, Back, Place order again). A restored page is a new
   * visit: forget the earlier choice and handle the page again, so the overlay asks again.
   */
  const onPageShow = safe((event) => {
    if (!event.persisted || stale || !ownsPage()) return;
    decision = null;
    decisionTotal = null;
    autoOpened.clear();
    logInfo(`${LOG} page restored by Back / Forward: TradeOff treats it as a new visit`, { store: store?.name ?? null });
    onRoute();
  });
  window.addEventListener('pageshow', onPageShow);
  watchers.push(() => window.removeEventListener('pageshow', onPageShow));

  watchers.push(watchTabSwitches(active));
  watchers.push(watchUrl(onRoute));
  watchers.push(watchCarts());

  // Notices an extension reload even if nothing happens on the page (e.g. closes an open overlay).
  const aliveTimer = setInterval(
    safe(() => {
      if (!contextAlive()) handleStale();
    }),
    ALIVE_CHECK_MS
  );
  watchers.push(() => clearInterval(aliveTimer));

  // Pause or resume from the popup takes effect at once.
  const onStorage = safe((changes, area) => {
    if (area !== 'local' || !changes[PAUSED_SITES_KEY] || stale || !ownsPage()) return;
    const sites = changes[PAUSED_SITES_KEY].newValue;
    const nowPaused = Boolean(sites && typeof sites === 'object' && sites[location.host] === true);
    if (nowPaused === paused) return;
    paused = nowPaused;
    console.info(`${LOG} ${paused ? 'paused' : 'resumed'} on ${location.host}`);
    if (paused) {
      stopWaiting?.();
      overlay.close();
      hideBar();
      urgencyPill.destroy();
    } else {
      onRoute();
    }
  });
  chrome.storage.onChanged.addListener(onStorage);
  watchers.push(() => {
    try {
      chrome.storage.onChanged.removeListener(onStorage);
    } catch {
      // the extension context is gone
    }
  });

  // A decision made just before this page loaded (Buy anyway, then Place order): its status
  // couldn't reach the page that was navigating away, so it's shown here.
  function askMissedStatus() {
    if (!resolveStore(new URL(location.href))) return;
    send({ type: MSG_DECISION_STATUS }).then(
      safe((reply) => {
        const entries = Array.isArray(reply?.result?.entries) ? reply.result.entries.map(parseEntry).filter(Boolean) : [];
        if (entries.length && !decisionToast) showDecisionStatus(entries[0]);
      })
    );
  }

  readPaused().then(
    safe((value) => {
      askMissedStatus();
      paused = value;
      if (paused) console.info(`${LOG} paused on ${location.host} (turn it back on in the TradeOff toolbar popup)`);
      onRoute();
    })
  );
}

try {
  start();
} catch (err) {
  if (isContextInvalidated(err)) console.info(`${LOG} the extension was updated; refresh this page to use TradeOff.`);
  else console.warn(`${LOG} content script error; the page works as usual`, err);
}
