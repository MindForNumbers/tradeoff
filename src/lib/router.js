import { useEffect, useSyncExternalStore } from 'react';

/*
 * A tiny client-side router for the dashboard (History API). Firebase Hosting rewrites unknown
 * paths to index.html, and Vite's dev server does the same, so /activity, /goals … load the app.
 */

export const ROUTES = [
  { path: '/', label: 'Home', nav: true },
  { path: '/activity', label: 'Activity', nav: true },
  { path: '/goals', label: 'Goals', nav: true },
  { path: '/coach', label: 'Coach', nav: true },
  { path: '/how-it-works', label: 'How it works', nav: true },
  { path: '/wrapped', label: 'Wrapped', nav: false },
  { path: '/welcome', label: 'Welcome', nav: false },
];

/** The known route for a pathname ('/goals/' → '/goals'); unknown paths go Home. */
export function routeFor(pathname) {
  const clean = `/${String(pathname ?? '/').split(/[?#]/)[0].replace(/^\/+|\/+$/g, '')}`;
  return ROUTES.some((r) => r.path === clean) ? clean : '/';
}

const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());
if (typeof window !== 'undefined') window.addEventListener('popstate', notify);

function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** The current route ('/', '/activity', …). */
export function useRoute() {
  return useSyncExternalStore(subscribe, () => routeFor(window.location.pathname), () => '/');
}

/** Goes to `path` (adds a history entry) and scrolls to the top. */
export function navigate(path) {
  if (routeFor(path) === routeFor(window.location.pathname) && !path.includes('#')) return;
  window.history.pushState({}, '', path);
  window.scrollTo?.(0, 0);
  notify();
}

/** Sets the document title for a page. */
export function useTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · TradeOff` : 'TradeOff · Calculate your true opportunity cost';
  }, [title]);
}
