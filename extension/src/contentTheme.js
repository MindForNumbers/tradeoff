import { parseTheme, resolveTheme, systemPrefersDark, THEME_STORAGE_KEY, watchSystemTheme } from '../../src/lib/theme.js';

/*
 * Light / dark for what the content script puts on store pages: the overlay (passed as ?theme=),
 * and the toast, hover goal bar and urgency pill (closed shadow roots). They follow the user's
 * setting (chrome.storage.local, kept in sync with users/{uid}.theme), never the store's colours.
 * Each widget's host element carries data-tradeoff-theme="light|dark"; SHADOW_THEME_CSS turns
 * that into the colour tokens its styles use.
 */

export const THEME_ATTR = 'data-tradeoff-theme';

let preference = 'system';
let started = false;
const hosts = new Set();

/** The current preference ('system' | 'light' | 'dark'), for the overlay's ?theme=. */
export const themePreference = () => preference;

/** 'light' or 'dark' right now. */
export const resolvedContentTheme = () => resolveTheme(preference, systemPrefersDark());

function refresh() {
  const theme = resolvedContentTheme();
  for (const host of hosts) {
    if (host.isConnected) host.setAttribute(THEME_ATTR, theme);
    else hosts.delete(host);
  }
}

/** Marks a widget's host element with the theme, and keeps it current while it's on the page. */
export function themeHost(host) {
  host.setAttribute(THEME_ATTR, resolvedContentTheme());
  hosts.add(host);
}

/** Reads the setting and follows it (chrome.storage changes, the OS switching). Once per page. */
export function startContentTheme() {
  if (started) return;
  started = true;
  const set = (value) => {
    const valid = parseTheme(value);
    if (!valid) return;
    preference = valid;
    refresh();
  };
  try {
    chrome.storage.local
      .get(THEME_STORAGE_KEY)
      .then((stored) => set(stored?.[THEME_STORAGE_KEY]))
      .catch(() => {});
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes[THEME_STORAGE_KEY]) set(changes[THEME_STORAGE_KEY].newValue);
    });
  } catch {
    // a stale script after an extension update: it keeps the default
  }
  watchSystemTheme(refresh);
}

/**
 * The colour tokens for the shadow-root widgets, dark by default (TradeOff's original look) and
 * light on :host([data-tradeoff-theme=light]). Light colours keep WCAG AA contrast on white.
 */
export const SHADOW_THEME_CSS = `
  :host {
    --to-surface: rgba(24, 24, 27, 0.97); --to-surface-hover: rgba(39, 39, 42, 0.97);
    --to-border: rgba(255, 255, 255, 0.1); --to-divider: rgba(255, 255, 255, 0.08);
    --to-shadow: rgba(0, 0, 0, 0.35); --to-hover: rgba(255, 255, 255, 0.08);
    --to-text: #fafafa; --to-text-2: #e4e4e7; --to-text-3: #d4d4d8; --to-muted: #a1a1aa;
    --to-accent: #6ee7b7; --to-accent-bg: rgba(16, 185, 129, 0.15);
    --to-warn: #fcd34d; --to-warn-dot: #fbbf24; --to-warn-bg: rgba(251, 191, 36, 0.15);
    --to-hit: #fda4af; --to-track: rgba(255, 255, 255, 0.12); --to-saved: #34d399;
    --to-slice-a: #fb7185; --to-slice-b: #f43f5e;
    --to-action-bg: #fafafa; --to-action-text: #18181b; --to-action-hover: #e4e4e7;
  }
  :host([${THEME_ATTR}="light"]) {
    --to-surface: rgba(255, 255, 255, 0.98); --to-surface-hover: rgba(244, 244, 245, 0.98);
    --to-border: rgba(0, 0, 0, 0.1); --to-divider: rgba(0, 0, 0, 0.08);
    --to-shadow: rgba(0, 0, 0, 0.14); --to-hover: rgba(0, 0, 0, 0.06);
    --to-text: #18181b; --to-text-2: #27272a; --to-text-3: #3f3f46; --to-muted: #52525b;
    --to-accent: #065f46; --to-accent-bg: rgba(4, 120, 87, 0.12);
    --to-warn: #92400e; --to-warn-dot: #d97706; --to-warn-bg: rgba(217, 119, 6, 0.14);
    --to-hit: #be123c; --to-track: rgba(0, 0, 0, 0.1); --to-saved: #059669;
    --to-slice-a: #e11d48; --to-slice-b: #be123c;
    --to-action-bg: #18181b; --to-action-text: #fafafa; --to-action-hover: #3f3f46;
  }
`;
