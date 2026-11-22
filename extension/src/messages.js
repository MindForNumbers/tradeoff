/*
 * Message protocols used by the extension.
 *
 * 1) window.postMessage: overlay page (iframe) -> content script (store page)
 *      { type: 'tradeoff:decision', decision: 'save' | 'buy' }
 *      { type: 'tradeoff:close' }
 *
 * 2) chrome.runtime messaging: content script / overlay -> background -> offscreen
 *      { type: 'tradeoff:warm' }                       content script, once per supported page
 *      { type: 'tradeoff:run', payload: RunPayload }   overlay
 *    The background forwards them to the offscreen document with target: 'offscreen'.
 *    Every reply is { ok: true, result } or { ok: false, error: { name, message } }.
 */

/* ---------- overlay <-> content script (postMessage) ---------- */

export const MSG_DECISION = 'tradeoff:decision';
export const MSG_CLOSE = 'tradeoff:close';
export const DECISIONS = ['save', 'buy'];

/** Query parameters the content script passes to overlay.html. */
export const PARAM = {
  total: 'total',
  store: 'store',
  item: 'item',
  arrivedVia: 'arrivedVia', // one of ARRIVAL_VALUES (arrival.js); private, on-device only
  parentOrigin: 'parentOrigin', // where the overlay posts its messages
};

/* ---------- engine (chrome.runtime messaging) ---------- */

export const MSG_WARM = 'tradeoff:warm';
export const MSG_RUN = 'tradeoff:run';
export const OFFSCREEN_TARGET = 'offscreen';
export const OFFSCREEN_PATH = 'offscreen.html';
export const OVERLAY_PATH = 'overlay.html';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max) => typeof v === 'string' && v.length <= max;
const isNumber = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/**
 * Validates a tradeoff:run payload. Returns a clean copy with only the expected
 * fields, or null if anything is missing, the wrong type or out of range.
 */
export function parseRunPayload(payload) {
  if (!isObject(payload)) return null;
  const { goal, cartTotal, monthlySavings, privateContext } = payload;
  if (
    !isObject(goal) ||
    !isText(goal.goalName, 200) ||
    !isNumber(goal.goalTarget, 0, 1e9) ||
    !isNumber(goal.goalCurrent, 0, 1e9) ||
    !isNumber(cartTotal, 0.01, 1e9) ||
    !isNumber(monthlySavings, 0.01, 1e9) ||
    !isObject(privateContext) ||
    !isNumber(privateContext.impulseScore, 0, 100) ||
    !isText(privateContext.itemCategory, 200) ||
    !isText(privateContext.store, 200) ||
    !isText(privateContext.arrivedVia, 100)
  ) {
    return null;
  }
  return {
    goal: { goalName: goal.goalName, goalTarget: goal.goalTarget, goalCurrent: goal.goalCurrent },
    cartTotal,
    monthlySavings,
    privateContext: {
      impulseScore: privateContext.impulseScore,
      itemCategory: privateContext.itemCategory,
      store: privateContext.store,
      arrivedVia: privateContext.arrivedVia,
    },
  };
}

/** True if `result` has the shape the overlay renders (what runOpportunityCostEngine returns). */
export function isEngineResult(result) {
  return (
    isObject(result) &&
    (result.route === 'on-device' || result.route === 'cloud') &&
    isText(result.message, 2000) &&
    result.message.length > 0 &&
    typeof result.validated === 'boolean' &&
    isNumber(result.latencyMs, 0, 1e7) &&
    (result.sentToCloud === null || result.sentToCloud === undefined || isObject(result.sentToCloud))
  );
}

/** Errors can't cross chrome.runtime messaging as Error objects: send a plain shape. */
export function serializeError(err, fallbackName = 'Error') {
  return {
    name: String(err?.name ?? fallbackName).slice(0, 100),
    message: String(err?.message ?? err ?? 'Unknown error').slice(0, 1000),
  };
}
