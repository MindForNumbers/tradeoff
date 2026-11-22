/*
 * Per-store rules: which URLs belong to the store, which page type a URL is,
 * and an ordered list of selectors for the cart total (first match wins).
 * The Amazon selectors are best guesses at the current markup; the
 * "Order total" text search in content.js is the fallback when they miss.
 */
export const STORES = [
  {
    id: 'demo',
    name: 'Northwind Supply (demo)',
    matches: (url) => url.hostname === 'localhost' && url.pathname.startsWith('/demo-store/'),
    pageType: (url) => {
      if (/\/checkout(\.html)?$/.test(url.pathname)) return 'checkout';
      if (/\/product(\.html)?$/.test(url.pathname)) return 'product';
      return 'unknown';
    },
    totalSelectors: ['[data-order-total]'],
  },
  {
    id: 'amazon',
    name: 'amazon.com',
    matches: (url) => url.hostname === 'www.amazon.com',
    pageType: (url) => {
      // The cart is the step before checkout; treat it the same way.
      if (/^\/(gp\/cart\/|cart)/.test(url.pathname)) return 'checkout';
      if (/^\/(gp\/buy\/|checkout\/)/.test(url.pathname)) return 'checkout';
      if (/\/(dp|gp\/product)\//.test(url.pathname)) return 'product';
      return 'unknown';
    },
    totalSelectors: [
      // Checkout ("Place your order" page)
      '#subtotals-marketplace-table .grand-total-price',
      '.grand-total-price',
      '[data-testid="order-summary-total"]',
      // Cart (subtotal before checkout)
      '#sc-subtotal-amount-buybox .a-offscreen',
      '#sc-subtotal-amount-buybox',
      '#sc-subtotal-amount-activecart .a-offscreen',
      '#sc-subtotal-amount-activecart',
    ],
  },
];

export function findStore(url) {
  return STORES.find((store) => store.matches(url)) ?? null;
}
