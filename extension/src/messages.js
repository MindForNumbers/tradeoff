/*
 * Message protocols used by the extension.
 *
 * 1) window.postMessage: overlay page (iframe) -> content script (store page)
 *      { type: 'tradeoff:decision', decision: 'save' | 'buy', goalName? }   goalName: for the "Held back" toast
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
 *      { type: 'tradeoff:disable-site', host }         popup: turn TradeOff off on a site the user enabled
 *                                                      (only hosts that are enabled are accepted)
 *      { type: 'tradeoff:pick-total', candidates }     content script, enabled unknown stores: short "Total"
 *                                                      snippets; Gemini Nano picks the order total ON THIS
 *                                                      DEVICE (never the cloud); answered { answer, reason }
 *      { type: 'tradeoff:goal-preview' }                content script (hover goal bar): no fields, so no page
 *                                                      data or price leaves the page; answered with the
 *                                                      selected goal only (see parseGoalPreview)
 *      { type: 'tradeoff:devils-advocate' }             overlay: one line from recent decisions (I4b), built in
 *                                                      code, rephrased by Gemini Nano ON THIS DEVICE only; the
 *                                                      store comes from the tab, never from the message
 *      { type: 'tradeoff:describe-urgency', candidates } content script: urgency snippets [{ kind, text }];
 *                                                      Gemini Nano describes them ON THIS DEVICE (never the
 *                                                      cloud); answered { items, reason }
 *    Enabling a site happens in the popup with chrome.permissions.request (needs the click);
 *    the background registers the content script when the permission is added.
 *
 * 5) Background -> content scripts (chrome.tabs.sendMessage)
 *      { type: 'tradeoff:site-disabled' }              the user turned TradeOff off on this site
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

import { MAX_URGENCY_CANDIDATES, MAX_URGENCY_PHRASE, MAX_URGENCY_TEXT, URGENCY_KINDS } from '../../src/lib/urgencyReview.js';
import { INTENTS } from '../../src/lib/wrappedStats.js';
import { DECISION_LOG_SIZE, SKIP_REASONS, parseEntry } from './decisionOutcome.js';
import { MAX_RULES, parseRules } from '../../src/lib/coachRules.js';
import { parseCheckin } from '../../src/lib/checkin.js';
import { THEMES, THEME_PARAM, THEME_STORAGE_KEY } from '../../src/lib/theme.js';

/* ---------- overlay <-> content script (postMessage) ---------- */

export const MSG_DECISION = 'tradeoff:decision';
export const MSG_CLOSE = 'tradeoff:close';
export const MSG_READY = 'tradeoff:ready';
export const DECISIONS = ['save', 'buy'];

/** The optional goal name on a 'save' postMessage, for the page's "Held back $X for …" toast. */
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
  urgency: 'urgency', // urgency messages found on the page: comma-separated URGENCY_KINDS (on-device)
  theme: THEME_PARAM, // 'system' | 'light' | 'dark': the user's setting, so the overlay paints in it at once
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
// background -> offscreen: only the engine part and whether someone is signed in (no Firestore
// reads), used while the popup's account part is cached (5 minutes, chrome.storage.session).
export const MSG_ENGINE_STATUS = 'tradeoff:engine-status';
export const MSG_SET_TONE = 'tradeoff:set-tone';
export const MSG_PAUSE_SITE = 'tradeoff:pause-site';
export const MSG_DISABLE_SITE = 'tradeoff:disable-site';
export const MSG_SITE_DISABLED = 'tradeoff:site-disabled';
export const MSG_PICK_TOTAL = 'tradeoff:pick-total';
export const MSG_ORDER_CONFIRMED = 'tradeoff:order-confirmed'; // content script -> background
export const MSG_CONFIRM_DECISION = 'tradeoff:confirm-decision'; // background -> offscreen
export const MSG_GOAL_PREVIEW = 'tradeoff:goal-preview'; // content script -> background -> offscreen
export const MSG_DESCRIBE_URGENCY = 'tradeoff:describe-urgency'; // content script -> background -> offscreen
export const MSG_RULES = 'tradeoff:rules'; // background -> offscreen: the Coach rules for Boss Mechanics
export const MSG_CHECKIN_SETTINGS = 'tradeoff:checkin-settings'; // offscreen -> background: the weekly check-in changed (I5)
export const MSG_CHECKIN_GET = 'tradeoff:checkin-get'; // background -> offscreen: the weekly check-in (at startup)
export const MSG_DEVILS_ADVOCATE = 'tradeoff:devils-advocate'; // overlay -> background -> offscreen
export const MSG_SET_THEME = 'tradeoff:set-theme'; // popup -> background -> offscreen: save users/{uid}.theme
export const MSG_THEME_SETTINGS = 'tradeoff:theme-settings'; // offscreen -> background: users/{uid}.theme changed
// background -> offscreen: a decision the background couldn't pass on, so the offscreen console,
// where every lost decision is logged, says why. Only the rejection's field and reason, no values.
export const MSG_DECISION_LOST = 'tradeoff:decision-lost';
// background -> content script: what became of a decision made in this tab ({ entry }); and
// content script -> background (no fields): any status this tab missed while it was navigating.
export const MSG_DECISION_STATUS = 'tradeoff:decision-status';
// content script -> background: a Place order click went through without the overlay ({ reason }).
export const MSG_CHECKOUT_SKIPPED = 'tradeoff:checkout-skipped';
// offscreen -> background: a queued decision write ended ({ id, saved, code }).
export const MSG_DECISION_SETTLED = 'tradeoff:decision-settled';
export const OFFSCREEN_TARGET = 'offscreen';
export const OFFSCREEN_PATH = 'offscreen.html';
export const OVERLAY_PATH = 'overlay.html';
export const POPUP_PATH = 'popup.html';

