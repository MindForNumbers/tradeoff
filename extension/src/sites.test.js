import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { STORES } from './stores.js';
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
    const matches = manifest.content_scripts[0].matches;
    assert.deepEqual(matches.slice(0, 2), ['http://localhost:5173/demo-store/*', 'https://opportunity-cost-fe9d6.web.app/demo-store/*'], 'built-in stores stay built in');
    assert.ok(!matches.includes('https://www.amazon.com/*'), 'not every Amazon page');
  });

  // A Chrome match pattern's path: * is any run of characters (the query isn't matched).
  const matchesPattern = (pattern, href) => {
    const u = new URL(href);
    const [, scheme, host, path] = /^(\w+):\/\/([^/]+)(\/.*)$/.exec(pattern);
    const re = new RegExp(`^${path.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);
    return u.protocol === `${scheme}:` && u.host === host && re.test(u.pathname);
  };
  const runsOn = (href) => manifest.content_scripts[0].matches.some((p) => matchesPattern(p, href));

  it('Amazon: the content script runs on product, cart, checkout and confirmation pages only', () => {
    const amazon = STORES.find((s) => s.id === 'amazon');
    for (const path of [
      '/dp/B0TEST', '/Aurora-Earbuds/dp/B0TEST', '/gp/product/B0TEST', '/gp/aw/d/B0TEST',
      '/gp/cart/view.html?ref_=nav_cart', '/cart', '/cart/smart-wagon?newItems=1', '/gp/aw/c',
      '/gp/buy/spc/handlers/display.html', '/checkout/p/p-106-1234/spc',
      '/gp/buy/thankyou/handlers/display.html?purchaseId=1', '/checkout/p/p-123/thankyou',
    ]) {
      const href = `https://www.amazon.com${path}`;
      assert.ok(runsOn(href), `runs on ${path}`);
      assert.notEqual(amazon.pageType(new URL(href)), 'unknown', `${path} is a page TradeOff handles`);
    }
    for (const path of ['/', '/s?k=earbuds', '/gp/help/customer', '/gp/video/storefront', '/ap/signin', '/your-orders'])
      assert.ok(!runsOn(`https://www.amazon.com${path}`), `not on ${path}`);
  });

  it('the overlay can only be loaded through a per-session URL (use_dynamic_url), so pages can’t probe for TradeOff', () => {
    assert.equal(manifest.web_accessible_resources[0].use_dynamic_url, true);
  });
});
