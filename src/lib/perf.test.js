import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { TRACE_ATTRIBUTES, cleanAttributes } from './perf.js';

describe('Performance Monitoring trace attributes', () => {
  it('keeps only route, outcome and fallback code', () => {
    assert.deepEqual(TRACE_ATTRIBUTES, ['route', 'outcome', 'fallback_code']);
    assert.deepEqual(cleanAttributes({ route: 'cloud', outcome: 'ok', fallback_code: 'warming-up' }), {
      route: 'cloud',
      outcome: 'ok',
      fallback_code: 'warming-up',
    });
  });

  it('drops anything that could be user data', () => {
    const cleaned = cleanAttributes({
      route: 'on-device',
      goalName: 'Trip to Japan',
      cartTotal: '249.99',
      item: 'Aurora Earbuds',
      store: 'amazon.com',
      outcome: 'Spending $249.99 delays your Trip goal', // a sentence, not a code
      fallback_code: 'x'.repeat(41),
    });
    assert.deepEqual(cleaned, { route: 'on-device' });
  });

  it('the engine sends only these traces, with no user data', () => {
    const engine = readFileSync(new URL('./opportunityCostEngine.js', import.meta.url), 'utf8');
    const names = [...engine.matchAll(/startTrace\('([^']+)'\)/g)].map((m) => m[1]).sort();
    assert.deepEqual(names, ['engine_cloud', 'engine_on_device', 'engine_total']);
    const stops = [...engine.matchAll(/\.stop\(\{([^}]*)\}\)/g)].map((m) => m[1]);
    assert.ok(stops.length >= 6, String(stops.length));
    for (const body of stops) {
      assert.ok(!/goal|total:|cartTotal|amount|item|store|message|facts/.test(body.replace(/'[^']*'/g, '')), body);
    }
  });
});