/** chrome.storage.local: { [host]: true } for sites where the user paused TradeOff (popup toggle). */
export const PAUSED_SITES_KEY = 'pausedSites';
/** chrome.storage.local: the goal picked in the overlay (also used by the hover goal bar). */
export const SELECTED_GOAL_KEY = 'selectedGoalId';

/** Where "Open dashboard" goes: VITE_DASHBOARD_URL, else the hosted dashboard. */
export const DASHBOARD_URL =
  import.meta.env.VITE_DASHBOARD_URL || `https://${import.meta.env.VITE_FIREBASE_PROJECT_ID}.web.app/`;

/* ---------- sign-in ---------- */

// Fixed by the "key" in manifest.json, so the hosted sign-in page knows where to send the token.
export const EXTENSION_ID = 'kcegoipihmgmfdcpflnlbafjcbgbkgnm';
// The project's default Firebase Hosting site. Must match externally_connectable in manifest.json
// (the extension build checks this).
export const SIGN_IN_ORIGIN = `https://${import.meta.env.VITE_FIREBASE_PROJECT_ID}.web.app`;
export const SIGN_IN_PATH = '/extension-sign-in.html';
export const SIGN_IN_URL = `${SIGN_IN_ORIGIN}${SIGN_IN_PATH}`;

/*
 * The dashboard asks "is TradeOff installed and signed in?" (tradeoff:ping, no fields), from the
 * hosted dashboard or the dev server (both in externally_connectable). The answer is only
 * { installed: true, version, signedIn }.
 */
export const MSG_PING = 'tradeoff:ping';
export const DASHBOARD_ORIGINS = [...new Set([SIGN_IN_ORIGIN, 'http://localhost:5173', new URL(DASHBOARD_URL).origin])];
/** The welcome page the extension opens once, right after it's installed. */
export const WELCOME_URL = new URL('welcome', DASHBOARD_URL.endsWith('/') ? DASHBOARD_URL : `${DASHBOARD_URL}/`).href;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max) => typeof v === 'string' && v.length <= max;
const isNumber = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/* ---------- diagnosable validation ---------- */

/**
 * What a value is, for rejection logs: its type and size, never its content.
 * e.g. 'missing', 'null', 'text of 312 characters', 'a number', 'NaN', 'a list of 9', 'an object'.
 */
export function describeValue(v) {
  if (v === undefined) return 'missing';
  if (v === null) return 'null';
  if (typeof v === 'string') return `text of ${v.length} characters`;
  if (typeof v === 'number') return Number.isFinite(v) ? 'a number' : 'NaN or infinite';
  if (Array.isArray(v)) return `a list of ${v.length}`;
  return typeof v === 'object' ? 'an object' : `a ${typeof v}`;
}

