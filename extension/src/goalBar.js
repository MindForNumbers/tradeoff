import { DEFAULT_MONTHLY_SAVINGS, computeFacts, money } from '../../src/lib/opportunityMath.js';
import { SHADOW_THEME_CSS, themeHost } from './contentTheme.js';

/*
 * The hover goal-damage bar (iteration I2). Hovering or focusing Add to cart / Buy now (or the
 * cart's checkout button) shows a small bar next to it: the selected goal's progress with the
 * slice this price would take, labelled "Stocks · −16% · +7 days".
 *
 * The numbers are the overlay's (computeFacts), worked out in code on this device; no AI.
 * The bar never blocks or moves the button: it's position: fixed, pointer-events: none, in a
 * host appended to <html>, beside the button and never over it. It has nothing focusable and
 * never takes focus. Text is set with textContent only, in a closed shadow root.
 */

/** Signed out: a sample goal, labelled as such. */
export const DEMO_GOAL = Object.freeze({ goalName: 'Emergency fund', goalTarget: 3000, goalCurrent: 1200 });

const HOST_ID = 'tradeoff-goal-bar-host';
const GAP = 8;
const MAX_NAME = 26;

const clamp01 = (n) => Math.min(1, Math.max(0, n));
const shortName = (name) => (name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1).trimEnd()}…` : name);

/**
 * What the bar shows, from the price and the goal: { label, name, cost, progress, slice, srText, note }.
 * progress and slice are fractions of the goal's target: the saved part, then the part of
 * what's left that this price would have covered. Signed out (or no goal yet): DEMO_GOAL,
 * with a note saying so.
 */
export function goalBarView({ price, goal, monthlySavings, signedIn = false }) {
  const demo = !signedIn || !goal;
  const useGoal = demo ? DEMO_GOAL : goal;
  const savings = demo ? DEFAULT_MONTHLY_SAVINGS : monthlySavings;
  const facts = computeFacts({ cartTotal: price, goal: useGoal, monthlySavings: savings });
  const target = Number(useGoal.goalTarget) || 0;
  const progress = target > 0 ? clamp01(Number(useGoal.goalCurrent) / target) : 0;
  const slice = target > 0 ? Math.min(1 - progress, price / target) : 0;
  const days = `${facts.daysDelayed} ${facts.daysDelayed === 1 ? 'day' : 'days'}`;
  const name = shortName(facts.goalName);
  const cost = `−${facts.percentOfRemaining}% · +${days}`;
  return {
    label: `${name} · ${cost}`,
    name,
    cost,
    progress,
    slice: Math.max(0, slice),
    srText:
      `${demo ? 'Demo goal, ' : ''}${facts.goalName}: this ${money.format(price)} is ${facts.percentOfRemaining}% ` +
      `of what's left and delays it by ${days}.`,
    note: !signedIn ? 'Demo goal · sign in to see yours' : demo ? 'Demo goal · add a goal in TradeOff to see yours' : '',
  };
}

/**
 * Where the bar goes: above the button if there's room, else below; never over it.
 * Returns { top, left } in viewport pixels.
 */
export function placeBar(anchor, size, viewport) {
  const above = anchor.top - GAP - size.height;
  const top = above >= GAP ? above : Math.min(anchor.bottom + GAP, Math.max(GAP, viewport.height - size.height - GAP));
  const left = Math.min(Math.max(GAP, anchor.left), Math.max(GAP, viewport.width - size.width - GAP));
  return { top: Math.round(top), left: Math.round(left) };
}

