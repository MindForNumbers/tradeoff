/*
 * Firebase Performance Monitoring, for the hosted dashboard only.
 *
 * ENABLED is decided at build time: true only in a production dashboard build (the hosted
 * site). In the extension build (MODE 'extension') and in `npm run dev` (localhost) it is
 * false, so the dynamic import below is dropped and no Performance SDK is bundled.
 *
 * Custom traces carry only technical attributes (route, outcome, fallback code): never goal
 * names, amounts, items, stores or anything else about the user.
 */

const ENABLED = import.meta.env.PROD && import.meta.env.MODE !== 'extension';

let perfPromise = null;

function loadPerformance() {
  if (!ENABLED) return null;
  perfPromise ??= Promise.all([import('firebase/performance'), import('./firebaseCore')])
    .then(([sdk, { app }]) => ({ sdk, perf: sdk.getPerformance(app) }))
    .catch((err) => {
      console.info('[perf] Performance Monitoring unavailable:', err?.message ?? err);
      return null;
    });
  return perfPromise;
}

/** Starts Performance Monitoring early, so page-load timings are collected too. */
export function initPerformance() {
  loadPerformance();
}

/** Trace attributes allowed by this module: technical values only. */
export const TRACE_ATTRIBUTES = ['route', 'outcome', 'fallback_code'];
const VALUE_RE = /^[a-z0-9-]{1,40}$/;

/**
 * Starts a custom trace. Returns { stop(attributes) }; attributes are limited to
 * TRACE_ATTRIBUTES with short lowercase values (e.g. { route: 'cloud', outcome: 'ok' }).
 * Never throws and never delays the engine: if the SDK isn't ready, the trace is skipped.
 */
export function startTrace(name) {
  const ready = loadPerformance();
  if (!ready) return { stop() {} };
  const startedAt = Date.now();
  return {
    stop(attributes = {}) {
      const durationMs = Math.max(0, Date.now() - startedAt);
      ready.then((loaded) => {
        if (!loaded) return;
        try {
          const options = { attributes: cleanAttributes(attributes) };
          loaded.sdk.trace(loaded.perf, name).record(startedAt, durationMs, options);
        } catch (err) {
          console.info(`[perf] trace ${name} skipped:`, err?.message ?? err);
        }
      });
    },
  };
}

/** Keeps only allowed attribute names with short lowercase values. Exported for tests. */
export function cleanAttributes(attributes) {
  const clean = {};
  for (const key of TRACE_ATTRIBUTES) {
    const value = attributes?.[key];
    if (typeof value === 'string' && VALUE_RE.test(value)) clean[key] = value;
  }
  return clean;
}
