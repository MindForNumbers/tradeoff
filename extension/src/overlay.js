import { DECISIONS, MSG_CLOSE, MSG_DECISION, PARAM, parseToastGoalName } from './messages.js';

const FRAME_ID = 'tradeoff-overlay-frame';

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

const extensionOrigin = () => chrome.runtime.getURL('').replace(/\/$/, '');

/**
 * Shows overlay.html in a full-viewport iframe and relays its messages.
 * Returns { open, close, isOpen }.
 * onDecision(decision, { goalName }) is called with 'save' or 'buy' after verifying the
 * sender. goalName (save only, may be null) is for the page's "Saved $X toward …" toast.
 */
export function createOverlay({ onDecision }) {
  let frame = null;
  let restoreFocusTo = null;
  let restoreOverflow = null;

  function onMessage(event) {
    // Only trust messages from our own iframe, served from this extension.
    if (!frame || event.source !== frame.contentWindow) return;
    if (event.origin !== extensionOrigin()) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === MSG_DECISION && DECISIONS.includes(data.decision)) {
      onDecision(data.decision, { goalName: data.decision === 'save' ? parseToastGoalName(data.goalName) : null });
    } else if (data.type === MSG_CLOSE) {
      close();
    }
  }

  function open({ total, store, item, arrivedVia }) {
    if (frame) return;

    const query = new URLSearchParams({
      [PARAM.total]: String(total),
      [PARAM.store]: store ?? '',
      [PARAM.item]: item ?? '',
      [PARAM.arrivedVia]: arrivedVia ?? '',
      [PARAM.parentOrigin]: location.origin,
    });

    frame = document.createElement('iframe');
    frame.id = FRAME_ID;
    frame.title = 'TradeOff: before you buy';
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

    window.addEventListener('message', onMessage);
    document.documentElement.append(frame);
  }

  function close() {
    if (!frame) return;
    window.removeEventListener('message', onMessage);
    frame.remove();
    frame = null;
    document.documentElement.style.overflow = restoreOverflow ?? '';
    restoreFocusTo?.focus?.({ preventScroll: true });
    restoreFocusTo = null;
  }

  return { open, close, isOpen: () => frame !== null };
}
