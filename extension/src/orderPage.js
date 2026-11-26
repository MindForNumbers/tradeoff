import { readTotal } from './detect.js';
import { readOrderTotal } from './shopifyCheckout.js';

/*
 * Order confirmation pages: the order total, and nothing else. The order number, address,
 * email and payment details are on these pages too; they are never read (only the order
 * summary's "Total" row, or the text right after an "Order total" label).
 */

// "Order total" first, then a plain "Total".
export const CONFIRMATION_LABELS = [/order\s+total|grand\s+total|total\s+(charged|paid)/i, /^\s*total\b/i];

/** { total } or { total: null, reason } for a confirmation page of `store` (built-in or adapter). */
export function readConfirmationTotal(doc, store) {
  const labelsOnly = (d) => {
    const result = readTotal(d, { totalSelectors: store.confirmationTotalSelectors ?? [], totalLabels: CONFIRMATION_LABELS });
    return result.total ? { total: result.total } : { total: null, reason: result.reason };
  };
  return store.kind === 'shopify' ? readOrderTotal(doc, labelsOnly) : labelsOnly(doc);
}
