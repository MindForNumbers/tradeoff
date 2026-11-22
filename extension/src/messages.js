/*
 * postMessage protocol between the overlay page (overlay.html, extension origin)
 * and the content script (store page). Overlay -> content script only:
 *   { type: 'tradeoff:decision', decision: 'save' | 'buy' }
 *   { type: 'tradeoff:close' }
 */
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
