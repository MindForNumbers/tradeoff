import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FALLBACK_CODES, NANO_DETAILS, NANO_STATES } from './messages.js';
import { NANO_DETAIL_COPY, NANO_STATE_LABEL, cloudReason, describeNano, siteKey } from './engineStatus.js';

describe('describeNano (popup engine status)', () => {
  it('is ready only once Nano has answered', () => {
    assert.deepEqual(describeNano({ status: 'available', warm: true }), { state: 'ready', detail: 'ready' });
    assert.deepEqual(describeNano({ status: 'available', warm: false }), { state: 'warming-up', detail: 'warming-up' });
    assert.deepEqual(describeNano({ status: 'available', warm: true, preloading: true }).state, 'warming-up');
  });

  it('shows downloading as warming up and the rest as unavailable', () => {
    assert.deepEqual(describeNano({ status: 'downloading' }), { state: 'warming-up', detail: 'downloading' });
    assert.deepEqual(describeNano({ status: 'downloadable' }), { state: 'unavailable', detail: 'not-downloaded' });
    assert.deepEqual(describeNano({ status: 'unsupported' }), { state: 'unavailable', detail: 'unsupported' });
    assert.deepEqual(describeNano({ status: 'unavailable' }), { state: 'unavailable', detail: 'unavailable' });
    assert.deepEqual(describeNano({ status: 'something-new' }), { state: 'unavailable', detail: 'unavailable' });
    assert.deepEqual(describeNano(), { state: 'unavailable', detail: 'unavailable' });
  });

  it('respects the Remote Config switch', () => {
    assert.deepEqual(describeNano({ status: 'available', warm: true, enabled: false }), { state: 'unavailable', detail: 'disabled' });
  });

  it('has copy for every state and detail the status message allows', () => {
    for (const state of NANO_STATES) assert.ok(NANO_STATE_LABEL[state], state);
    for (const detail of NANO_DETAILS) assert.ok(NANO_DETAIL_COPY[detail]?.text, detail);
  });
});

describe('cloudReason (overlay)', () => {
  it('has friendly copy for every fallback code and never shows raw errors', () => {
    for (const code of FALLBACK_CODES) {
      const { text } = cloudReason(code);
      assert.ok(text.length > 0 && !/error|undefined|null/i.test(text), code);
    }
    assert.equal(cloudReason(undefined).text, 'The cloud answered this time.');
    assert.equal(cloudReason('not-downloaded').help, true);
    assert.equal(cloudReason('warming-up').help, false);
  });
});

describe('siteKey', () => {
  it('keys a site by host, and ignores pages that are not websites', () => {
    assert.equal(siteKey('https://www.amazon.com/gp/cart/view.html'), 'www.amazon.com');
    assert.equal(siteKey('http://localhost:5173/demo-store/checkout.html'), 'localhost:5173');
    assert.equal(siteKey('chrome://extensions/'), null);
    assert.equal(siteKey(''), null);
  });
});
