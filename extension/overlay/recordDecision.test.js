import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { RECORDED_ROUTES, isEngineResult, parseDecisionRecord, parseRunPayload } from '../src/messages.js';
import { DECISION_ROUTES, readRoute } from '../../src/lib/decisionRoutes.js';
import { buildDecisionRecord, routeFor } from './recordDecision.js';

// Regression test: decisions recorded as route "fallback" after step 3.6.
// A high-score run whose engine answers on-device, then Bought after the cooldown,
// must record route "on-device".

const goal = { id: 'g1', goalName: 'Trip', goalTarget: 3000, goalCurrent: 1400 };
const facts = { cartTotal: 249.99, goalName: 'Trip', remaining: 1600, daysDelayed: 16, percentOfRemaining: 16 };

// What the overlay sends for a high-score checkout (useRealityCheck).
const highScoreRun = {
  goal: { goalName: 'Trip', goalTarget: 3000, goalCurrent: 1400 },
  cartTotal: 249.99,
  monthlySavings: 500,
  privateContext: {
    impulseScore: 78,
    impulseLevel: 'high',
    impulseReasons: ['Arrived from a social media ad', 'Reached checkout in 35 s', 'Late night'],
    itemCategory: 'Aurora Wireless Earbuds',
    store: 'Northwind Supply (demo)',
    arrivedVia: 'social media',
  },
};

// What runOpportunityCostEngine returns when Gemini Nano answers.
const onDeviceResult = {
  route: 'on-device',
  message: 'Spending $249.99 delays your Trip goal by 16 days and equals 16% of what is still needed. Close the tab and wait.',
  validated: true,
  latencyMs: 1840,
  facts,
  tone: 'direct',
  sdkSource: 'on_device',
  sentToCloud: null,
  fallbackReason: null,
};

describe('decision route after a high-score run (3.6 regression)', () => {
  it('keeps the impulse fields through the background and offscreen checks', () => {
    const inBackground = parseRunPayload(highScoreRun);
    assert.ok(inBackground, 'the background must accept the high-score run');
    const inOffscreen = parseRunPayload(inBackground);
    assert.deepEqual(inOffscreen, highScoreRun, 'nothing is rejected or stripped on either hop');
  });

  it('accepts the on-device engine reply in the overlay', () => {
    assert.equal(isEngineResult(onDeviceResult), true);
  });

  it('records Bought after the cooldown with route "on-device"', () => {
    const engine = { status: 'done', result: onDeviceResult }; // answered long before the 30 s cooldown ended
    const record = buildDecisionRecord({
      choice: 'buy', total: 249.99, store: 'Northwind Supply (demo)', item: 'Aurora Wireless Earbuds', goal, facts, engine,
    });
    assert.equal(record.decision, 'continued'); // R2: went on to checkout, not (yet) bought
    assert.equal(record.route, 'on-device');
    assert.equal(record.validated, true);
    // The background and the offscreen document both re-validate it; the route must survive.
    const saved = parseDecisionRecord(parseDecisionRecord(record));
    assert.equal(saved.route, 'on-device');
    assert.ok(!/impulse|score|reason/i.test(JSON.stringify(saved)), 'no impulse data in the record');
  });

  it('records "pending" when the choice came before the AI answered (step 3.7)', () => {
    for (const engine of [{ status: 'loading' }, { status: 'idle' }, undefined]) {
      const record = buildDecisionRecord({ choice: 'buy', total: 249.99, store: 'S', item: 'I', goal, facts, engine });
      assert.equal(record.route, 'pending', engine?.status ?? 'no engine state');
      assert.equal(record.validated, false);
      assert.deepEqual(parseDecisionRecord(record), record, 'the background and offscreen checks accept it');
    }
  });

  it('records "fallback" only when the engine failed', () => {
    for (const reason of ['offline', 'error']) {
      const record = buildDecisionRecord({
        choice: 'save', total: 249.99, store: 'S', item: 'I', goal, facts, engine: { status: 'failed', reason },
      });
      assert.equal(record.route, 'fallback', reason);
      assert.equal(record.validated, false);
      assert.ok(parseDecisionRecord(record));
    }
  });

  it('keeps a cloud answer that failed the fact check as "cloud", not validated', () => {
    const result = { ...onDeviceResult, route: 'cloud', validated: false, sentToCloud: {}, fallbackCode: 'warming-up' };
    assert.equal(isEngineResult(result), true);
    assert.equal(routeFor({ status: 'done', result }), 'cloud');
  });
});

describe('decision routes in the extension, Firestore rules and dashboard', () => {
  it('uses the same four routes everywhere', () => {
    assert.deepEqual(RECORDED_ROUTES, ['on-device', 'cloud', 'pending', 'fallback']);
    assert.deepEqual(DECISION_ROUTES, RECORDED_ROUTES);
    const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
    assert.match(rules, /d\.route in \['on-device', 'cloud', 'pending', 'fallback'\]/);
    assert.match(rules, /d\.route in \['on-device', 'cloud'\] \|\| d\.validated == false/);
  });

  it('rejects an unknown route and a validated non-AI route', () => {
    const base = buildDecisionRecord({ choice: 'buy', total: 10, store: 'S', item: 'I', goal, facts, engine: { status: 'loading' } });
    assert.equal(parseDecisionRecord({ ...base, route: 'offline' }), null);
    assert.equal(parseDecisionRecord({ ...base, route: 'pending', validated: true }), null);
    assert.equal(parseDecisionRecord({ ...base, route: 'fallback', validated: true }), null);
  });

  it('keeps older records readable in the dashboard', () => {
    for (const route of DECISION_ROUTES) assert.equal(readRoute(route), route);
    assert.equal(readRoute(undefined), 'fallback', 'missing: shown as before');
    assert.equal(readRoute('something-new'), 'fallback');
  });
});
