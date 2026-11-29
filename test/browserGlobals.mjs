// Test-only: makes a jsdom window the global browser environment (window, document, location,
// DOM classes, timers stay Node's), for component and content-script tests.
import { domFor } from './dom.mjs';

const OWN = ['window', 'document', 'location', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'MutationObserver', 'CustomEvent', 'MessageEvent', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'FocusEvent', 'Event', 'EventTarget', 'Node', 'NodeFilter', 'Element', 'HTMLElement', 'HTMLFormElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLAnchorElement', 'HTMLIFrameElement', 'ShadowRoot', 'DocumentFragment', 'Text', 'DOMParser', 'getSelection', 'history', 'IntersectionObserver'];

/** Installs a jsdom window for `html` at `url` as the global environment. Returns the window. */
export function installBrowser(html, url) {
  const window = domFor(html, url);
  window.requestAnimationFrame ??= (fn) => setTimeout(() => fn(Date.now()), 0);
  window.cancelAnimationFrame ??= (id) => clearTimeout(id);
  for (const key of OWN) {
    if (window[key] === undefined) continue;
    Object.defineProperty(globalThis, key, { value: key === 'window' ? window : window[key], configurable: true, writable: true });
  }
  return window;
}

/** Waits for `check()` to be truthy (polling), or fails after `ms`. */
export async function until(check, ms = 2000, what = 'the condition') {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
