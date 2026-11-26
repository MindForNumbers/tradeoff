import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ARRIVAL, detectArrival, detectArrivalSignals } from './arrival.js';

const page = (query = '', path = '/demo-store/product.html') => `http://localhost:5173${path}${query}`;
const signals = (url, referrer = '') => detectArrivalSignals(url, referrer);

describe('detectArrivalSignals', () => {
  it('reads paid and social utm tags (the demo sponsored post)', () => {
    assert.deepEqual(signals(page('?utm_source=instagram&utm_medium=paid&utm_campaign=aurora_launch')), { ad: true, social: true });
  });

  it('reads utm_medium cpc, paid and social', () => {
    assert.deepEqual(signals(page('?utm_source=google&utm_medium=cpc')), { ad: true, social: false });
    assert.deepEqual(signals(page('?utm_medium=paid_search')), { ad: true, social: false });
    assert.deepEqual(signals(page('?utm_medium=social&utm_source=newsletter')), { ad: false, social: true });
    assert.deepEqual(signals(page('?utm_medium=paid-social')), { ad: true, social: true });
    assert.deepEqual(signals(page('?utm_medium=email&utm_source=newsletter')), { ad: false, social: false });
  });

  it('reads ad click ids', () => {
    assert.deepEqual(signals(page('?gclid=abc')), { ad: true, social: false });
    assert.deepEqual(signals(page('?ttclid=abc')), { ad: true, social: true });
    assert.deepEqual(signals(page('?fbclid=abc')), { ad: false, social: true }, 'fbclid is on every Facebook link, not only ads');
  });

  it('reads Amazon sponsored-product clicks', () => {
    assert.deepEqual(signals('https://www.amazon.com/sspa/click?x=1'), { ad: true, social: false });
    assert.deepEqual(signals('https://www.amazon.com/dp/B0TEST?sp_csd=d2lk'), { ad: true, social: false });
  });

  it('reads social and ad referrers from other sites', () => {
    assert.deepEqual(signals(page(), 'https://l.instagram.com/?u=x'), { ad: false, social: true });
    assert.deepEqual(signals(page(), 'https://t.co/abc'), { ad: false, social: true });
    assert.deepEqual(signals(page(), 'https://www.googleadservices.com/pagead/aclk?x'), { ad: true, social: false });
    assert.deepEqual(signals(page(), 'https://www.reddit.com/r/headphones'), { ad: false, social: true });
  });

  it('ignores a referrer on the same site (the visit already counted it)', () => {
    assert.deepEqual(signals(page('', '/demo-store/checkout.html'), page('?utm_source=instagram&utm_medium=paid')), { ad: false, social: false });
  });

  it('ignores plain visits, bad URLs and lookalike hosts', () => {
    assert.deepEqual(signals(page()), { ad: false, social: false });
    assert.deepEqual(signals('not a url', 'also not'), { ad: false, social: false });
    assert.deepEqual(signals(page(), 'https://notfacebook.com.evil.example/'), { ad: false, social: false });
    assert.deepEqual(signals(page(), 'https://www.google.com/search?q=earbuds'), { ad: false, social: false });
  });
});

describe('detectArrival (unchanged)', () => {
  it('still labels the arrival for the on-device prompt', () => {
    assert.equal(detectArrival(page('?utm_source=instagram&utm_medium=paid'), ''), ARRIVAL.social);
    assert.equal(detectArrival(page('?gclid=1'), ''), ARRIVAL.ad);
    assert.equal(detectArrival(page(), ''), ARRIVAL.direct);
  });
});

describe('real store arrivals (iteration R)', () => {
  const shop = (q = '') => `https://shop.example.com/products/aurora${q}`;
  it('reads ads and social from utm tags and click ids', () => {
    assert.deepEqual(signals(shop('?utm_source=facebook&utm_medium=paid_social')), { ad: true, social: true });
    assert.deepEqual(signals(shop('?utm_source=newsletter&utm_medium=cpc')), { ad: true, social: false });
    assert.deepEqual(signals(shop('?gclid=Cj0KCQ')), { ad: true, social: false });
    assert.deepEqual(signals(shop('?fbclid=IwAR0')), { ad: false, social: true });
    assert.deepEqual(signals(shop('?ttclid=E.C.P')), { ad: true, social: true });
  });
  it('reads social referrers: instagram (and l.instagram.com), facebook, tiktok', () => {
    for (const ref of ['https://www.instagram.com/', 'https://l.instagram.com/?u=x', 'https://www.facebook.com/', 'https://l.facebook.com/l.php?u=x', 'https://www.tiktok.com/@shop']) {
      assert.equal(signals(shop(), ref).social, true, ref);
    }
  });
});
