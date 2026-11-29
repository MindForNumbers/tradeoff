import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyTheme, parseTheme, readLocalTheme, resolveTheme, systemPrefersDark, THEMES, watchSystemTheme, writeLocalTheme } from './theme.js';

const media = (dark) => {
  const listeners = new Set();
  return {
    matchMedia: (q) => ({
      matches: q.includes('dark') ? dark : !dark,
      addEventListener: (_, l) => listeners.add(l),
      removeEventListener: (_, l) => listeners.delete(l),
    }),
    fire: () => listeners.forEach((l) => l()),
    listeners,
  };
};
const memory = (initial = {}) => {
  const data = { ...initial };
  return { getItem: (k) => data[k] ?? null, setItem: (k, v) => (data[k] = String(v)), data };
};

describe('light / dark', () => {
  it('System (the default) follows the OS; Light and Dark override it', () => {
    assert.deepEqual(THEMES, ['system', 'light', 'dark']);
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('system', false), 'light');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('dark', false), 'dark');
    assert.equal(resolveTheme(undefined, false), 'light');
  });

  it('only the three values are accepted', () => {
    for (const bad of ['sepia', '', null, undefined, 1, {}, 'Light']) assert.equal(parseTheme(bad), null);
    assert.equal(parseTheme('dark'), 'dark');
  });

  it('with no OS preference (or no matchMedia) it stays dark, the original look', () => {
    assert.equal(systemPrefersDark({}), true);
    assert.equal(systemPrefersDark({ matchMedia: () => ({ matches: false }) }), true);
    assert.equal(systemPrefersDark(media(false)), false);
  });

  it('applies to <html>: data-theme, and color-scheme unless asked not to (the overlay)', () => {
    const root = { dataset: {}, style: {} };
    assert.equal(applyTheme('light', { root }), 'light');
    assert.deepEqual([root.dataset.theme, root.style.colorScheme], ['light', 'light']);
    const frame = { dataset: {}, style: {} };
    applyTheme('dark', { root: frame, colorScheme: false });
    assert.deepEqual([frame.dataset.theme, frame.style.colorScheme], ['dark', undefined]);
    applyTheme('system', { root, prefersDark: true });
    assert.equal(root.dataset.theme, 'dark');
  });

  it('updates live when the OS switches, until stopped', () => {
    const win = media(true);
    let calls = 0;
    const stop = watchSystemTheme(() => (calls += 1), win);
    win.fire();
    assert.equal(calls, 1);
    stop();
    assert.equal(win.listeners.size, 0);
  });

  it('kept on the device: a bad or missing value reads as System; blocked storage is fine', () => {
    const store = memory();
    assert.equal(readLocalTheme(store), 'system');
    writeLocalTheme('light', store);
    assert.equal(readLocalTheme(store), 'light');
    writeLocalTheme('sepia', store);
    assert.equal(readLocalTheme(store), 'light');
    assert.equal(readLocalTheme(memory({ 'tradeoff:theme': 'neon' })), 'system');
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
    assert.equal(readLocalTheme(blocked), 'system');
    assert.doesNotThrow(() => writeLocalTheme('dark', blocked));
  });
});