/**
 * The result of a check*() validator:
 *   { ok: true, value }                 a clean copy
 *   { ok: false, field, reason }        the first check that failed: a field path such as
 *                                       'privateContext.itemCategory' and why, without the value
 */
const pass = (value) => ({ ok: true, value });
const fail = (field, reason) => ({ ok: false, field, reason });
const unwrap = (result) => (result.ok ? result.value : null);

/** Formats a failed check for logs and error replies: "field: reason". */
export const formatRejection = (result) => `${result.field}: ${result.reason}`;

// Each returns null when v passes, else why it failed (no values).
const needObject = (v) => (isObject(v) ? null : `expected an object, got ${describeValue(v)}`);
const needText = (v, max, min = 0) =>
  typeof v === 'string' && v.length <= max && v.length >= min
    ? null
    : `expected text of ${min ? `${min} to ` : 'at most '}${max} characters, got ${describeValue(v)}`;
const needNumber = (v, min, max) =>
  isNumber(v, min, max) ? null : `expected a number from ${min} to ${max}, got ${describeValue(v)}${typeof v === 'number' && Number.isFinite(v) ? ' out of range' : ''}`;
const needOneOf = (v, values) =>
  values.includes(v) ? null : `expected one of ${values.join(', ')}, got ${typeof v === 'string' ? 'another value' : describeValue(v)}`;
const needBoolean = (v) => (typeof v === 'boolean' ? null : `expected true or false, got ${describeValue(v)}`);
const orNull = (reason, v) => (v === null ? null : reason);

/** Runs [field, reason | null] pairs in order; returns the first failure, or null. */
function firstFailure(checks) {
  for (const [field, reason] of checks) if (reason) return fail(field, reason);
  return null;
}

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
  return unwrap(checkRunPayload(payload));
}

/** parseRunPayload() with the reason: { ok: true, value } | { ok: false, field, reason }. */
export function checkRunPayload(payload) {
  if (!isObject(payload)) return fail('payload', needObject(payload));
  const { goal, cartTotal, monthlySavings, privateContext: ctx } = payload;
  const shape = firstFailure([
    ['goal', needObject(goal)],
    ['privateContext', needObject(ctx)],
  ]);
  if (shape) return shape;
  // Added in step 3.6, so optional: the level and reasons behind the impulse score.
  const impulseLevel = ctx.impulseLevel ?? null;
  const impulseReasons = ctx.impulseReasons ?? [];
  const failed = firstFailure([
    ['goal.goalName', needText(goal.goalName, 200)],
    ['goal.goalTarget', needNumber(goal.goalTarget, 0, 1e9)],
    ['goal.goalCurrent', needNumber(goal.goalCurrent, 0, 1e9)],
    ['cartTotal', needNumber(cartTotal, 0.01, 1e9)],
    ['monthlySavings', needNumber(monthlySavings, 0.01, 1e9)],
    ['privateContext.impulseScore', orNull(needNumber(ctx.impulseScore, 0, 100), ctx.impulseScore)],
    ['privateContext.itemCategory', needText(ctx.itemCategory, 200)],
    ['privateContext.store', needText(ctx.store, 200)],
    ['privateContext.arrivedVia', needText(ctx.arrivedVia, 100)],
    ['privateContext.impulseLevel', orNull(needOneOf(impulseLevel, IMPULSE_LEVEL_VALUES), impulseLevel)],
    [
      'privateContext.impulseReasons',
      isReasonLabels(impulseReasons)
        ? null
        : `expected up to ${MAX_REASONS} labels of 1 to ${REASON_MAX_LENGTH} characters, got ${describeValue(impulseReasons)}` +
          (Array.isArray(impulseReasons) ? ` (lengths ${impulseReasons.map((r) => (typeof r === 'string' ? r.length : describeValue(r))).join(', ')})` : ''),
    ],
    [
      'privateContext.impulseScore',
      ctx.impulseScore === null && (impulseLevel !== null || impulseReasons.length > 0)
        ? 'no score, but a level or reasons were sent'
        : null,
    ],
  ]);
  if (failed) return failed;
  return pass({
    goal: { goalName: goal.goalName, goalTarget: goal.goalTarget, goalCurrent: goal.goalCurrent },
    cartTotal,
    monthlySavings,
    privateContext: {
      impulseScore: ctx.impulseScore,
      impulseLevel,
      impulseReasons: [...impulseReasons],
      itemCategory: ctx.itemCategory,
      store: ctx.store,
      arrivedVia: ctx.arrivedVia,
    },
  });
}

