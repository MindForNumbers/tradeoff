import { formatPrice } from './price.js';
import { SHADOW_THEME_CSS, themeHost } from './contentTheme.js';

/*
 * The short "Held back $X for <goal>" confirmation shown on the store page after
 * "Wait 24 hours". Lives in a closed shadow root, so the page's CSS can't reach
 * it, and disappears by itself. Text is set with textContent only.
 */

const HOST_ID = 'tradeoff-toast-host';
const SHOW_MS = 6000;

const CSS = `
  :host { all: initial; }
  ${SHADOW_THEME_CSS}
  .toast {
    position: fixed; left: 50%; bottom: 24px; z-index: 2147483647;
    transform: translateX(-50%);
    display: flex; align-items: center; gap: 12px;
    max-width: min(420px, calc(100vw - 32px)); box-sizing: border-box;
    padding: 12px 12px 12px 14px; border-radius: 16px;
    background: var(--to-surface); border: 1px solid var(--to-border);
    box-shadow: 0 20px 40px var(--to-shadow);
    font: 14px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--to-text);
    animation: in 180ms ease-out;
  }
  .check {
    flex: none; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 999px;
    background: var(--to-accent-bg); color: var(--to-accent);
  }
  .info .check, .bad .check { background: var(--to-warn-bg); color: var(--to-warn); }
  .pending .check { background: var(--to-hover); color: var(--to-muted); }
  .text { min-width: 0; }
  .title { font-weight: 600; overflow-wrap: anywhere; }
  .sub { color: var(--to-muted); font-size: 12px; margin-top: 2px; }
  .dismiss {
    flex: none; margin-left: 4px; width: 28px; height: 28px; border: 0; border-radius: 8px;
    background: transparent; color: var(--to-muted); font-size: 18px; line-height: 1; cursor: pointer;
  }
  .dismiss:hover { background: var(--to-hover); color: var(--to-text); }
  .action {
    flex: none; border: 0; border-radius: 10px; padding: 7px 12px; cursor: pointer;
    background: var(--to-action-bg); color: var(--to-action-text); font: 600 13px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  .action:hover { background: var(--to-action-hover); }
  button:focus-visible { outline: 2px solid var(--to-accent); outline-offset: 2px; }
  @keyframes in { from { opacity: 0; transform: translate(-50%, 8px); } }
  @media (prefers-reduced-motion: reduce) { .toast { animation: none; } }
`;

let current = null;

export function hideSavedToast() {
  current?.remove();
  current = null;
}

/**
 * Shows a toast: a title, a line below it, an optional action button and a dismiss button.
 * Text is set with textContent only. Disappears after `showMs` unless hovered.
 */
function showToast({ title, sub, icon = '✓', tone = 'ok', actionLabel, onAction, showMs = SHOW_MS }) {
  hideSavedToast();

  const host = document.createElement('div');
  host.id = HOST_ID;
  themeHost(host); // the user's light / dark setting, not the store's
  const root = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = CSS;

  const toast = document.createElement('div');
  toast.className = `toast ${tone}`;
  toast.setAttribute('role', 'status');
  toast.setAttribute('aria-live', 'polite');

  const check = document.createElement('span');
  check.className = 'check';
  check.setAttribute('aria-hidden', 'true');
  check.textContent = icon;

  const text = document.createElement('div');
  text.className = 'text';
  const titleEl = document.createElement('div');
  titleEl.className = 'title';
  titleEl.textContent = title;
  const subEl = document.createElement('div');
  subEl.className = 'sub';
  subEl.textContent = sub;
  text.append(titleEl, subEl);
  toast.append(check, text);

  if (actionLabel && onAction) {
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'action';
    action.textContent = actionLabel;
    action.addEventListener('click', onAction);
    toast.append(action);
  }

  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss');
  dismiss.textContent = '×';
  dismiss.addEventListener('click', hideSavedToast);
  toast.append(dismiss);

  root.append(style, toast);
  document.documentElement.append(host);
  current = host;

  const timer = setTimeout(() => {
    if (current === host) hideSavedToast();
  }, showMs);
  host.addEventListener('pointerenter', () => clearTimeout(timer), { once: true }); // keep it while hovered
  return host;
}

/** Shows "Held back $249.99 for Stocks" (or "Held back $249.99" without a goal). */
export function showSavedToast({ total, goalName, sub = 'Come back in 24 hours if you still want it.' }) {
  return showToast({
    title: goalName ? `Held back ${formatPrice(total)} for ${goalName}` : `Held back ${formatPrice(total)}`,
    sub,
  });
}

/** For an old content script after an extension update. Uses no chrome.* APIs. */
export function showNotice({ title, sub, actionLabel, onAction }) {
  return showToast({ title, sub, actionLabel, onAction, icon: '↻', tone: 'info', showMs: 15_000 });
}

/**
 * A decision's status, or a skipped checkout: "Held back $249.99 for Stocks" / "Saving…", then
 * "Saved ✓" or "Not saved: signed out". state: 'pending' | 'ok' | 'bad'. Non-blocking: it never
 * covers the checkout button's area for long, and a pending one stays until its status arrives.
 */
export function showStatusToast({ title, sub, state = 'ok', showMs }) {
  const icon = state === 'ok' ? '✓' : state === 'pending' ? '…' : '!';
  const tone = state === 'ok' ? 'ok' : state === 'pending' ? 'pending' : 'bad';
  return showToast({ title, sub, icon, tone, showMs: showMs ?? (state === 'pending' ? 45_000 : 8000) });
}
