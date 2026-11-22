/*
 * Message protocols used by the extension.
 *
 * 1) window.postMessage: overlay page (iframe) -> content script (store page)
 *      { type: 'tradeoff:decision', decision: 'save' | 'buy', goalName? }   goalName: for the "Saved" toast
 *      { type: 'tradeoff:close' }
 *
 * 2) chrome.runtime messaging: content script / overlay -> background -> offscreen
 *      { type: 'tradeoff:warm' }                       content script, once per supported page
 *      { type: 'tradeoff:run', payload: RunPayload }   overlay
 *      { type: 'tradeoff:context' }                    overlay: sign-in state, goals, monthly savings
 *      { type: 'tradeoff:sign-out' }                   overlay
 *      { type: 'tradeoff:sign-in' }                    overlay; the background opens the sign-in page
 *      { type: 'tradeoff:decision', payload: DecisionRecord }   overlay, signed in: saved to Firestore
 *    (tradeoff:decision is also the postMessage type above; the two channels are separate.)
 *    The background forwards them to the offscreen document with target: 'offscreen'
 *    (except sign-in, which it handles itself).
 *    Every reply is { ok: true, result } or { ok: false, error: { name, message } }.
 *
 * 3) External messaging: hosted sign-in page (SIGN_IN_URL) -> background -> offscreen
 *      { type: 'tradeoff:credential', idToken }        after Google sign-in on the hosted page
 *    Only SIGN_IN_ORIGIN can send it (manifest externally_connectable + sender checks).
 *
 * 4) Broadcast: offscreen -> overlay
 *      { type: 'tradeoff:auth-changed' }               the overlay reloads its context
 */

/* ---------- overlay <-> content script (postMessage) ---------- */

export const MSG_DECISION = 'tradeoff:decision';
export const MSG_CLOSE = 'tradeoff:close';
export const DECISIONS = ['save', 'buy'];

/** The optional goal name on a 'save' postMessage, for the page's "Saved $X toward …" toast. */
export function parseToastGoalName(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 ? value : null;
}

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
export const MSG_CONTEXT = 'tradeoff:context';
export const MSG_SIGN_IN = 'tradeoff:sign-in';
export const MSG_SIGN_OUT = 'tradeoff:sign-out';
export const MSG_CREDENTIAL = 'tradeoff:credential';
export const MSG_AUTH_CHANGED = 'tradeoff:auth-changed';
export const OFFSCREEN_TARGET = 'offscreen';
export const OFFSCREEN_PATH = 'offscreen.html';
export const OVERLAY_PATH = 'overlay.html';

/* ---------- sign-in ---------- */

// Fixed by the "key" in manifest.json, so the hosted sign-in page knows where to send the token.
export const EXTENSION_ID = 'kcegoipihmgmfdcpflnlbafjcbgbkgnm';
// The project's default Firebase Hosting site. Must match externally_connectable in manifest.json
// (the extension build checks this).
export const SIGN_IN_ORIGIN = `https://${import.meta.env.VITE_FIREBASE_PROJECT_ID}.web.app`;
export const SIGN_IN_PATH = '/extension-sign-in.html';
export const SIGN_IN_URL = `${SIGN_IN_ORIGIN}${SIGN_IN_PATH}`;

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

/** Validates a tradeoff:credential message. Returns { idToken } or null. */
export function parseCredential(message) {
  if (!isObject(message) || !isText(message.idToken, 8192) || message.idToken.length < 20) return null;
  // A Google ID token is a JWT: three base64url parts.
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(message.idToken)) return null;
  return { idToken: message.idToken };
}

/**
 * Validates the tradeoff:context reply. Returns a clean copy or null.
 *   { signedIn: false }
 *   { signedIn: true, user: { displayName }, goals: [{ id, goalName, goalTarget, goalCurrent }],
 *     monthlySavings, monthlySavingsIsDefault }
 */
export function parseContext(ctx) {
  if (!isObject(ctx) || typeof ctx.signedIn !== 'boolean') return null;
  if (!ctx.signedIn) return { signedIn: false };
  if (
    !isObject(ctx.user) ||
    !isText(ctx.user.displayName, 200) ||
    !Array.isArray(ctx.goals) ||
    ctx.goals.length > 200 ||
    !isNumber(ctx.monthlySavings, 0.01, 1e9) ||
    typeof ctx.monthlySavingsIsDefault !== 'boolean'
  ) {
    return null;
  }
  const goals = [];
  for (const g of ctx.goals) {
    if (
      !isObject(g) ||
      !isText(g.id, 200) ||
      !isText(g.goalName, 200) ||
      !isNumber(g.goalTarget, 0, 1e9) ||
      !isNumber(g.goalCurrent, 0, 1e9)
    ) {
      return null;
    }
    goals.push({ id: g.id, goalName: g.goalName, goalTarget: g.goalTarget, goalCurrent: g.goalCurrent });
  }
  return {
    signedIn: true,
    user: { displayName: ctx.user.displayName },
    goals,
    monthlySavings: ctx.monthlySavings,
    monthlySavingsIsDefault: ctx.monthlySavingsIsDefault,
  };
}

/* ---------- decisions (Firestore: users/{uid}/intercepts) ---------- */

export const RECORDED_DECISIONS = ['saved', 'bought'];
export const RECORDED_ROUTES = ['on-device', 'cloud', 'fallback'];

const isOptional = (check) => (v) => v === null || check(v);

/**
 * Validates a tradeoff:decision payload (one overlay choice). Returns a clean copy
 * with only these fields, or null. No impulse or browsing signals are accepted.
 *   { decision, amount, goalId, goalName, store, itemName, route, validated,
 *     daysDelayed, percentOfRemaining }
 * goalId, goalName, daysDelayed and percentOfRemaining are null when the user has no goal.
 */
export function parseDecisionRecord(payload) {
  if (!isObject(payload)) return null;
  const p = payload;
  if (
    !RECORDED_DECISIONS.includes(p.decision) ||
    !isNumber(p.amount, 0.01, 1e9) ||
    !isOptional((v) => isText(v, 200) && v.length > 0)(p.goalId) ||
    !isOptional((v) => isText(v, 200))(p.goalName) ||
    !isText(p.store, 200) ||
    !isText(p.itemName, 200) ||
    !RECORDED_ROUTES.includes(p.route) ||
    typeof p.validated !== 'boolean' ||
    !isOptional((v) => Number.isInteger(v) && v >= 0 && v <= 1e6)(p.daysDelayed) ||
    !isOptional((v) => isNumber(v, 0, 1e6))(p.percentOfRemaining) ||
    (p.goalId === null) !== (p.goalName === null)
  ) {
    return null;
  }
  return {
    decision: p.decision,
    amount: p.amount,
    goalId: p.goalId,
    goalName: p.goalName,
    store: p.store,
    itemName: p.itemName,
    route: p.route,
    validated: p.validated,
    daysDelayed: p.daysDelayed,
    percentOfRemaining: p.percentOfRemaining,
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
