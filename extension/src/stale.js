/*
 * An old content script after the extension was reloaded or updated: its chrome.*
 * calls throw "Extension context invalidated". Pure helpers, unit-tested; content.js
 * wires them up.
 */

/** True if `err` means this script's extension context is gone (reloaded, updated or removed). */
export function isContextInvalidated(err) {
  const text = `${err?.name ?? ''} ${err?.message ?? err ?? ''}`;
  return /Extension context invalidated|context invalidated/i.test(text);
}

/**
 * Wraps a handler (event listener, observer callback, timer, promise callback) so it never
 * throws: "Extension context invalidated" calls onStale(), anything else is logged as a
 * warning. Returns the wrapped function. Async handlers are covered too.
 */
export function guard(fn, { onStale, log = console }) {
  const handle = (err) => {
    if (isContextInvalidated(err)) onStale();
    else log.warn('[TradeOff] unexpected error; the page works as usual', err);
  };
  return function guarded(...args) {
    try {
      const result = fn.apply(this, args);
      if (result && typeof result.then === 'function') result.then(undefined, handle);
      return result;
    } catch (err) {
      handle(err);
      return undefined;
    }
  };
}

/**
 * What a stale script does when place-order is used. The first time it shows
 * "TradeOff was updated. Refresh this page." and holds that one event, so the notice is
 * seen; after that, place-order always goes through. Returns 'notice' | 'allow'.
 */
export function createStaleGate() {
  let noticed = false;
  return {
    onPlaceOrder() {
      if (noticed) return 'allow';
      noticed = true;
      return 'notice';
    },
  };
}

export const UPDATED_NOTICE = {
  title: 'TradeOff was updated. Refresh this page.',
  sub: 'Or place your order again to continue without TradeOff.',
  action: 'Refresh',
};
