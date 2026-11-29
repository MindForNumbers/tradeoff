/*
 * What TradeOff saves to the user's account and what never leaves the device, in one place,
 * for the overlay and the dashboard. Keep it in line with firestore.rules (validIntercept) and
 * what the cloud routes send (the engine's sentToCloud, cloudView, cloudVariables).
 */
export const PRIVACY_COPY = Object.freeze({
  // users/{uid}/intercepts: decision, amount, store, itemName, goal, route, intent, impulseLevel …
  saved:
    'Your choice is saved to your TradeOff account with the item, store, amount and goal (plus the optional tag and the impulse level: low, medium or high).',
  neverLeaves:
    'Your impulse score and the browsing signals behind it (how you arrived, tab switches, timing) never leave this device.',
});
