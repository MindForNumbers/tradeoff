const HOST_ID = 'tradeoff-pill-host';
const VISIBLE_MS = 6000;

const STYLE = `
  :host { all: initial; }
  .pill {
    position: fixed;
    right: 20px;
    bottom: 20px;
    z-index: 2147483647;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 16px;
    border-radius: 999px;
    background: #18181b;
    color: #f4f4f5;
    font: 500 13px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
    border: 1px solid rgba(255, 255, 255, 0.08);
    opacity: 0;
    transform: translateY(8px);
    transition: opacity 200ms ease, transform 200ms ease;
    pointer-events: none;
  }
  .pill.show { opacity: 1; transform: translateY(0); }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: #34d399;
    flex: none;
  }
  @media (prefers-reduced-motion: reduce) { .pill { transition: none; } }
`;

/**
 * Shows a temporary pill in the bottom-right corner. It lives in a closed shadow
 * root, so the page's CSS can't style it and page scripts can't reach into it.
 */
export function showPill(text) {
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  const root = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = STYLE;

  const pill = document.createElement('div');
  pill.className = 'pill';
  pill.setAttribute('role', 'status');
  const dot = document.createElement('span');
  dot.className = 'dot';
  const label = document.createElement('span');
  label.textContent = text; // textContent, never innerHTML: the total comes from the page
  pill.append(dot, label);

  root.append(style, pill);
  document.documentElement.append(host);

  requestAnimationFrame(() => pill.classList.add('show'));
  setTimeout(() => {
    pill.classList.remove('show');
    setTimeout(() => host.remove(), 250);
  }, VISIBLE_MS);
}
