import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// A chrome.storage.local with a theme, and its onChanged listeners.
const listeners = [];
globalThis.chrome = {
  storage: {
    local: { get: async () => ({ theme: 'light' }) },
    onChanged: { addListener: (l) => listeners.push(l) },
  },
};
const { SHADOW_THEME_CSS, THEME_ATTR, resolvedContentTheme, startContentTheme, themeHost, themePreference } = await import('./contentTheme.js');

const host = () => {
  const attrs = {};
  return { isConnected: true, setAttribute: (k, v) => (attrs[k] = v), attrs };
};

describe('light / dark on store pages (overlay, toast, goal bar, urgency pill)', () => {
  it('follows the user’s setting from chrome.storage, live, on every widget host', async () => {
    startContentTheme();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(themePreference(), 'light');
    const toast = host();
    themeHost(toast);
    assert.equal(toast.attrs[THEME_ATTR], 'light');
    listeners.forEach((l) => l({ theme: { newValue: 'dark' } }, 'local'));
    assert.equal(toast.attrs[THEME_ATTR], 'dark', 'an open widget switches at once');
    listeners.forEach((l) => l({ theme: { newValue: 'sepia' } }, 'local'));
    assert.equal(themePreference(), 'dark', 'an unknown value is ignored');
    listeners.forEach((l) => l({ theme: { newValue: 'light' } }, 'sync'));
    assert.equal(themePreference(), 'dark', 'only chrome.storage.local counts');
    assert.equal(resolvedContentTheme(), 'dark');
  });

  it('the widgets’ colours are tokens, with a light set on the host attribute', () => {
    assert.match(SHADOW_THEME_CSS, new RegExp(`:host\\(\\[${THEME_ATTR}="light"\\]\\)`));
    for (const token of ['--to-surface', '--to-text', '--to-muted', '--to-accent', '--to-warn', '--to-hit']) {
      assert.equal(SHADOW_THEME_CSS.split(`${token}:`).length - 1, 2, `${token}: a dark and a light value`);
    }
  });
});
