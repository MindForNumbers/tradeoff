/*
 * The route stored on each decision (users/{uid}/intercepts/{id}.route): which reality
 * check the user had when they chose. Pure, so the dashboard and tests share it.
 *   'on-device' | 'cloud'   the AI answered
 *   'pending'               decided before the AI answered (new in step 3.7)
 *   'fallback'              the engine failed. Records saved before step 3.7 also used
 *                           'fallback' for "decided before the AI answered".
 */
export const DECISION_ROUTES = ['on-device', 'cloud', 'pending', 'fallback'];

/** The route to show for a stored value; anything unknown or missing reads as 'fallback', as before. */
export const readRoute = (value) => (DECISION_ROUTES.includes(value) ? value : 'fallback');
