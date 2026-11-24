import { sanitizeLabel } from '../../src/lib/opportunityMath.js';
import { ARRIVAL, ARRIVAL_VALUES } from '../src/arrival.js';
import { PARAM } from '../src/messages.js';

/*
 * The overlay's inputs, read once from its iframe URL (set by the content script).
 * Pure, so the tests can feed it what a store page really produces.
 */

function readTotal(raw) {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
}

/** Only post to a real http(s) origin; anything else falls back to '*' (messages carry no data). */
function readParentOrigin(raw) {
  try {
    const url = new URL(raw);
    if ((url.protocol === 'http:' || url.protocol === 'https:') && url.origin === raw) return raw;
  } catch {
    // fall through
  }
  return '*';
}

const label = (raw, max) => (raw && raw.trim() ? sanitizeLabel(raw, max) : '');

/** { total, store, item, arrivedVia, parentOrigin } from location.search. */
export function readOverlayInputs(search) {
  const params = new URLSearchParams(search);
  const arrivedVia = params.get(PARAM.arrivedVia);
  return {
    total: readTotal(params.get(PARAM.total)),
    store: label(params.get(PARAM.store), 60),
    item: label(params.get(PARAM.item), 120),
    arrivedVia: ARRIVAL_VALUES.includes(arrivedVia) ? arrivedVia : ARRIVAL.direct,
    parentOrigin: readParentOrigin(params.get(PARAM.parentOrigin)),
  };
}
