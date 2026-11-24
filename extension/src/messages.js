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
 *      { type: 'tradeoff:signal', signal, ... }        content script: impulse signals (see parseSignal);
 *                                                      the background keeps them per tab, never sent anywhere
 *      { type: 'tradeoff:impulse' }                    overlay: this tab's impulse score and Boss cooldown;
 *                                                      answered by the background
 *      { type: 'tradeoff:status' }                     popup: sign-in, engine, saves, tone and this site's pause
 *                                                      state (see parseStatus); the background adds the site part
 *      { type: 'tradeoff:set-tone', tone }             popup, signed in: saved to users/{uid}.tone
 *      { type: 'tradeoff:pause-site', paused }         popup: pause or resume TradeOff on the active tab's site;
 *                                                      the site comes from the tab, never from the message
 *    (tradeoff:decision is also the postMessage type above; the two channels are separate.)
 *    Sign-in and sign-out also come from the popup.
 *    The background forwards them to the offscreen document with target: 'offscreen'
 *    (except sign-in, signals, impulse and pause-site, which it handles itself). The background
 *    also asks the offscreen document for { type: 'tradeoff:boss-config' } (Remote Config).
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
export const MSG_READY = 'tradeoff:ready';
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
export const MSG_SIGNAL = 'tradeoff:signal';
export const MSG_IMPULSE = 'tradeoff:impulse';
export const MSG_BOSS_CONFIG = 'tradeoff:boss-config';
export const MSG_STATUS = 'tradeoff:status';
export const MSG_SET_TONE = 'tradeoff:set-tone';
export const MSG_PAUSE_SITE = 'tradeoff:pause-site';
export const OFFSCREEN_TARGET = 'offscreen';
export const OFFSCREEN_PATH = 'offscreen.html';
export const OVERLAY_PATH = 'overlay.html';
export const POPUP_PATH = 'popup.html';

/** chrome.storage.local: { [host]: true } for sites where the user paused TradeOff (popup toggle). */
export const PAUSED_SITES_KEY = 'pausedSites';

/** Where "Open dashboard" goes. The dashboard isn't hosted, so the local dev server by default. */
export const DASHBOARD_URL = import.meta.env.VITE_DASHBOARD_URL || 'http://localhost:5173/';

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
const isOptional = (check) => (v) => v === null || check(v);

/* ---------- impulse score (private: on-device only) ---------- */

export const IMPULSE_LEVEL_VALUES = ['low', 'medium', 'high'];
export const MAX_REASONS = 8;
const REASON_MAX_LENGTH = 60;

