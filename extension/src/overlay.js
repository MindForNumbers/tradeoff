import { themePreference } from './contentTheme.js';
import { DECISIONS, MSG_CLOSE, MSG_DECISION, MSG_READY, PARAM, parseToastGoalName } from './messages.js';

export const FRAME_ID = 'tradeoff-overlay-frame';
export const FRAME_LABEL = 'TradeOff: before you buy';
// If the overlay page hasn't said it's ready by then, remove the frame so it can't
// leave an empty layer over the store (e.g. the extension was updated mid-checkout).
const READY_TIMEOUT_MS = 8000;

// Inline !important styles so the store's CSS can't move, hide or restyle the frame.
const FRAME_STYLE = [
  'all: initial',
  'position: fixed',
  'inset: 0',
  'width: 100vw',
  'height: 100vh',
  'margin: 0',
  'padding: 0',
  'border: 0',
  'display: block',
  'visibility: visible',
  'opacity: 1',
  'z-index: 2147483647',
  'background: transparent',
  'color-scheme: normal', // a mismatched color-scheme makes Chrome paint the frame opaque
  // The overlay page dims the store; only the parent document can blur it.
  'backdrop-filter: blur(4px)',
  '-webkit-backdrop-filter: blur(4px)',
]
  .map((rule) => `${rule} !important`)
  .join('; ');

/** This extension's origin, or null once the extension was reloaded (getURL then throws). */
function extensionOrigin() {
  try {
    return chrome.runtime.getURL('').replace(/\/$/, '');
  } catch {
    return null;
  }
}

/** True if the frame is in the page and not hidden (by the store's CSS or by removal). */
function frameDisplayed(frame) {
  if (!frame?.isConnected) return false;
  if (typeof frame.checkVisibility === 'function' && !frame.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const rect = typeof frame.getBoundingClientRect === 'function' ? frame.getBoundingClientRect() : null;
  // jsdom (tests) has no layout: a zero rect there doesn't mean hidden.
  return !rect || rect.width > 0 || rect.height > 0 || typeof frame.checkVisibility !== 'function';
}

/**
 * Shows overlay.html in a full-viewport iframe and relays its messages.
 * Returns { open, close, isOpen }.
 * open({ ..., onShown }) calls onShown() once, when the overlay page has loaded (its "ready"
 * message, from our own frame and origin) and the frame is still in the page and visible.
 * That, not open() returning true, is when the overlay counts as shown.
 * onDecision(decision, { goalName, sent }) is called with 'save' or 'buy' after verifying the
 * sender. goalName (save only, may be null) is for the page's "Held back $X for …" toast.
 * onFailed() is called if the overlay never loads; the frame is already gone by then.
 * open() returns false (and shows nothing) if any TradeOff overlay is already on the page.
 */
export function createOverlay({ onDecision, onFailed }) {
  let frame = null;
  let restoreFocusTo = null;
  let restoreOverflow = null;
  let readyTimer = null;
  let shownCallback = null;
  const origin = extensionOrigin(); // worked out now: a stale script can't call chrome.* later

  function onMessage(event) {
    // Only trust messages from our own iframe, served from this extension.
    if (!frame || event.source !== frame.contentWindow) return;
    if (!origin || event.origin !== origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === MSG_READY) {
      clearTimeout(readyTimer);
      readyTimer = null;
      const onShown = shownCallback;
      shownCallback = null;
      if (onShown && frameDisplayed(frame)) onShown();
    } else if (data.type === MSG_DECISION && DECISIONS.includes(data.decision)) {
      // sent: false when the overlay knew the user was signed out, so nothing was sent to be saved.
      onDecision(data.decision, { goalName: data.decision === 'save' ? parseToastGoalName(data.goalName) : null, sent: data.sent !== false });
    } else if (data.type === MSG_CLOSE) {
      close();
    }
  }

  function open({ total, store, item, arrivedVia, urgency = [], onShown }) {
    if (isOpen()) return false;
    // Never two overlays: another copy of this script (e.g. after an extension update) may own one.
    if (document.getElementById(FRAME_ID)) return false;

    const query = new URLSearchParams({
      [PARAM.total]: String(total),
      [PARAM.store]: store ?? '',
      [PARAM.item]: item ?? '',
      [PARAM.arrivedVia]: arrivedVia ?? '',
      [PARAM.urgency]: Array.isArray(urgency) ? urgency.slice(0, 8).join(',') : '',
      [PARAM.parentOrigin]: location.origin,
      [PARAM.theme]: themePreference(), // the user's setting, so the overlay paints in it at once
    });

    frame = document.createElement('iframe');
    frame.id = FRAME_ID;
    // The frame's accessible name. aria-label, not title: title also shows a hover tooltip.
    // Inside, the dialog is labelled by its heading (role="dialog", aria-labelledby).
    frame.setAttribute('aria-label', FRAME_LABEL);
    frame.setAttribute('style', FRAME_STYLE);
    frame.setAttribute('allowtransparency', 'true');
    // Delegate the Prompt API (Gemini Nano) to the cross-origin overlay frame. Must be set
    // before src, because the permissions policy is fixed when the frame starts loading.
    frame.setAttribute('allow', 'language-model');
    frame.src = `${chrome.runtime.getURL('overlay.html')}?${query}`;
    // Move keyboard focus into the overlay once it has loaded.
    frame.addEventListener('load', () => frame?.focus(), { once: true });

    restoreFocusTo = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    restoreOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden'; // stop the store page scrolling underneath

    shownCallback = typeof onShown === 'function' ? onShown : null;
    window.addEventListener('message', onMessage);
    document.documentElement.append(frame);
    readyTimer = setTimeout(() => {
      readyTimer = null;
      console.warn('[TradeOff] the overlay did not load, so it was removed and checkout continues as usual.');
      close();
      onFailed?.();
    }, READY_TIMEOUT_MS);
    return true;
  }

  function close() {
    if (!frame) return;
    clearTimeout(readyTimer);
    readyTimer = null;
    shownCallback = null;
    window.removeEventListener('message', onMessage);
    frame.remove();
    frame = null;
    document.documentElement.style.overflow = restoreOverflow ?? '';
    restoreFocusTo?.focus?.({ preventScroll: true });
    restoreFocusTo = null;
  }

  /** True while our frame is in the page. If the store removed it, clean up: it's not open. */
  function isOpen() {
    if (frame && frame.isConnected === false) close();
    return frame !== null;
  }

  return { open, close, isOpen };
}
