import { useSyncExternalStore } from 'react';
import { applyTheme, parseTheme, readLocalTheme, THEME_KEY, watchSystemTheme, writeLocalTheme } from './theme.js';

/*
 * The dashboard's theme preference (System / Light / Dark): kept in localStorage so it applies
 * before sign-in (index.html's boot script reads the same key), put on <html> at once, and
 * followed live: the OS switching light/dark (System), and other tabs changing it.
 * Syncing to users/{uid}.theme is done by the caller (DashboardData.jsx, the account menu).
 */

let preference = readLocalTheme();
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

/** Sets the preference on this device and applies it. Returns false if it isn't valid. */
export function setThemePreference(next) {
  const valid = parseTheme(next);
  if (!valid) return false;
  if (valid !== preference) {
    preference = valid;
    writeLocalTheme(valid);
    emit();
  }
  applyTheme(valid);
  return true;
}

export const getThemePreference = () => preference;

/** Starts following the OS and other tabs (once, from main.jsx). Returns stop(). */
export function startTheme() {
  applyTheme(preference);
  const stopSystem = watchSystemTheme(() => applyTheme(preference));
  const onStorage = (e) => {
    if (e.key === THEME_KEY && parseTheme(e.newValue) && e.newValue !== preference) {
      preference = e.newValue;
      applyTheme(preference);
      emit();
    }
  };
  globalThis.addEventListener?.('storage', onStorage);
  return () => {
    stopSystem();
    globalThis.removeEventListener?.('storage', onStorage);
  };
}

export function useThemePreference() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    getThemePreference,
    getThemePreference
  );
}
