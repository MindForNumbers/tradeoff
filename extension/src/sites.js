import { findStore } from './stores.js';

/*
 * Sites the user enabled in the popup. The source of truth is Chrome's granted optional
 * host permissions (https://<host>/*); this module turns those into sites. Pure: the
 * background does the Chrome calls.
 */

/** The permission pattern for one site, e.g. 'https://shop.example.com/*'. */
export const originPattern = (origin) => `${origin}/*`;

/** The content script registration id for an enabled site. */
export const scriptIdFor = (host) => `site-${host}`;

/**
 * 'https://shop.example.com/*' -> 'https://shop.example.com'. Null for anything that isn't
 * exactly one https site: wildcards ('https://*\/*', 'https://*.example.com/*'), other
 * schemes or paths. A wildcard grant (Chrome's "On all sites") never counts as enabling a site.
 */
export function originFromPattern(pattern) {
  const match = /^https:\/\/([a-z0-9.-]+(?::\d{1,5})?)\/\*$/i.exec(String(pattern ?? ''));
  if (!match || match[1].startsWith('.') || match[1].includes('..')) return null;
  return `https://${match[1].toLowerCase()}`;
}

/** True for a built-in store (the demo store, Amazon), which never needs enabling. */
export function isBuiltInUrl(url) {
  try {
    return Boolean(findStore(url instanceof URL ? url : new URL(url)));
  } catch {
    return false;
  }
}

/** Sites the user enabled, from chrome.permissions.getAll().origins (built-in stores left out). */
export function enabledOriginsFrom(grantedPatterns) {
  const origins = new Set();
  for (const pattern of grantedPatterns ?? []) {
    const origin = originFromPattern(pattern);
    if (origin && !isBuiltInUrl(`${origin}/`)) origins.add(origin);
  }
  return [...origins].sort();
}

/** True if the user can enable TradeOff on this page: an https site that isn't built in. */
export function canEnableUrl(url) {
  try {
    const u = url instanceof URL ? url : new URL(url);
    return u.protocol === 'https:' && !isBuiltInUrl(u) && Boolean(originFromPattern(originPattern(u.origin)));
  } catch {
    return false;
  }
}
