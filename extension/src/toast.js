import { formatPrice } from './price.js';

/*
 * The short "Saved $X toward <goal>" confirmation shown on the store page after
 * "Save for 24 hours". Lives in a closed shadow root, so the page's CSS can't reach
 * it, and disappears by itself. Text is set with textContent only.
 */

const HOST_ID = 'tradeoff-toast-host';
const SHOW_MS = 6000;

const CSS = `
  :host { all: initial; }
  .toast {
    position: fixed; left: 50%; bottom: 24px; z-index: 2147483647;
    transform: translateX(-50%);
    display: flex; align-items: center; gap: 12px;
    max-width: min(420px, calc(100vw - 32px)); box-sizing: border-box;
    padding: 12px 12px 12px 14px; border-radius: 16px;
    background: rgba(24, 24, 27, 0.97); border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 20px 40px rgba(0, 0, 0, 0.35);
    font: 14px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #fafafa;
    animation: in 180ms ease-out;
  }
  .check {
    flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 999px;
    background: rgba(16, 185, 129, 0.15); color: #6ee7b7;
  }
  .text { min-width: 0; }
  .title { font-weight: 600; overflow-wrap: anywhere; }
  .sub { color: #a1a1aa; font-size: 12px; margin-top: 2px; }
  button {
    flex: none; margin-left: 4px; width: 28px; height: 28px; border: 0; border-radius: 8px;
    background: transparent; color: #a1a1aa; font-size: 18px; line-height: 1; cursor: pointer;
  }
  button:hover { background: rgba(255, 255, 255, 0.08); color: #fafafa; }
  button:focus-visible { outline: 2px solid #6ee7b7; outline-offset: 2px; }
  @keyframes in { from { opacity: 0; transform: translate(-50%, 8px); } }
  @media (prefers-reduced-motion: reduce) { .toast { animation: none; } }
`;

let current = null;

export function hideSavedToast() {
  current?.remove();
  current = null;
}

/** Shows "Saved $249.99 toward Stocks" (or "Saved $249.99" without a goal). */
export function showSavedToast({ total, goalName }) {
  hideSavedToast();

  const host = document.createElement('div');
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = CSS;

  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const check = document.createElement('span');
  check.className = 'check';
  check.setAttribute('aria-hidden', 'true');
  check.textContent = '✓';

  const text = document.createElement('div');
  text.className = 'text';
  const title = document.createElement('div');
  title.className = 'title';
  title.textContent = goalName ? `Saved ${formatPrice(total)} toward ${goalName}` : `Saved ${formatPrice(total)}`;
  const sub = document.createElement('div');
  sub.className = 'sub';
  sub.textContent = 'Come back in 24 hours if you still want it.';
  text.append(title, sub);

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.textContent = '×';
  dismiss.addEventListener('click', hideSavedToast);

  toast.append(check, text, dismiss);
  root.append(style, toast);
  document.documentElement.append(host);
  current = host;

  const timer = setTimeout(() => {
    if (current === host) hideSavedToast();
  }, SHOW_MS);
  host.addEventListener('pointerenter', () => clearTimeout(timer), { once: true }); // keep it while hovered
  return host;
}