export function checkCredential(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const failed = firstFailure([
    ['idToken', needText(message.idToken, 8192, 20)],
    // A Google ID token is a JWT: three base64url parts.
    ['idToken', /^[\w-]+\.[\w-]+\.[\w-]+$/.test(message.idToken) ? null : 'not a JWT (three base64url parts)'],
  ]);
  return failed ?? pass({ idToken: message.idToken });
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

/**
 * Decisions the extension records now: 'saved' ("Wait 24 hours") and 'continued'
 * ("Buy anyway": went on to checkout; confirmed later only if an order confirmation page is
 * seen). Records from before R2 may say 'bought'; the dashboard still reads them as bought.
 */
export const RECORDED_DECISIONS = ['saved', 'continued'];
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
 *     daysDelayed, percentOfRemaining, intent, impulseLevel }
 * goalId, goalName, daysDelayed and percentOfRemaining are null when the user has no goal.
 * intent: the optional "What's behind this one?" tag (INTENTS) or null. impulseLevel: the
 * score's LABEL only ('low' | 'medium' | 'high', or null if it wasn't ready); never the score
 * or the signals behind it.
 */
export function parseDecisionRecord(payload) {
  return unwrap(checkDecisionRecord(payload));
}

export function checkDecisionRecord(payload) {
  if (!isObject(payload)) return fail('payload', needObject(payload));
  const p = payload;
  const failed = firstFailure([
    ['decision', needOneOf(p.decision, RECORDED_DECISIONS)],
    ['amount', needNumber(p.amount, 0.01, 1e9)],
    ['goalId', orNull(needText(p.goalId, 200, 1), p.goalId)],
    ['goalName', orNull(needText(p.goalName, 200), p.goalName)],
    ['store', needText(p.store, 200)],
    ['itemName', needText(p.itemName, 200)],
    ['route', needOneOf(p.route, RECORDED_ROUTES)],
    ['validated', needBoolean(p.validated)],
    // only an AI answer can be validated
    ['validated', p.validated && !AI_ROUTES.includes(p.route) ? 'true, but the route is not an AI route' : null],
    [
      'daysDelayed',
      p.daysDelayed === null || (Number.isInteger(p.daysDelayed) && p.daysDelayed >= 0 && p.daysDelayed <= 1e6)
        ? null
        : `expected a whole number from 0 to 1000000, got ${describeValue(p.daysDelayed)}`,
    ],
    ['percentOfRemaining', orNull(needNumber(p.percentOfRemaining, 0, 1e6), p.percentOfRemaining)],
    ['goalId', (p.goalId === null) !== (p.goalName === null) ? 'goalId and goalName must both be set or both be null' : null],
    ['intent', orNull(needOneOf(p.intent, INTENTS), p.intent)],
    ['impulseLevel', orNull(needOneOf(p.impulseLevel, IMPULSE_LEVEL_VALUES), p.impulseLevel)],
  ]);
  if (failed) return failed;
  return pass({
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
    intent: p.intent,
    impulseLevel: p.impulseLevel,
  });
}

/* ---------- impulse signals and Boss Mechanics ---------- */

export const SIGNALS = ['page', 'checkout', 'hidden', 'saved'];

/**
 * Validates a tradeoff:signal message from the content script. Returns a clean copy or null.
 *   { signal: 'page', arrival: { ad, social } }   a store page loaded (store and page type
 *                                                  come from the sender's URL, not the message)
 *   { signal: 'checkout', total, item }            the checkout shows this cart
 *   { signal: 'hidden' }                           the store tab was hidden (tab switch)
 *   { signal: 'saved' }                            "Wait 24 hours" on the current checkout
 */
export function parseSignal(message) {
  return unwrap(checkSignal(message));
}

