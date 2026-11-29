/*
 * The "Urgency messaging detected · 2" pill (iteration I2), next to the price. It expands to a
 * short list: what each message is, the page text it found, and neutral guidance such as
 * "This timer is a sales nudge, not necessarily a real deadline." It never says the store is
 * lying.
 *
 * Closed shadow root, text set with textContent only. The pill floats beside the price
 * (position: absolute in page coordinates) so it never moves the store's layout; with no
 * price on the page it sits in the bottom-left corner. It never takes focus by itself.
 * Escape or a click elsewhere closes the list.
 */

import { SHADOW_THEME_CSS, themeHost } from './contentTheme.js';

const HOST_ID = 'tradeoff-urgency-host';
const GAP = 10;

const CSS = `
  :host { all: initial; }
  ${SHADOW_THEME_CSS}
  .wrap { position: absolute; z-index: 2147483645; font: 12px/1.4 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  .wrap.corner { position: fixed; left: 16px; bottom: 16px; }
  .pill {
    display: inline-flex; align-items: center; gap: 7px; cursor: pointer;
    padding: 5px 11px 5px 9px; border-radius: 999px; border: 1px solid var(--to-border);
    background: var(--to-surface); color: var(--to-text-2); font: 500 12px/1.3 inherit; font-family: inherit;
    box-shadow: 0 4px 14px var(--to-shadow); white-space: nowrap;
  }
  .pill:hover { background: var(--to-surface-hover); color: var(--to-text); }
  .pill:focus-visible { outline: 2px solid var(--to-accent); outline-offset: 2px; }
  .dot { width: 7px; height: 7px; border-radius: 999px; background: var(--to-warn-dot); flex: none; }
  .count { color: var(--to-warn); font-variant-numeric: tabular-nums; }
  .chev { color: var(--to-muted); font-size: 10px; }
  @media (prefers-reduced-motion: no-preference) { .chev { transition: transform 120ms ease-out; } .panel { animation: in 120ms ease-out; } }
  .pill[aria-expanded="true"] .chev { transform: rotate(180deg); }
  .panel {
    position: absolute; top: calc(100% + 6px); left: 0; box-sizing: border-box;
    width: max-content; max-width: min(340px, calc(100vw - 24px)); padding: 10px 12px 11px;
    border-radius: 14px; background: var(--to-surface); border: 1px solid var(--to-border);
    box-shadow: 0 16px 36px var(--to-shadow); color: var(--to-text);
  }
  .corner .panel { top: auto; bottom: calc(100% + 6px); }
  .panel[hidden] { display: none; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 9px; }
  .what { font-weight: 600; }
  .quote { color: var(--to-muted); margin-top: 1px; overflow-wrap: anywhere; }
  .why { color: var(--to-text-3); margin-top: 2px; }
  .foot { margin-top: 9px; padding-top: 8px; border-top: 1px solid var(--to-divider); color: var(--to-muted); font-size: 11px; }
  @keyframes in { from { opacity: 0; transform: translateY(-3px); } }
`;

/** The price text's own box (a block element can be much wider than "$249.99"). */
function textRect(el) {
  try {
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    const r = range.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return r;
  } catch {
    // no layout (tests): use the element
  }
  return el.getBoundingClientRect();
}

/** Where the pill goes, in page coordinates: right of the price if it fits, else under it. */
export function placePill(anchor, size, viewport, scroll) {
  const right = anchor.right + GAP;
  if (right + size.width <= viewport.width - GAP) {
    return { top: Math.round(anchor.top + scroll.y + (anchor.height - size.height) / 2), left: Math.round(right + scroll.x) };
  }
  const left = Math.min(Math.max(GAP, anchor.left), Math.max(GAP, viewport.width - size.width - GAP));
  return { top: Math.round(anchor.bottom + scroll.y + 6), left: Math.round(left + scroll.x) };
}

