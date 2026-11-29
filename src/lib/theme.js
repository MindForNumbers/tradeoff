/*
 * Light / dark theme, shared by the dashboard, the hosted sign-in page and the extension.
 *
 * The preference is 'system' (the default: follows prefers-color-scheme, live), 'light' or 'dark'.
 * It's kept on the device (localStorage on the dashboard's origin, chrome.storage.local in the
 * extension) so it applies before sign-in, and synced to users/{uid}.theme so the dashboard and
 * the extension share it.
 *
 * The resolved theme goes on <html data-theme="light|dark">; src/theme.css switches the colour
 * tokens on it. The tiny boot scripts (index.html, hosting/extension-sign-in.html,
 * extension/public/theme-boot.js) do the same before first paint, so there's no flash.
 */

export const THEMES = ['system', 'light', 'dark'];
export const THEME_LABELS = { system: 'System', light: 'Light', dark: 'Dark' };
export const THEME_KEY = 'tradeoff:theme'; // localStorage (dashboard origin, extension popup)
export const THEME_STORAGE_KEY = 'theme'; // chrome.storage.local (extension)
export const THEME_PARAM = 'theme'; // overlay.html's query parameter
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** A valid preference, or null. */
export const parseTheme = (value) => (THEMES.includes(value) ? value : null);

/** True when the OS asks for dark (and when it can't be told: dark is TradeOff's original look). */
export function systemPrefersDark(win = globalThis) {
  try {
    return typeof win.matchMedia === 'function' ? win.matchMedia(DARK_QUERY).matches || !win.matchMedia('(prefers-color-scheme: light)').matches : true;
  } catch {
    return true;
  }
}

/** 'light' or 'dark' for a preference. */
export function resolveTheme(preference, prefersDark = systemPrefersDark()) {
  if (preference === 'light' || preference === 'dark') return preference;
  return prefersDark ? 'dark' : 'light';
}

/**
 * Puts the resolved theme on <html>. colorScheme: also set color-scheme (form controls and
 * scrollbars); not in the overlay, where a color-scheme that differs from the store page's makes
 * Chrome paint an opaque background behind the iframe.
 */
export function applyTheme(preference, { root = globalThis.document?.documentElement, colorScheme = true, prefersDark } = {}) {
  const resolved = resolveTheme(preference, prefersDark ?? systemPrefersDark());
  if (root) {
    root.dataset.theme = resolved;
    if (colorScheme) root.style.colorScheme = resolved;
  }
  return resolved;
}

/** Calls onChange() whenever the OS switches between light and dark. Returns stop(). */
export function watchSystemTheme(onChange, win = globalThis) {
  if (typeof win.matchMedia !== 'function') return () => {};
  const mq = win.matchMedia(DARK_QUERY);
  const handler = () => onChange();
  mq.addEventListener?.('change', handler);
  return () => mq.removeEventListener?.('change', handler);
}

export function readLocalTheme(storage = globalThis.localStorage) {
  try {
    return parseTheme(storage?.getItem(THEME_KEY)) ?? 'system';
  } catch {
    return 'system'; // storage blocked
  }
}

export function writeLocalTheme(preference, storage = globalThis.localStorage) {
  if (!parseTheme(preference)) return;
  try {
    storage?.setItem(THEME_KEY, preference);
  } catch {
    // storage blocked: it still applies for this page
  }
}
