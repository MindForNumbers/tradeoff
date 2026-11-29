import { applyTheme, parseTheme, THEME_STORAGE_KEY, watchSystemTheme, writeLocalTheme } from '../../src/lib/theme.js';

/*
 * Light / dark for the extension's own pages (the popup and the overlay). The setting lives in
 * chrome.storage.local (THEME_STORAGE_KEY); the boot script (public/theme-boot.js) already applied
 * it before first paint. This keeps it live: chrome.storage changes (the popup, or the dashboard
 * via users/{uid}.theme) and the OS switching light/dark while it's on System.
 *   colorScheme  set color-scheme too (the popup; not the overlay, see overlay.css)
 *   mirror       keep a localStorage copy for the popup's boot script
 * Returns { get, set, stop }; onChange(preference) is called when it changes.
 */
export function followExtensionTheme({ initial = 'system', colorScheme = true, mirror = false, onChange } = {}) {
  let preference = parseTheme(initial) ?? 'system';
  const apply = () => applyTheme(preference, { colorScheme });
  const set = (next) => {
    const valid = parseTheme(next);
    if (!valid) return;
    if (mirror) writeLocalTheme(valid);
    if (valid === preference) return void apply();
    preference = valid;
    apply();
    onChange?.(valid);
  };
  apply();
  const storage = globalThis.chrome?.storage;
  storage?.local
    ?.get(THEME_STORAGE_KEY)
    .then((stored) => {
      if (stored?.[THEME_STORAGE_KEY]) set(stored[THEME_STORAGE_KEY]);
    })
    .catch(() => {});
  const onStored = (changes, area) => {
    if (area === 'local' && changes[THEME_STORAGE_KEY]) set(changes[THEME_STORAGE_KEY].newValue);
  };
  storage?.onChanged?.addListener(onStored);
  const stopSystem = watchSystemTheme(apply);
  return {
    get: () => preference,
    set,
    stop() {
      stopSystem();
      storage?.onChanged?.removeListener?.(onStored);
    },
  };
}