const CSS = `
  :host { all: initial; }
  ${SHADOW_THEME_CSS}
  .bar {
    position: fixed; z-index: 2147483646; pointer-events: none;
    box-sizing: border-box; width: max-content; min-width: 200px; max-width: min(300px, calc(100vw - 16px));
    padding: 9px 11px 10px; border-radius: 12px;
    background: var(--to-surface); border: 1px solid var(--to-border);
    box-shadow: 0 10px 28px var(--to-shadow);
    font: 12px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--to-text);
    opacity: 0; visibility: hidden;
  }
  .bar.on { opacity: 1; visibility: visible; }
  @media (prefers-reduced-motion: no-preference) {
    .bar { transform: translateY(3px); transition: opacity 120ms ease-out, transform 120ms ease-out, visibility 0s linear 120ms; }
    .bar.on { transform: none; transition: opacity 120ms ease-out, transform 120ms ease-out, visibility 0s; }
  }
  .label { font-weight: 600; letter-spacing: -0.005em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .label .hit { color: var(--to-hit); }
  .track { position: relative; height: 6px; margin-top: 7px; border-radius: 999px; background: var(--to-track); overflow: hidden; }
  .saved, .slice { position: absolute; top: 0; bottom: 0; }
  .saved { left: 0; border-radius: 999px 0 0 999px; background: var(--to-saved); }
  .slice { background: repeating-linear-gradient(135deg, var(--to-slice-a) 0 3px, var(--to-slice-b) 3px 6px); }
  .note { margin-top: 6px; color: var(--to-muted); font-size: 11px; }
  .note:empty { display: none; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
`;

/**
 * The bar's DOM. show(anchorElement, view, { announce }) and hide().
 * announce: also read it out (keyboard focus), through a polite live region.
 */
export function createGoalBar() {
  let host = null;
  let parts = null;
  let announceTimer = null;

  function build() {
    host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('style', 'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483646 !important;');
    themeHost(host); // the user's light / dark setting, not the store's
    const root = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = CSS;
    const bar = document.createElement('div');
    bar.className = 'bar';
    bar.setAttribute('aria-hidden', 'true'); // read out through the live region instead
    const label = document.createElement('div');
    label.className = 'label';
    const track = document.createElement('div');
    track.className = 'track';
    const saved = document.createElement('div');
    saved.className = 'saved';
    const slice = document.createElement('div');
    slice.className = 'slice';
    track.append(saved, slice);
    const note = document.createElement('div');
    note.className = 'note';
    bar.append(label, track, note);
    const live = document.createElement('div');
    live.className = 'sr';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    root.append(style, bar, live);
    document.documentElement.append(host);
    parts = { bar, label, saved, slice, note, live };
  }

  function show(anchorEl, view, { announce = false } = {}) {
    if (!host?.isConnected) build();
    const { bar, label, saved, slice, note, live } = parts;
    // "Stocks · −16% · +7 days", with the cost part highlighted.
    const hit = document.createElement('span');
    hit.className = 'hit';
    hit.textContent = view.cost;
    label.replaceChildren(document.createTextNode(`${view.name} · `), hit);
    saved.style.width = `${(view.progress * 100).toFixed(2)}%`;
    slice.style.left = `${(view.progress * 100).toFixed(2)}%`;
    slice.style.width = `${Math.max(view.slice > 0 ? 1.5 : 0, view.slice * 100).toFixed(2)}%`;
    note.textContent = view.note;
    const rect = anchorEl.getBoundingClientRect();
    const size = bar.getBoundingClientRect();
    const { top, left } = placeBar(rect, { width: size.width || 240, height: size.height || 52 }, { width: window.innerWidth, height: window.innerHeight });
    bar.style.top = `${top}px`;
    bar.style.left = `${left}px`;
    bar.classList.add('on');
    clearTimeout(announceTimer);
    if (announce) {
      live.textContent = '';
      announceTimer = setTimeout(() => {
        live.textContent = `${view.srText}${view.note ? ` ${view.note}.` : ''}`;
      }, 60);
    }
  }

  function hide() {
    clearTimeout(announceTimer);
    if (!parts) return;
    parts.bar.classList.remove('on');
    parts.live.textContent = '';
  }

  function destroy() {
    hide();
    host?.remove();
    host = null;
    parts = null;
  }

  return { show, hide, destroy, isShown: () => Boolean(parts?.bar.classList.contains('on')) };
}
