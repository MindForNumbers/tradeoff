import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { VISIT_IDLE_MS, recordCheckout, recordHidden, recordPage, signalsFor } from './visit.js';

const T0 = 1_700_000_000_000;
const NONE = { ad: false, social: false };
const AD = { ad: true, social: true };

describe('store visits', () => {
  it('records arrival at the first page and keeps it for the rest of the visit', () => {
    let v = recordPage(null, { storeId: 'demo', pageType: 'product', arrival: AD, now: T0 });
    assert.deepEqual(v.arrival, { ad: true, social: true });
    assert.equal(v.firstProductAt, T0);
    v = recordPage(v, { storeId: 'demo', pageType: 'checkout', arrival: NONE, now: T0 + 38_000 });
    assert.deepEqual(v.arrival, { ad: true, social: true }, 'a later page without ad tags keeps the visit');
    assert.equal(v.startedAt, T0);
    assert.equal(v.checkoutAt, T0 + 38_000);
  });

  it('measures first product page to first checkout', () => {
    let v = recordPage(null, { storeId: 'demo', pageType: 'other', now: T0 });
    v = recordPage(v, { storeId: 'demo', pageType: 'product', now: T0 + 5_000 });
    v = recordPage(v, { storeId: 'demo', pageType: 'product', now: T0 + 9_000 });
    v = recordCheckout(v, { storeId: 'demo', key: 'k1', now: T0 + 47_000 });
    const s = signalsFor(v, { now: T0 + 48_000, localHour: 14 });
    assert.equal(s.secondsToCheckout, 42);
    v = recordPage(v, { storeId: 'demo', pageType: 'checkout', now: T0 + 400_000 });
    assert.equal(signalsFor(v, { now: T0 + 400_000, localHour: 14 }).secondsToCheckout, 42, 'reloading checkout keeps the first time');
  });

  it('has no speed signal without a product page', () => {
    const v = recordCheckout(recordPage(null, { storeId: 'demo', pageType: 'checkout', now: T0 }), { storeId: 'demo', key: 'k', now: T0 });
    assert.equal(signalsFor(v, { now: T0, localHour: 14 }).secondsToCheckout, null);
  });

  it('starts a new visit after 30 idle minutes, on another store, or on a new ad landing', () => {
    const v = recordPage(null, { storeId: 'demo', pageType: 'product', arrival: AD, now: T0 });
    const idle = recordPage(v, { storeId: 'demo', pageType: 'checkout', now: T0 + VISIT_IDLE_MS });
    assert.equal(idle.startedAt, T0 + VISIT_IDLE_MS);
    assert.deepEqual(idle.arrival, NONE);
    assert.equal(idle.firstProductAt, null);
    const other = recordPage(v, { storeId: 'amazon', pageType: 'product', now: T0 + 1000 });
    assert.equal(other.storeId, 'amazon');
    assert.deepEqual(other.arrival, NONE);
    const direct = recordPage(null, { storeId: 'demo', pageType: 'product', now: T0 });
    const landing = recordPage(direct, { storeId: 'demo', pageType: 'product', arrival: { ad: true, social: false }, now: T0 + 1000 });
    assert.equal(landing.startedAt, T0 + 1000);
    assert.deepEqual(landing.arrival, { ad: true, social: false });
  });

  it('counts tab switches only during an active visit', () => {
    assert.equal(recordHidden(null, { storeId: 'demo', now: T0 }), null);
    let v = recordPage(null, { storeId: 'demo', pageType: 'product', now: T0 });
    v = recordHidden(v, { storeId: 'demo', now: T0 + 1 });
    v = recordHidden(v, { storeId: 'demo', now: T0 + 2 });
    assert.equal(v.tabSwitches, 2);
    assert.equal(recordHidden(v, { storeId: 'amazon', now: T0 + 3 }).tabSwitches, 2, 'other store: ignored');
    const stale = recordHidden(v, { storeId: 'demo', now: T0 + 2 + VISIT_IDLE_MS });
    assert.equal(stale, v, 'stale visit: unchanged');
    assert.equal(signalsFor(v, { now: T0 + 5, localHour: 14 }).tabSwitches, 2);
  });

  it('keeps the current checkout key, and a checkout without a page still starts a visit', () => {
    let v = recordCheckout(null, { storeId: 'demo', key: 'abc', now: T0 });
    assert.equal(v.checkoutKey, 'abc');
    assert.equal(v.checkoutAt, T0);
    v = recordCheckout(v, { storeId: 'demo', key: 'def', now: T0 + 10 });
    assert.equal(v.checkoutKey, 'def');
    assert.equal(v.checkoutAt, T0);
  });

  it('turns a saved time into time-since-saved, ignoring future times', () => {
    const v = recordPage(null, { storeId: 'demo', pageType: 'checkout', now: T0 });
    assert.equal(signalsFor(v, { now: T0 + 5000, localHour: 2, savedAt: T0 }).sinceSavedMs, 5000);
    assert.equal(signalsFor(v, { now: T0, localHour: 2, savedAt: T0 + 1 }).sinceSavedMs, null);
    assert.equal(signalsFor(v, { now: T0, localHour: 2 }).sinceSavedMs, null);
    assert.equal(signalsFor(v, { now: T0, localHour: 2 }).localHour, 2);
  });

  it('gives neutral signals with no visit', () => {
    assert.deepEqual(signalsFor(null, { now: T0, localHour: 12 }), {
      arrival: NONE,
      localHour: 12,
      secondsToCheckout: null,
      tabSwitches: 0,
      sinceSavedMs: null,
    });
  });
});
