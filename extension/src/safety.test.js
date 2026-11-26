import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// TradeOff must never place an order or submit a form for the shopper.
const files = ['content.js', 'detect.js', 'adapters.js', 'overlay.js', 'toast.js', 'stale.js'].map((f) => [
  f,
  readFileSync(new URL(`./${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''),
]);

describe('safety: the content script never acts for the shopper', () => {
  it('never clicks, submits or dispatches events', () => {
    for (const [name, code] of files) {
      assert.ok(!/\.click\(\)/.test(code), `${name}: .click()`);
      assert.ok(!/\.submit\(\)|requestSubmit\(/.test(code), `${name}: submit`);
      assert.ok(!/dispatchEvent\(/.test(code), `${name}: dispatchEvent`);
    }
  });

  it('only reads the store (GET /cart.js), never posts to it', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    const fetches = [...content.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(fetches, ["'/cart.js', { credentials: 'same-origin', headers: { Accept: 'application/json' } }"]);
  });

  it('blocks a click only after the overlay really opened', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    const intercept = content.slice(content.indexOf('function intercept('), content.indexOf('const onClick'));
    assert.ok(intercept.indexOf('if (!opened) return;') < intercept.lastIndexOf('block(event)'), 'block() comes after the overlay opened');
    assert.match(intercept, /if \(!result\.total\) \{[\s\S]*?return;/, 'no total: let it through');
  });
});