export function checkSignal(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const bad = needOneOf(message.signal, SIGNALS);
  if (bad) return fail('signal', bad);
  const { signal } = message;
  if (signal === 'page') {
    const a = message.arrival;
    return (
      firstFailure([
        ['arrival', needObject(a)],
        ['arrival.ad', isObject(a) ? needBoolean(a.ad) : null],
        ['arrival.social', isObject(a) ? needBoolean(a.social) : null],
      ]) ?? pass({ signal, arrival: { ad: a.ad, social: a.social } })
    );
  }
  if (signal === 'checkout') {
    return (
      firstFailure([
        ['total', needNumber(message.total, 0.01, 1e9)],
        ['item', needText(message.item, 300)],
      ]) ?? pass({ signal, total: message.total, item: message.item })
    );
  }
  return pass({ signal });
}

/**
 * Validates the tradeoff:impulse reply. Returns a clean copy or null.
 *   { score, level, reasons: [{ label, points }], cooldownSeconds, cooldownEndsAt, debug? }
 * cooldownEndsAt is an epoch time in ms (0 when there is no cooldown). debug (the full
 * signal breakdown) is only present for unpacked (development) installs.
 */
export function parseImpulseAssessment(reply) {
  if (!isObject(reply)) return null;
  const { score, level, reasons, cooldownSeconds, cooldownEndsAt, debug, rules = [] } = reply;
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
    !isNumber(cooldownEndsAt, 0, 1e14) ||
    !Array.isArray(rules) ||
    rules.length > MAX_RULES ||
    !rules.every((r) => isObject(r) && isText(r.name, 140) && r.name.length > 0 && Number.isInteger(r.seconds) && r.seconds > 0 && r.seconds <= 300)
  ) {
    return null;
  }
  return {
    score,
    level,
    reasons: reasons.map((r) => ({ label: r.label, points: r.points })),
    cooldownSeconds,
    cooldownEndsAt,
    // Coach rules that added to the cooldown (I4b): "Your late-night pause", +30 s.
    rules: rules.map((r) => ({ name: r.name, seconds: r.seconds })),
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
  'slow',
  'failed',
];

/* ---------- popup ---------- */

export const TONES = ['gentle', 'direct', 'tough'];
export const NANO_STATES = ['ready', 'warming-up', 'unavailable'];
export const NANO_DETAILS = ['ready', 'warming-up', 'downloading', 'not-downloaded', 'unavailable', 'unsupported', 'disabled'];
export const CLOUD_STATES = ['available', 'offline'];

/** Checks that `message` is { type } and nothing else (e.g. tradeoff:status takes no fields). */
export function checkBareRequest(message, type) {
  if (!isObject(message)) return fail('message', needObject(message));
  if (message.type !== type) return fail('type', `expected ${type}`);
  const extra = Object.keys(message).filter((k) => k !== 'type');
  return extra.length ? fail(extra[0], 'unexpected field (this message takes none)') : pass({ type });
}

/** Validates a tradeoff:checkout-skipped message: { reason } (a SKIP_REASONS code). */
export function checkCheckoutSkipped(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).filter((k) => k !== 'type' && k !== 'reason');
  return (
    firstFailure([
      ['reason', needOneOf(message.reason, Object.keys(SKIP_REASONS))],
      [extra[0], extra.length ? 'unexpected field' : null],
    ]) ?? pass({ reason: message.reason })
  );
}

/** Validates a tradeoff:decision-settled message (offscreen -> background): { id, saved, code }. */
export function checkDecisionSettled(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).filter((k) => !['type', 'id', 'saved', 'code'].includes(k));
  return (
    firstFailure([
      ['id', needText(message.id, 64, 1)],
      ['saved', needBoolean(message.saved)],
      ['code', orNull(needText(message.code, 80), message.code)],
      [extra[0], extra.length ? 'unexpected field' : null],
    ]) ?? pass({ id: message.id, saved: message.saved, code: message.code })
  );
}

/** Validates a tradeoff:decision-lost note (background -> offscreen): { type, reason }. */
export function checkDecisionLost(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).filter((k) => k !== 'type' && k !== 'reason' && k !== 'target');
  return (
    firstFailure([
      ['type', message.type === MSG_DECISION_LOST ? null : `expected ${MSG_DECISION_LOST}`],
      ['reason', needText(message.reason, 300, 1)],
      [extra[0], extra.length ? 'unexpected field' : null],
    ]) ?? pass({ reason: message.reason })
  );
}

