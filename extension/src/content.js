import { detectArrival, detectArrivalSignals } from './arrival.js';
import { DETECTION_REASONS, placeOrderTarget, readItem, readTotal, submitPlacesOrder } from './detect.js';
import { MSG_SIGNAL, MSG_WARM, PAUSED_SITES_KEY } from './messages.js';
import { createOverlay } from './overlay.js';
import { findStore } from './stores.js';
import { hideSavedToast, showSavedToast } from './toast.js';

/*
 * Content script for supported stores. One controller per page:
 *   - Place-order is intercepted by click, by keyboard (Enter or Space on the control) and by
 *     form submit, in the capture phase, before the store's own handlers.
 *   - Single-page checkouts: URL changes (Navigation API, history, hash) and DOM updates are
 *     watched, so a checkout reached without a page load is still detected. One overlay at most.
 *   - Never blocks the page: if the total can't be read, the overlay can't open, the extension
 *     was updated or TradeOff is paused on this site, the event goes through untouched.
 */

const LOG = '[TradeOff]';
const INSTANCE_ATTR = 'tradeoffInstance'; // data-tradeoff-instance on <html>: the copy in charge
const DETECT_TIMEOUT_MS = 10_000;
const RETRY_THROTTLE_MS = 250;
const URL_CHECK_THROTTLE_MS = 300;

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

/** Only the newest copy of this script acts (an extension update injects a new one). */
const inCharge = () => html.dataset[INSTANCE_ATTR] === instanceId && contextAlive();

/* ---------- messages to the background (best effort, never throw) ---------- */

