/*
 * Per-tab store visit: the raw impulse signals behind the score. Pure functions; the
 * background worker keeps one visit per tab in chrome.storage.session (cleared when the
 * tab closes or the browser quits). Nothing here is sent to Firestore or the cloud.
 *
 * A visit starts at the first store page in a tab and continues while the tab stays
 * on the same store. A new visit starts when:
 *   - the store changes,
 *   - the tab has been idle on the store for VISIT_IDLE_MS, or
 *   - a page arrives with ad/social signals (a new campaign landing).
 *
 * visit = {
 *   storeId, startedAt, lastSeenAt,
 *   arrival: { ad, social },   recorded at the first page of the visit
 *   firstProductAt,            first product page in the visit, or null
 *   checkoutAt,                first checkout page in the visit, or null
 *   tabSwitches,               times the store tab was hidden during the visit
 *   checkoutKey,               the checkout currently shown, or null
 * }
 */

export const VISIT_IDLE_MS = 30 * 60 * 1000;
export const MAX_TAB_SWITCHES = 1000;

const NO_ARRIVAL = Object.freeze({ ad: false, social: false });

function newVisit(storeId, arrival, now) {
  return {
    storeId,
    startedAt: now,
    lastSeenAt: now,
    arrival: { ad: Boolean(arrival?.ad), social: Boolean(arrival?.social) },
    firstProductAt: null,
    checkoutAt: null,
    tabSwitches: 0,
    checkoutKey: null,
  };
}

/** True if `visit` is still the current visit to `storeId` at `now`. */
export function isActiveVisit(visit, storeId, now) {
  return Boolean(visit) && visit.storeId === storeId && now - visit.lastSeenAt < VISIT_IDLE_MS && now >= visit.startedAt;
}

/**
 * A store page loaded in the tab. pageType: 'product' | 'checkout' | 'other'.
 * Returns the updated (or a new) visit.
 */
export function recordPage(visit, { storeId, pageType, arrival = NO_ARRIVAL, now }) {
  const landing = Boolean(arrival.ad || arrival.social);
  const v = isActiveVisit(visit, storeId, now) && !landing ? { ...visit } : newVisit(storeId, arrival, now);
  v.lastSeenAt = now;
  if (pageType === 'product' && v.firstProductAt === null) v.firstProductAt = now;
  if (pageType === 'checkout' && v.checkoutAt === null) v.checkoutAt = now;
  return v;
}

/** The checkout page showed a cart (key: see checkoutKey in background.js). */
export function recordCheckout(visit, { storeId, key, now }) {
  const v = isActiveVisit(visit, storeId, now) ? { ...visit } : newVisit(storeId, NO_ARRIVAL, now);
  v.lastSeenAt = now;
  if (v.checkoutAt === null) v.checkoutAt = now;
  v.checkoutKey = key;
  return v;
}

/** The store tab was hidden (tab switch, minimized window). Ignored outside a visit. */
export function recordHidden(visit, { storeId, now }) {
  if (!isActiveVisit(visit, storeId, now)) return visit ?? null;
  return { ...visit, lastSeenAt: now, tabSwitches: Math.min(MAX_TAB_SWITCHES, visit.tabSwitches + 1) };
}

/**
 * Turns a visit into computeImpulseScore() input.
 * savedAt: when this checkout was last saved ("Save for 24 hours"), or null.
 */
export function signalsFor(visit, { now, localHour, savedAt = null }) {
  const v = visit ?? newVisit(null, NO_ARRIVAL, now);
  const secondsToCheckout =
    v.firstProductAt !== null && v.checkoutAt !== null && v.checkoutAt >= v.firstProductAt
      ? (v.checkoutAt - v.firstProductAt) / 1000
      : null;
  return {
    arrival: { ad: v.arrival.ad, social: v.arrival.social },
    localHour,
    secondsToCheckout,
    tabSwitches: v.tabSwitches,
    sinceSavedMs: typeof savedAt === 'number' && savedAt <= now ? now - savedAt : null,
  };
}