/** Validates a tradeoff:set-tone message. Returns { tone } or null. */
export function parseToneRequest(message) {
  return unwrap(checkToneRequest(message));
}

export function checkToneRequest(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const bad = needOneOf(message.tone, TONES);
  return bad ? fail('tone', bad) : pass({ tone: message.tone });
}

/** Validates a tradeoff:pause-site message: { paused }. */
export function checkPauseRequest(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const bad = needBoolean(message.paused);
  return bad ? fail('paused', bad) : pass({ paused: message.paused });
}

const isCount = (v) => Number.isInteger(v) && v >= 0 && v <= 1e7;
const isSum = (v) => isObject(v) && isCount(v.count) && isNumber(v.amount, 0, 1e13);
const isStreak = (v) => isObject(v) && isCount(v.current) && isCount(v.best) && v.current <= v.best && typeof v.started === 'boolean';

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
    !(account.saves === null || (isObject(account.saves) && isSum(account.saves.today) && isSum(account.saves.total))) ||
    !(account.streak === undefined || account.streak === null || isStreak(account.streak))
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
      streak: account.streak ? { current: account.streak.current, best: account.streak.best, started: account.streak.started } : null,
      saves: account.saves && {
        today: { count: account.saves.today.count, amount: account.saves.today.amount },
        total: { count: account.saves.total.count, amount: account.saves.total.amount },
      },
    },
  };
}

const HOST_RE = /^(?=.{1,253}$)[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/i;
const isHost = (v) => typeof v === 'string' && HOST_RE.test(v);
const isSiteOrigin = (v) => typeof v === 'string' && v.length <= 300 && /^https?:\/\/[^/?#\s]+$/.test(v);

/**
 * Validates the whole tradeoff:status reply. Returns a clean copy or null.
 *   {
 *     site: { host, origin, supported, builtIn, enabled, canEnable, paused }
 *           host and origin are null on pages that aren't websites (chrome://, the new tab page)
 *           builtIn: the demo store or Amazon; enabled: a site the user enabled in the popup;
 *           supported: either; canEnable: an https site that is neither yet
 *     sites: [{ host, paused }]                            sites the user enabled
 *     engine: { nano, nanoDetail, cloud } | null,          null: the offscreen document didn't answer
 *     account: { signedIn: false, defaultTone }
 *            | { signedIn: true, displayName, goalsCount, defaultTone, tone: string | null,
 *                saves: { today: { count, amount }, total: { count, amount } } | null } | null,
 *   }
 */
export function parseStatus(reply) {
  if (!isObject(reply) || !isObject(reply.site) || !Array.isArray(reply.sites) || reply.sites.length > 500) return null;
  const { site } = reply;
  const flags = ['supported', 'builtIn', 'enabled', 'canEnable', 'paused'];
  if (
    !(site.host === null || isHost(site.host)) ||
    !(site.origin === null || isSiteOrigin(site.origin)) ||
    flags.some((f) => typeof site[f] !== 'boolean')
  ) {
    return null;
  }
  const sites = [];
  for (const s of reply.sites) {
    if (!isObject(s) || !isHost(s.host) || typeof s.paused !== 'boolean') return null;
    sites.push({ host: s.host, paused: s.paused });
  }
  const cleanSite = Object.fromEntries([['host', site.host], ['origin', site.origin], ...flags.map((f) => [f, site[f]])]);
  // The "Last 5 decisions" log (decisionOutcome.js): times, choices and outcomes only.
  const rawDecisions = reply.decisions ?? [];
  if (!Array.isArray(rawDecisions) || rawDecisions.length > DECISION_LOG_SIZE) return null;
  const decisions = rawDecisions.map(parseEntry);
  if (decisions.includes(null)) return null;
  if (reply.engine === null && reply.account === null) return { site: cleanSite, sites, decisions, engine: null, account: null };
  const rest = parseEngineAccountStatus(reply);
  return rest ? { site: cleanSite, sites, decisions, ...rest } : null;
}

/* ---------- enabled sites ---------- */

/** Validates a tradeoff:disable-site message from the popup: { host }. */
export function checkDisableSite(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  return isHost(message.host) ? pass({ host: message.host.toLowerCase() }) : fail('host', `expected a host name, got ${describeValue(message.host)}`);
}

/* ---------- unknown store totals (Gemini Nano, on this device only) ---------- */

export const MAX_TOTAL_CANDIDATES = 8;
export const MAX_TOTAL_CANDIDATE_LENGTH = 160;

/** Validates a tradeoff:pick-total message: { candidates: [short snippets] }. */
export function checkPickTotal(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const { candidates } = message;
  if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > MAX_TOTAL_CANDIDATES) {
    return fail('candidates', `expected 1 to ${MAX_TOTAL_CANDIDATES} snippets, got ${describeValue(candidates)}`);
  }
  const bad = candidates.findIndex((c) => needText(c, MAX_TOTAL_CANDIDATE_LENGTH, 1));
  if (bad >= 0) return fail(`candidates[${bad}]`, needText(candidates[bad], MAX_TOTAL_CANDIDATE_LENGTH, 1));
  return pass({ candidates: [...candidates] });
}

/** Validates the pick-total answer: { answer: short text | null, reason }. */
export function parsePickTotalReply(reply) {
  if (!isObject(reply)) return null;
  if (!(reply.answer === null || isText(reply.answer, 60))) return null;
  if (!isText(reply.reason, 40)) return null;
  return { answer: reply.answer, reason: reply.reason };
}

/** Errors can't cross chrome.runtime messaging as Error objects: send a plain shape. */
export function serializeError(err, fallbackName = 'Error') {
  return {
    name: String(err?.name ?? fallbackName).slice(0, 100),
    message: String(err?.message ?? err ?? 'Unknown error').slice(0, 1000),
  };
}

/* ---------- order confirmations ---------- */

/**
 * Validates a tradeoff:order-confirmed message from the content script: an order confirmation
 * page was seen. Only the order total travels (or null if the page shows none); the store
 * comes from the sender's tab URL, and nothing else about the order (number, address, email,
 * payment) is ever read or sent.
 */
export function checkOrderConfirmed(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).find((k) => k !== 'type' && k !== 'total');
  if (extra) return fail(extra, 'not a field this message has');
  if (message.total !== null) {
    const bad = needNumber(message.total, 0.01, 1e9);
    if (bad) return fail('total', bad);
  }
  return pass({ total: message.total });
}

