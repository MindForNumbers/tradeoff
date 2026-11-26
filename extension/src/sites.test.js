import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { canEnableUrl, enabledOriginsFrom, isBuiltInUrl, originFromPattern, originPattern, scriptIdFor } from './sites.js';

const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));

describe('enabled sites', () => {
  it('turns one granted https site into an origin, and nothing else', () => {
    assert.equal(originFromPattern('https://Shop.Example.com/*'), 'https://shop.example.com');
    assert.equal(originFromPattern('https://shop.example.com:8443/*'), 'https://shop.example.com:8443');
    for (const p of ['https://*/*', 'https://*.example.com/*', 'http://shop.example.com/*', 'https://shop.example.com/cart/*', '<all_urls>', 'https://.example.com/*', '']) {
      assert.equal(originFromPattern(p), null, p);
    }
    assert.equal(originPattern('https://shop.example.com'), 'https://shop.example.com/*');
    assert.equal(scriptIdFor('shop.example.com'), 'site-shop.example.com');
  });

  it('lists enabled sites without wildcards or built-in stores', () => {
    assert.deepEqual(
      enabledOriginsFrom(['https://*/*', 'https://www.amazon.com/*', 'https://b.example/*', 'https://a.example/*', 'https://a.example/*', 'https://opportunity-cost-fe9d6.web.app/demo-store/*']),
      ['https://a.example', 'https://b.example']
    );
  });

  it('offers "Enable" only on https sites that are not built in', () => {
    assert.equal(canEnableUrl('https://shop.example.com/cart'), true);
    assert.equal(canEnableUrl('http://shop.example.com/cart'), false);
    assert.equal(canEnableUrl('chrome://extensions'), false);
    assert.equal(canEnableUrl('https://www.amazon.com/gp/cart/view.html'), false);
    assert.equal(isBuiltInUrl('https://www.amazon.com/gp/cart/view.html'), true);
    assert.equal(isBuiltInUrl('https://opportunity-cost-fe9d6.web.app/demo-store/checkout.html'), true);
  });

  it('the manifest asks for sites one at a time, not up front', () => {
    assert.deepEqual(manifest.optional_host_permissions, ['https://*/*']);
    assert.equal(manifest.host_permissions, undefined, 'no broad host permissions');
    assert.ok(manifest.permissions.includes('scripting'));
    assert.deepEqual(manifest.content_scripts[0].matches, [
      'http://localhost:5173/demo-store/*',
      'https://opportunity-cost-fe9d6.web.app/demo-store/*',
      'https://www.amazon.com/*',
    ], 'built-in stores stay built in');
  });
});
