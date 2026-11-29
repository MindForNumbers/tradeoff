import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { coachReasonFallback } from '../../src/lib/coach.js';
import { moneySentences } from '../../src/lib/agentTools.js';

/*
 * One glossary everywhere: the buttons are "Wait 24 hours" and "Buy anyway"; Wait 24 hours →
 * "Waiting", its money "money held back"; Buy anyway → "Went ahead" → "Bought" or "Changed your
 * mind". The stored values stay 'saved' and 'continued'.
 */

const ROOT = new URL('../../', import.meta.url);
const sources = execSync('git ls-files src extension', { cwd: ROOT, encoding: 'utf8' })
  .split('\n')
  .filter((f) => /\.(js|jsx)$/.test(f) && !/\.test\.js$/.test(f));
const OLD = [/Ignore (&|&amp;|and) Buy/, /Save for 24 hours/, /Total Money Saved/, /\bsnooz/i, /Continued to checkout/, /["'`>]Didn.t buy["'`<]/, /Saved \$\{/, /Saved today|Total saved/];

describe('the glossary is used everywhere', () => {
  it('no old wording in any source file (overlay, popup, dashboard, agent, Wrapped, Coach)', () => {
    for (const file of sources) {
      // The one allowed mention: the Wrapped instruction that forbids the old word (live template wording).
      const code = readFileSync(new URL(file, ROOT), 'utf8').replace('never "saved" or "snoozed"', '');
      for (const re of OLD) assert.doesNotMatch(code, re, `${file}: ${re}`);
    }
  });

  it('the buttons, the statuses and the totals use the new words', () => {
    const overlay = readFileSync(new URL('extension/overlay/Overlay.jsx', ROOT), 'utf8');
    assert.match(overlay, />\s*Wait 24 hours\s*</);
    assert.match(overlay, /\n\s*Buy anyway\n/);
    const statuses = readFileSync(new URL('src/lib/format.js', ROOT), 'utf8');
    for (const word of ["label: 'Waiting'", "label: 'Went ahead'", "label: 'Bought'", "label: 'Changed your mind'"]) assert.ok(statuses.includes(word), word);
    const home = readFileSync(new URL('src/pages/Home.jsx', ROOT), 'utf8');
    for (const word of ['label="Money held back"', 'label="Changed your mind"']) assert.ok(home.includes(word), word);
    const popup = readFileSync(new URL('extension/popup/Popup.jsx', ROOT), 'utf8');
    assert.match(popup, /label="Money held back"/);
    const toast = readFileSync(new URL('extension/src/toast.js', ROOT), 'utf8');
    assert.match(toast, /`Held back \$\{formatPrice\(total\)\} for \$\{goalName\}`/);
  });

  it('agent and Coach fact sentences', () => {
    const lines = moneySentences(
      { checkoutsPaused: 5, moneySpent: { amount: '$10.00', confirmedPurchases: 1 }, wentAheadNoOrder: { amount: '$20.00', checkouts: 2 }, moneyHeldBack: { amount: '$30.00', waitedCheckouts: 2 } },
      'this week'
    );
    assert.deepEqual(lines.slice(2), ['2 checkouts worth $20.00 went ahead without a confirmed order.', 'You held back $30.00 by waiting on 2 checkouts.']);
    assert.equal(coachReasonFallback({ type: 'night_pause', facts: { count: 3, outOf: 4 } }), 'You went ahead in 3 of your 4 late-night checkouts.');
  });

  it('the stored values are unchanged', () => {
    const rules = readFileSync(new URL('firestore.rules', ROOT), 'utf8');
    assert.match(rules, /d\.decision in \['saved', 'continued'\]/);
  });
});

describe('the overlay keeps its buttons on screen', () => {
  const overlay = readFileSync(new URL('extension/overlay/Overlay.jsx', ROOT), 'utf8');
  const footer = overlay.slice(overlay.indexOf('<footer'), overlay.indexOf('</footer>'));

  it('the dialog is a capped column: the content scrolls, the footer doesn’t', () => {
    assert.match(overlay, /role="dialog"[\s\S]{0,200}className="relative flex max-h-\[calc\(100dvh-2rem\)\][^"]*flex-col/);
    assert.match(overlay, /const dialogBody = '[^']*min-h-0 flex-1 overflow-y-auto/);
    assert.match(overlay, /<footer className="relative shrink-0/);
  });

  it('both buttons, the cooldown and the rule line are in the footer', () => {
    for (const part of ['Wait 24 hours', '<BuyButton', '<Cooldown', '<AppliedRules']) assert.ok(footer.includes(part), part);
  });

  it('the impulse reasons and the engine details are folded by default', () => {
    const impulse = overlay.slice(overlay.indexOf('function ImpulseCard'), overlay.indexOf('const RING_RADIUS'));
    assert.match(impulse, /<details className="group mt-2\.5">[\s\S]*aria-label="Why"/);
    assert.doesNotMatch(impulse, /<details[^>]*\bopen\b/);
    const engine = overlay.slice(overlay.indexOf('function EngineResult'), overlay.indexOf('function CloudReason'));
    assert.match(engine, /<details[\s\S]*Answered in \{result\.latencyMs/);
    assert.match(engine, /<details[\s\S]*<CloudReason/);
  });
});

describe('the overlay order: what it costs your goal first', () => {
  const overlay = readFileSync(new URL('extension/overlay/Overlay.jsx', ROOT), 'utf8');
  const body = overlay.slice(overlay.indexOf('function Decide('), overlay.indexOf('<footer'));
  it('price, goal facts, reality check, then impulse, urgency and the devil’s advocate line', () => {
    const at = (s) => {
      const i = body.indexOf(s);
      assert.ok(i >= 0, s);
      return i;
    };
    const order = ['money.format(TOTAL)', 'label="Goal delayed"', 'label="Of what\'s left"', 'label="Still needed"', '<EnginePanel', '<ImpulseCard', '<UrgencyNote', '<DevilsAdvocate'].map(at);
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });
});