/** Validates the background's tradeoff:confirm-decision request to the offscreen document. */
export function checkConfirmDecision(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const failed = firstFailure([
    ['store', needText(message.store, 200, 1)],
    ['total', message.total === null ? null : needNumber(message.total, 0.01, 1e9)],
  ]);
  return failed ?? pass({ store: message.store, total: message.total });
}


/* ---------- hover goal bar (I2) ---------- */

/** The background's tradeoff:goal-preview request to the offscreen document: { selectedGoalId }. */
export function checkGoalPreviewForward(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const failed = firstFailure([['selectedGoalId', orNull(needText(message.selectedGoalId, 200, 1), message.selectedGoalId)]]);
  return failed ?? pass({ selectedGoalId: message.selectedGoalId });
}

/**
 * Validates the goal-preview reply. Returns a clean copy or null:
 *   { signedIn: false }
 *   { signedIn: true, goal: { goalName, goalTarget, goalCurrent } | null, monthlySavings }
 */
export function parseGoalPreview(reply) {
  if (!isObject(reply) || typeof reply.signedIn !== 'boolean') return null;
  if (!reply.signedIn) return { signedIn: false };
  if (!isNumber(reply.monthlySavings, 0.01, 1e9)) return null;
  const g = reply.goal;
  if (g === null) return { signedIn: true, goal: null, monthlySavings: reply.monthlySavings };
  if (!isObject(g) || !isText(g.goalName, 200) || !isNumber(g.goalTarget, 0, 1e9) || !isNumber(g.goalCurrent, 0, 1e9)) return null;
  return {
    signedIn: true,
    goal: { goalName: g.goalName, goalTarget: g.goalTarget, goalCurrent: g.goalCurrent },
    monthlySavings: reply.monthlySavings,
  };
}

/* ---------- urgency messaging (I2, Gemini Nano on this device only) ---------- */