/**
 * update(findings, anchorElement | null) shows or refreshes the pill (hidden when there are
 * no findings); reposition() after layout changes; destroy() removes it.
 * findings: [{ label, text, guidance, source }]
 */
export function createUrgencyPill() {
  let host = null;
  let parts = null;
  let anchor = null;
  let open = false;

  function setOpen(next) {
    open = next;
    if (!parts) return;
    parts.pill.setAttribute('aria-expanded', String(open));
    parts.panel.hidden = !open;
  }

  const onDocPointer = (event) => {
    if (open && !event.composedPath().includes(host)) setOpen(false);
  };
  const onKey = (event) => {
    if (open && event.key === 'Escape') {
      setOpen(false);
      parts?.pill.focus({ preventScroll: true }); // keyboard users land back on the pill
    }
  };
  const onResize = () => reposition();

  function build() {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('style', 'all: initial !important; position: absolute !important; top: 0 !important; left: 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483645 !important;');
    themeHost(host); // the user's light / dark setting, not the store's
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'pill';
    pill.setAttribute('aria-expanded', 'false');
    pill.setAttribute('aria-controls', 'tradeoff-urgency-list');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    const count = document.createElement('span');
    count.className = 'count';
    const chev = document.createElement('span');
    chev.className = 'chev';
    chev.setAttribute('aria-hidden', 'true');
    chev.textContent = '▾';
    pill.append(dot, text, count, chev);
    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.id = 'tradeoff-urgency-list';
    panel.hidden = true;
    const list = document.createElement('ul');
    const foot = document.createElement('div');
    foot.className = 'foot';
    panel.append(list, foot);
    wrap.append(pill, panel);
    root.append(style, wrap);
    pill.addEventListener('click', () => setOpen(!open));
    document.addEventListener('pointerdown', onDocPointer, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    document.documentElement.append(host);
    parts = { wrap, pill, text, count, list, foot, panel };
  }

  function reposition() {
    if (!parts) return;
    const { wrap, pill } = parts;
    if (!anchor?.isConnected) {
      wrap.classList.add('corner');
      wrap.style.top = '';
      wrap.style.left = '';
      return;
    }
    wrap.classList.remove('corner');
    const rect = textRect(anchor);
    const size = pill.getBoundingClientRect();
    const { top, left } = placePill(
      rect,
      { width: size.width || 230, height: size.height || 26 },
      { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight },
      { x: window.scrollX, y: window.scrollY }
    );
    wrap.style.top = `${top}px`;
    wrap.style.left = `${left}px`;
  }

  function update(findings, anchorEl) {
    if (!findings.length) {
      destroy();
      return;
    }
    if (!host?.isConnected) build();
    anchor = anchorEl ?? null;
    const { text, count, list, foot, pill } = parts;
    text.textContent = 'Urgency messaging detected ·';
    count.textContent = String(findings.length);
    pill.setAttribute('aria-label', `Urgency messaging detected: ${findings.length}. Show details`);
    const items = findings.map((f) => {
      const li = document.createElement('li');
      const what = document.createElement('div');
      what.className = 'what';
      what.textContent = f.label;
      const quote = document.createElement('div');
      quote.className = 'quote';
      quote.textContent = `“${f.text.length > 90 ? `${f.text.slice(0, 89)}…` : f.text}”`;
      const why = document.createElement('div');
      why.className = 'why';
      why.textContent = f.guidance;
      li.append(what, quote, why);
      return li;
    });
    list.replaceChildren(...items);
    foot.textContent = findings.some((f) => f.source === 'gemini-nano')
      ? 'Found on this device by TradeOff (pattern checks, described by Gemini Nano). Nothing left your device.'
      : 'Found on this device by TradeOff’s pattern checks. Nothing left your device.';
    reposition();
  }

  function destroy() {
    document.removeEventListener('pointerdown', onDocPointer, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    host?.remove();
    host = null;
    parts = null;
    anchor = null;
    open = false;
  }

  return { update, reposition, destroy, count: () => (parts ? Number(parts.count.textContent) : 0) };
}
