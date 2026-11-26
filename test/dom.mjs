// Test-only: a jsdom page for the DOM tests (store markup fixtures). Installs the few browser
// globals the extension code uses at module level or by name (NodeFilter, HTMLFormElement).
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';

/** A jsdom window for `html` at `url`. */
export function domFor(html, url = 'https://shop.example.com/') {
  const dom = new JSDOM(html, { url });
  globalThis.NodeFilter = dom.window.NodeFilter;
  return dom.window;
}

/** A jsdom window for a fixture file next to `importMetaUrl` (e.g. './fixtures/x.html'). */
export function fixture(path, importMetaUrl, url) {
  return domFor(readFileSync(new URL(path, importMetaUrl), 'utf8'), url);
}
