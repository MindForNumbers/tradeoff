import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { HOSTED_DEMO_HOST, findStore } from './stores.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
const firebase = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url), 'utf8'));

describe('hosted demo store (S1)', () => {
  it('runs on the hosted demo store as on localhost', () => {
    for (const origin of ['http://localhost:5173', `https://${HOSTED_DEMO_HOST}`]) {
      const store = findStore(new URL(`${origin}/demo-store/checkout.html`));
      assert.equal(store?.id, 'demo', origin);
      assert.equal(store.pageType(new URL(`${origin}/demo-store/checkout.html`)), 'checkout');
      assert.equal(store.pageType(new URL(`${origin}/demo-store/product.html?utm_source=instagram`)), 'product');
    }
  });

  it('does not run on the hosted dashboard, the sign-in page or plain http', () => {
    for (const url of [`https://${HOSTED_DEMO_HOST}/`, `https://${HOSTED_DEMO_HOST}/extension-sign-in.html`, `http://${HOSTED_DEMO_HOST}/demo-store/checkout.html`, `https://${HOSTED_DEMO_HOST}.evil.example/demo-store/checkout.html`]) {
      assert.equal(findStore(new URL(url)), null, url);
    }
  });

  it('the manifest injects the content script and allows the overlay there', () => {
    assert.ok(manifest.content_scripts[0].matches.includes(`https://${HOSTED_DEMO_HOST}/demo-store/*`));
    assert.ok(manifest.web_accessible_resources[0].matches.includes(`https://${HOSTED_DEMO_HOST}/*`));
    assert.ok(manifest.externally_connectable.matches.includes(`https://${HOSTED_DEMO_HOST}/*`), 'same site as the sign-in page');
  });

  it('Firebase Hosting serves the SPA without hiding real files', () => {
    assert.deepEqual(firebase.hosting.rewrites, [{ source: '**', destination: '/index.html' }]);
    assert.equal(firebase.hosting.public, 'hosting-dist');
  });
});