/** Validates a tradeoff:describe-urgency message: { candidates: [{ kind, text }] }, nothing else. */
export function checkDescribeUrgency(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).find((k) => k !== 'type' && k !== 'candidates' && k !== 'target');
  if (extra) return fail(extra, 'not a field this message has');
  const { candidates } = message;
  if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > MAX_URGENCY_CANDIDATES) {
    return fail('candidates', `expected 1 to ${MAX_URGENCY_CANDIDATES} snippets, got ${describeValue(candidates)}`);
  }
  const clean = [];
  for (const [i, c] of candidates.entries()) {
    if (!isObject(c)) return fail(`candidates[${i}]`, needObject(c));
    const keys = Object.keys(c).find((k) => k !== 'kind' && k !== 'text');
    if (keys) return fail(`candidates[${i}].${keys}`, 'not a field a snippet has');
    const failed = firstFailure([
      [`candidates[${i}].kind`, needOneOf(c.kind, URGENCY_KINDS)],
      [`candidates[${i}].text`, needText(c.text, MAX_URGENCY_TEXT, 1)],
    ]);
    if (failed) return failed;
    clean.push({ kind: c.kind, text: c.text });
  }
  return pass({ candidates: clean });
}

/** Validates the describe-urgency answer: { items: [{ index, urgency, phrase }] | null, reason }. */
export function parseUrgencyReply(reply) {
  if (!isObject(reply) || !isText(reply.reason, 40)) return null;
  if (reply.items === null) return { items: null, reason: reply.reason };
  if (!Array.isArray(reply.items) || reply.items.length > MAX_URGENCY_CANDIDATES) return null;
  const items = [];
  for (const it of reply.items) {
    if (!isObject(it) || !Number.isInteger(it.index) || it.index < 1 || it.index > MAX_URGENCY_CANDIDATES) return null;
    if (typeof it.urgency !== 'boolean' || !isText(it.phrase, MAX_URGENCY_PHRASE)) return null;
    items.push({ index: it.index, urgency: it.urgency, phrase: it.phrase });
  }
  return { items, reason: reply.reason };
}

/* ---------- Coach rules and the devil's advocate line (I4b) ---------- */

/** The offscreen document's tradeoff:rules answer: { rules (parseRules), todayConfirmedTotal }. */
export function parseRulesReply(reply) {
  if (!isObject(reply)) return null;
  const total = reply.todayConfirmedTotal;
  if (!(total === null || isNumber(total, 0, 1e9))) return null;
  return { rules: parseRules(reply.rules), todayConfirmedTotal: total };
}

/** The background's tradeoff:devils-advocate request to the offscreen document: { store }. */
export function checkDevilsAdvocateForward(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const failed = firstFailure([['store', needText(message.store, 200)]]);
  return failed ?? pass({ store: message.store });
}

/** The devil's advocate answer: { text: one short line | null, source: 'on-device' | 'code' | null }. */
export function parseDevilsAdvocateReply(reply) {
  if (!isObject(reply)) return null;
  if (reply.text === null) return { text: null, source: null };
  if (!isText(reply.text, 200) || reply.text.trim().length === 0 || !['on-device', 'code'].includes(reply.source)) return null;
  return { text: reply.text, source: reply.source };
}

/* ---------- the weekly check-in reminder (I5) ---------- */

/** Validates the offscreen document's tradeoff:checkin-settings: { checkin: { day, time, enabled } | null }. */
export function checkCheckinSettings(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).find((k) => k !== 'type' && k !== 'checkin');
  if (extra) return fail(extra, 'not a field this message has');
  if (message.checkin === null) return pass({ checkin: null });
  const checkin = parseCheckin(message.checkin);
  return checkin ? pass({ checkin }) : fail('checkin', 'expected { day, time (HH:MM), enabled } or null');
}

/* ---------- light / dark ---------- */

export { THEMES, THEME_STORAGE_KEY };

/** Validates tradeoff:set-theme (popup -> background -> offscreen): { type, theme } and nothing else. */
export function checkThemeRequest(message) {
  if (!isObject(message)) return fail('message', needObject(message));
  const extra = Object.keys(message).find((k) => k !== 'type' && k !== 'theme');
  if (extra) return fail(extra, 'not a field this message has');
  const bad = needOneOf(message.theme, THEMES);
  return bad ? fail('theme', bad) : pass({ theme: message.theme });
}

/** Validates tradeoff:theme-settings (offscreen -> background): the same shape, { type, theme }. */
export const checkThemeSettings = checkThemeRequest;
