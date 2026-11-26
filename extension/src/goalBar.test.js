import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_MONTHLY_SAVINGS, computeFacts } from '../../src/lib/opportunityMath.js';
import { domFor } from '../../test/dom.mjs';
import { DEMO_GOAL, createGoalBar, goalBarView, placeBar } from './goalBar.js';

const stocks = { goalName: 'Stocks', goalTarget: 5000, goalCurrent: 3437.5 };

describe('the goal-damage bar: the overlay’s numbers, worked out in code', () => {
  it('"Stocks · −16% · +7 days", the same facts as the overlay', () => {
    const view = goalBarView({ price: 249.99, goal: stocks, monthlySavings: 1100, signedIn: true });
    const facts = computeFacts({ cartTotal: 249.99, goal: stocks, monthlySavings: 1100 });
    assert.equal(view.label, `Stocks · −${facts.percentOfRemaining}% · +${facts.daysDelayed} days`);
    assert.equal(view.label, 'Stocks · −16% · +7 days');
    assert.equal(view.note, '');
    assert.match(view.srText, /^Stocks: this \$249\.99 is 16% of what's left and delays it by 7 days\.$/);
  });

  it('the bar: saved part, then the slice of what’s left this price would take', () => {
    const view = goalBarView({ price: 250, goal: { goalName: 'Trip', goalTarget: 1000, goalCurrent: 400 }, monthlySavings: 500, signedIn: true });
    assert.equal(view.progress, 0.4);
    assert.equal(view.slice, 0.25);
    const big = goalBarView({ price: 5000, goal: { goalName: 'Trip', goalTarget: 1000, goalCurrent: 900 }, monthlySavings: 500, signedIn: true });
    assert.ok(Math.abs(big.slice - 0.1) < 1e-9, 'never past the end of the bar');
    assert.equal(big.label, 'Trip · −999% · +305 days');
  });

  it('signed out: the demo goal, with a note; signed in without goals: the demo goal, saying so', () => {
    const out = goalBarView({ price: 249.99, goal: null, signedIn: false });
    const facts = computeFacts({ cartTotal: 249.99, goal: DEMO_GOAL, monthlySavings: DEFAULT_MONTHLY_SAVINGS });
    assert.equal(out.label, `Emergency fund · −${facts.percentOfRemaining}% · +${facts.daysDelayed} days`);
    assert.equal(out.note, 'Demo goal · sign in to see yours');
    assert.match(out.srText, /^Demo goal, Emergency fund/);
    assert.equal(goalBarView({ price: 10, goal: null, monthlySavings: 900, signedIn: true }).note, 'Demo goal · add a goal in TradeOff to see yours');
  });

  it('a long goal name is shortened in the label (the screen-reader text has it in full)', () => {
    const view = goalBarView({ price: 10, goal: { goalName: 'A very long goal name for a house deposit', goalTarget: 100, goalCurrent: 0 }, monthlySavings: 500, signedIn: true });
    assert.ok(view.name.length <= 26 && view.name.endsWith('…'));
    assert.match(view.srText, /A very long goal name for a house deposit/);
  });
});

describe('placement: beside the button, never over it', () => {
  const viewport = { width: 1280, height: 800 };
  const size = { width: 240, height: 52 };
  const overlaps = (a, b) => a.left < b.right && b.left < a.left + size.width && a.top < b.bottom && b.top < a.top + size.height;

  for (const [name, anchor] of [
    ['room above', { top: 400, bottom: 444, left: 600, right: 900 }],
    ['at the top of the screen', { top: 20, bottom: 64, left: 600, right: 900 }],
    ['at the right edge', { top: 400, bottom: 444, left: 1200, right: 1270 }],
    ['at the bottom-left', { top: 740, bottom: 790, left: 0, right: 200 }],
  ]) {
    it(name, () => {
      const at = placeBar(anchor, size, viewport);
      assert.ok(!overlaps(at, anchor), JSON.stringify(at));
      assert.ok(at.left >= 8 && at.left + size.width <= viewport.width - 8 + 1);
    });
  }
});

describe('the bar on the page', () => {
  function page() {
    const window = domFor('<body><button id="buy">Add to cart</button></body>', 'https://opportunity-cost-fe9d6.web.app/demo-store/product.html');
    globalThis.window = window;
    globalThis.document = window.document;
    // Capture the closed shadow root to inspect it.
    let root = null;
    const attach = window.HTMLElement.prototype.attachShadow;
    window.HTMLElement.prototype.attachShadow = function (init) {
      root = attach.call(this, init);
      return root;
    };
    return { window, doc: window.document, root: () => root };
  }

  it('never takes focus, has nothing focusable, lets clicks through, and leaves the page layout alone', async () => {
    const { doc, root } = page();
    const button = doc.getElementById('buy');
    button.focus();
    const bar = createGoalBar();
    bar.show(button, goalBarView({ price: 249.99, goal: stocks, monthlySavings: 1100, signedIn: true }));
    assert.equal(doc.activeElement, button, 'focus stays on the button');
    assert.equal(root().querySelectorAll('button, a, input, [tabindex]').length, 0);
    assert.match(root().querySelector('style').textContent, /pointer-events: none/);
    assert.match(root().querySelector('style').textContent, /prefers-reduced-motion: no-preference/, 'motion only when allowed');
    assert.equal(root().querySelector('.bar').getAttribute('aria-hidden'), 'true');
    assert.equal(root().querySelector('.label').textContent, 'Stocks · −16% · +7 days');
    assert.equal(button.parentElement, doc.body, 'the button is not moved');
    assert.equal(doc.getElementById('tradeoff-goal-bar-host').parentElement, doc.documentElement);
    bar.hide();
    assert.equal(bar.isShown(), false);
    bar.destroy();
  });

  it('read out (polite live region) on keyboard focus only', async () => {
    const { doc, root } = page();
    const bar = createGoalBar();
    const view = goalBarView({ price: 249.99, goal: null, signedIn: false });
    bar.show(doc.getElementById('buy'), view);
    await new Promise((r) => setTimeout(r, 80));
    const live = root().querySelector('[role="status"]');
    assert.equal(live.textContent, '', 'hover: not announced');
    bar.show(doc.getElementById('buy'), view, { announce: true });
    await new Promise((r) => setTimeout(r, 80));
    assert.match(live.textContent, /^Demo goal, Emergency fund: this \$249\.99 is \d+% of what's left .* Demo goal · sign in to see yours\.$/);
    bar.destroy();
  });
});