function send(message) {
  if (!contextAlive()) return Promise.resolve(null);
  try {
    return chrome.runtime.sendMessage(message).catch(() => null);
  } catch {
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
  send({ type: MSG_WARM }).then((reply) => {
    if (reply) console.info(`${LOG} engine warm-up (${pageType} page)`, reply.ok ? reply.result : reply.error);
  });
}

/* ---------- pause on this site (set in the toolbar popup) ---------- */

async function readPaused() {
  try {
    const { [PAUSED_SITES_KEY]: sites } = await chrome.storage.local.get(PAUSED_SITES_KEY);
    return Boolean(sites && typeof sites === 'object' && sites[location.host] === true);
  } catch {
    return false;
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
  const check = () => {
    pending = null;
    const now = routeOf(location.href);
    if (now === last) return;
    last = now;
    onChange();
  };
  const soon = () => {
    if (!pending) pending = setTimeout(check, URL_CHECK_THROTTLE_MS);
  };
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
  const onVisibility = () => {
    clearTimeout(pending);
    pending = null;
    if (document.visibilityState === 'hidden' && isActive()) {
      pending = setTimeout(() => sendSignal({ signal: 'hidden' }), HIDDEN_DELAY_MS);
    }
  };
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

/* ---------- the page controller ---------- */

function start() {
  html.dataset[INSTANCE_ATTR] = instanceId;

  let paused = false;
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
  const cleanups = [];

  const active = () => !paused && !overlayBroken && inCharge() && store !== null;

  const overlay = createOverlay({
    onDecision(choice, { goalName }) {
      decision = choice;
      decisionTotal = total;
      console.info(`${LOG} decision`, { decision: choice, total, store: store?.name });
      overlay.close();
      // "Save for 24 hours": the order stays unplaced (place-order reopens the overlay).
      if (choice === 'save') {
        sendSignal({ signal: 'saved' }); // coming back within 24 hours raises the next score
        showSavedToast({ total, goalName });
      }
    },
    onFailed() {
      overlayBroken = true;
    },
  });

  function logDetectionFailed(result, when) {
    const key = `${routeOf(location.href)}|${result.reason}|${when}`;
    if (loggedFailures.has(key)) return;
    loggedFailures.add(key);
    console.warn(
      `${LOG} detection failed: couldn't read the cart total (${DETECTION_REASONS[result.reason] ?? result.reason}). ` +
        'TradeOff stays out of the way and checkout is not blocked.',
      { store: store.name, when, url: location.href, ...(result.selector ? { selector: result.selector } : {}) }
    );
  }

  /** Opens the overlay for `found`. Returns true only if it really opened. */
  function showOverlay(found) {
    if (overlay.isOpen()) return true;
    if (found !== decisionTotal) decision = null; // a different cart: ask again
    total = found;
    hideSavedToast();
    const item = readItem(document, store);
    // Before the overlay loads, so the background knows which checkout it is scoring.
    sendSignal({ signal: 'checkout', total, item: item.slice(0, 300) });
    return overlay.open({
      total,
      store: store.name,
      item,
      arrivedVia: detectArrival(location.href, document.referrer),
    });
  }

  /** Place-order by click, key or submit. Blocks the event only once the overlay is open. */
  function intercept(event, how) {
    if (!inCharge()) {
      stop(); // an older copy after an extension update: let everything through
      return;
    }
    if (!active() || pageType !== 'checkout') return;
    const result = readTotal(document, store); // the total may have changed since load
    if (!result.total) {
      logDetectionFailed(result, `place order (${how})`);
      return;
    }
    if (decision === 'buy' && result.total === decisionTotal) return; // after "Ignore & Buy", let it through
    let opened = false;
    try {
      opened = showOverlay(result.total);
    } catch (err) {
      console.warn(`${LOG} couldn't open the overlay; checkout continues`, err);
    }
    if (!opened) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    console.info(`${LOG} place order (${how}) intercepted`, { total: result.total, store: store.name });
  }

  const onClick = (event) => {
    if (store && placeOrderTarget(event.target, store)) intercept(event, 'click');
  };
  const onKeyDown = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (event.isComposing || event.repeat) return;
    if (store && placeOrderTarget(event.target, store)) intercept(event, event.key === 'Enter' ? 'Enter key' : 'Space key');
  };
  const onSubmit = (event) => {
    if (!store || !(event.target instanceof HTMLFormElement)) return;
    if (submitPlacesOrder(event.target, event.submitter ?? null, store)) intercept(event, 'form submit');
  };

  // Capture phase on window runs before the store's own handlers.
  window.addEventListener('click', onClick, true);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('submit', onSubmit, true);
  cleanups.push(() => {
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('submit', onSubmit, true);
  });

  /** Watches the page for a total (DOM updates, throttled) until found or timed out. */
  function waitForTotal(route) {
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
      if (result) onTotalFound(route, result);
    };
    const check = (final) => {
      pendingCheck = null;
      const result = readTotal(document, store);
      if (result.total) finish(result);
      else if (final) {
        logDetectionFailed(result, 'checkout page load');
        finish(null);
      }
    };
    const observer = new MutationObserver(() => {
      if (!pendingCheck) pendingCheck = setTimeout(() => check(false), RETRY_THROTTLE_MS);
    });
    observer.observe(html, { childList: true, subtree: true, characterData: true });
    const deadline = setTimeout(() => check(true), DETECT_TIMEOUT_MS);
    stopWaiting = () => finish(null);
    check(false);
  }

  function onTotalFound(route, result) {
    if (!active() || routeOf(location.href) !== route) return;
    total = result.total;
    console.info(`${LOG} checkout detected`, { total, store: store.name, url: location.href, source: result.source });
    if (autoOpened.has(route) || (decision !== null && total === decisionTotal)) return;
    autoOpened.add(route);
    try {
      showOverlay(total); // no-op if it's already open
    } catch (err) {
      console.warn(`${LOG} couldn't open the overlay`, err);
    }
  }

  /** The page (or, in a single-page checkout, the URL) changed. */
  function onRoute() {
    stopWaiting?.();
    if (!inCharge()) {
      stop();
      return;
    }
    const url = new URL(location.href);
    store = findStore(url);
    pageType = store ? store.pageType(url) : 'unknown';
    if (!store || paused) return;

    // Impulse signals: how this page was reached. After a client-side URL change the
    // referrer is stale, so only the new URL's tags count.
    sendSignal({ signal: 'page', arrival: detectArrivalSignals(location.href, firstRoute ? document.referrer : '') });
    firstRoute = false;

    const route = routeOf(location.href);
    if ((pageType === 'product' || pageType === 'checkout') && !warmed.has(route)) {
      warmed.add(route);
      requestWarmUp(pageType);
    }
    if (pageType === 'product') console.info(`${LOG} product page detected`, { store: store.name, url: url.href });
    if (pageType === 'checkout') waitForTotal(route);
  }

  cleanups.push(watchTabSwitches(active));
  cleanups.push(watchUrl(onRoute));

  // Pause or resume from the popup takes effect at once.
  const onStorage = (changes, area) => {
    if (area !== 'local' || !changes[PAUSED_SITES_KEY] || !inCharge()) return;
    const sites = changes[PAUSED_SITES_KEY].newValue;
    const nowPaused = Boolean(sites && typeof sites === 'object' && sites[location.host] === true);
    if (nowPaused === paused) return;
    paused = nowPaused;
    console.info(`${LOG} ${paused ? 'paused' : 'resumed'} on ${location.host}`);
    if (paused) {
      stopWaiting?.();
      overlay.close();
    } else {
      onRoute();
    }
  };
  chrome.storage.onChanged.addListener(onStorage);
  cleanups.push(() => {
    try {
      chrome.storage.onChanged.removeListener(onStorage);
    } catch {
      // the extension context is gone
    }
  });

  function stop() {
    stopWaiting?.();
    for (const cleanup of cleanups.splice(0)) cleanup();
  }

  readPaused().then((value) => {
    paused = value;
    if (paused) console.info(`${LOG} paused on ${location.host} (turn it back on in the TradeOff toolbar popup)`);
    onRoute();
  });
}

try {
  start();
} catch (err) {
  console.warn(`${LOG} content script error; the page works as usual`, err);
}