/** An array of up to MAX_REASONS short, non-empty labels. */
const isReasonLabels = (v) =>
  Array.isArray(v) && v.length <= MAX_REASONS && v.every((r) => isText(r, REASON_MAX_LENGTH) && r.length > 0);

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
    !isOptional((v) => isNumber(v, 0, 100))(privateContext.impulseScore) ||
    !isText(privateContext.itemCategory, 200) ||
    !isText(privateContext.store, 200) ||
    !isText(privateContext.arrivedVia, 100)
  ) {
    return null;
  }
  // Added in step 3.6, so optional: the level and reasons behind the impulse score.
  const impulseLevel = privateContext.impulseLevel ?? null;
  const impulseReasons = privateContext.impulseReasons ?? [];
  if (
    !(impulseLevel === null || IMPULSE_LEVEL_VALUES.includes(impulseLevel)) ||
    !isReasonLabels(impulseReasons) ||
    (privateContext.impulseScore === null && (impulseLevel !== null || impulseReasons.length > 0))
  ) {
    return null;
  }
  return {
    goal: { goalName: goal.goalName, goalTarget: goal.goalTarget, goalCurrent: goal.goalCurrent },
    cartTotal,
    monthlySavings,
    privateContext: {
      impulseScore: privateContext.impulseScore,
      impulseLevel,
      impulseReasons: [...impulseReasons],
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
/*
 * Which reality check the user had when they decided:
 *   'on-device' | 'cloud'   the AI answered (validated says whether its sentence passed the fact check)
 *   'pending'               decided before the AI answered (or with no goal, so nothing was asked)
 *   'fallback'              the engine failed, so the overlay showed the sentence built on this device
 * Records saved before step 3.7 use 'fallback' for both of the last two.
 */
export const RECORDED_ROUTES = ['on-device', 'cloud', 'pending', 'fallback'];
export const AI_ROUTES = ['on-device', 'cloud'];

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
    (p.validated && !AI_ROUTES.includes(p.route)) || // only an AI answer can be validated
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

/* ---------- impulse signals and Boss Mechanics ---------- */

export const SIGNALS = ['page', 'checkout', 'hidden', 'saved'];

/**
 * Validates a tradeoff:signal message from the content script. Returns a clean copy or null.
 *   { signal: 'page', arrival: { ad, social } }   a store page loaded (store and page type
 *                                                  come from the sender's URL, not the message)
 *   { signal: 'checkout', total, item }            the checkout shows this cart
 *   { signal: 'hidden' }                           the store tab was hidden (tab switch)
 *   { signal: 'saved' }                            "Save for 24 hours" on the current checkout
 */
export function parseSignal(message) {
  if (!isObject(message) || !SIGNALS.includes(message.signal)) return null;
  const { signal } = message;
  if (signal === 'page') {
    const a = message.arrival;
    if (!isObject(a) || typeof a.ad !== 'boolean' || typeof a.social !== 'boolean') return null;
    return { signal, arrival: { ad: a.ad, social: a.social } };
  }
  if (signal === 'checkout') {
    if (!isNumber(message.total, 0.01, 1e9) || !isText(message.item, 300)) return null;
    return { signal, total: message.total, item: message.item };
  }
  return { signal };
}

/**
 * Validates the tradeoff:impulse reply. Returns a clean copy or null.
 *   { score, level, reasons: [{ label, points }], cooldownSeconds, cooldownEndsAt, debug? }
 * cooldownEndsAt is an epoch time in ms (0 when there is no cooldown). debug (the full
 * signal breakdown) is only present for unpacked (development) installs.
 */
export function parseImpulseAssessment(reply) {
  if (!isObject(reply)) return null;
  const { score, level, reasons, cooldownSeconds, cooldownEndsAt, debug } = reply;
  if (
    !Number.isInteger(score) ||
    score < 0 ||
    score > 100 ||
    !IMPULSE_LEVEL_VALUES.includes(level) ||
    !Array.isArray(reasons) ||
    reasons.length > MAX_REASONS ||
    !reasons.every((r) => isObject(r) && isText(r.label, REASON_MAX_LENGTH) && r.label.length > 0 && isNumber(r.points, -100, 100)) ||
    !Number.isInteger(cooldownSeconds) ||
    cooldownSeconds < 0 ||
    cooldownSeconds > 300 ||
    !isNumber(cooldownEndsAt, 0, 1e14)
  ) {
    return null;
  }
  return {
    score,
    level,
    reasons: reasons.map((r) => ({ label: r.label, points: r.points })),
    cooldownSeconds,
    cooldownEndsAt,
    ...(isObject(debug) ? { debug } : {}),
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
    (result.sentToCloud === null || result.sentToCloud === undefined || isObject(result.sentToCloud)) &&
    (result.fallbackCode === null || result.fallbackCode === undefined || FALLBACK_CODES.includes(result.fallbackCode))
  );
}

/** Why a run went to the cloud (runOpportunityCostEngine's fallbackCode; null on-device). */
export const FALLBACK_CODES = [
  'forced',
  'disabled',
  'warming-up',
  'busy',
  'downloading',
  'not-downloaded',
  'unavailable',
  'unsupported',
  'failed',
];

/* ---------- popup ---------- */

export const TONES = ['gentle', 'direct', 'tough'];
export const NANO_STATES = ['ready', 'warming-up', 'unavailable'];
export const NANO_DETAILS = ['ready', 'warming-up', 'downloading', 'not-downloaded', 'unavailable', 'unsupported', 'disabled'];
export const CLOUD_STATES = ['available', 'offline'];

/** True if `message` is { type } and nothing else (tradeoff:status takes no fields). */
export function isBareRequest(message, type) {
  return isObject(message) && message.type === type && Object.keys(message).every((k) => k === 'type');
}

/** Validates a tradeoff:set-tone message. Returns { tone } or null. */
export function parseToneRequest(message) {
  if (!isObject(message) || !TONES.includes(message.tone)) return null;
  return { tone: message.tone };
}

/** Validates a tradeoff:pause-site message. Returns { paused } or null. */
export function parsePauseRequest(message) {
  if (!isObject(message) || typeof message.paused !== 'boolean') return null;
  return { paused: message.paused };
}

const isCount = (v) => Number.isInteger(v) && v >= 0 && v <= 1e7;
const isSum = (v) => isObject(v) && isCount(v.count) && isNumber(v.amount, 0, 1e13);

/** Validates the offscreen part of the tradeoff:status reply: { engine, account }. Returns a clean copy or null. */
export function parseEngineAccountStatus(raw) {
  if (!isObject(raw) || !isObject(raw.engine) || !isObject(raw.account)) return null;
  const { engine, account } = raw;
  if (
    !NANO_STATES.includes(engine.nano) ||
    !NANO_DETAILS.includes(engine.nanoDetail) ||
    !CLOUD_STATES.includes(engine.cloud) ||
    typeof account.signedIn !== 'boolean' ||
    !TONES.includes(account.defaultTone)
  ) {
    return null;
  }
  const cleanEngine = { nano: engine.nano, nanoDetail: engine.nanoDetail, cloud: engine.cloud };
  if (!account.signedIn) return { engine: cleanEngine, account: { signedIn: false, defaultTone: account.defaultTone } };
  if (
    !isText(account.displayName, 200) ||
    !isCount(account.goalsCount) ||
    !(account.tone === null || TONES.includes(account.tone)) ||
    !(account.saves === null || (isObject(account.saves) && isSum(account.saves.today) && isSum(account.saves.total)))
  ) {
    return null;
  }
  return {
    engine: cleanEngine,
    account: {
      signedIn: true,
      displayName: account.displayName,
      goalsCount: account.goalsCount,
      defaultTone: account.defaultTone,
      tone: account.tone,
      saves: account.saves && {
        today: { count: account.saves.today.count, amount: account.saves.today.amount },
        total: { count: account.saves.total.count, amount: account.saves.total.amount },
      },
    },
  };
}

/**
 * Validates the whole tradeoff:status reply. Returns a clean copy or null.
 *   {
 *     site: { host: string | null, supported: boolean, paused: boolean },
 *     engine: { nano, nanoDetail, cloud } | null,          null: the offscreen document didn't answer
 *     account: { signedIn: false, defaultTone }
 *            | { signedIn: true, displayName, goalsCount, defaultTone, tone: string | null,
 *                saves: { today: { count, amount }, total: { count, amount } } | null } | null,
 *   }
 */
export function parseStatus(reply) {
  if (!isObject(reply) || !isObject(reply.site)) return null;
  const { site } = reply;
  if (
    !(site.host === null || (isText(site.host, 253) && site.host.length > 0)) ||
    typeof site.supported !== 'boolean' ||
    typeof site.paused !== 'boolean'
  ) {
    return null;
  }
  const cleanSite = { host: site.host, supported: site.supported, paused: site.paused };
  if (reply.engine === null && reply.account === null) return { site: cleanSite, engine: null, account: null };
  const rest = parseEngineAccountStatus(reply);
  return rest ? { site: cleanSite, ...rest } : null;
}

/** Errors can't cross chrome.runtime messaging as Error objects: send a plain shape. */
export function serializeError(err, fallbackName = 'Error') {
  return {
    name: String(err?.name ?? fallbackName).slice(0, 100),
    message: String(err?.message ?? err ?? 'Unknown error').slice(0, 1000),
  };
}
