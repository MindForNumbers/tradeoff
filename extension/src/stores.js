/*
 * Per-store rules: which URLs belong to the store, which page type a URL is,
 * and ordered selector lists (first match wins) for:
 *   totalSelectors       the cart / order total
 *   itemSelectors        item titles (the first is shown, plus "+ N more")
 *   placeOrderSelectors  buttons whose clicks TradeOff intercepts
 * The Amazon selectors are best guesses at the current markup and are untested;
 * for the total, the "Order total" text search in content.js is the fallback.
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
    itemSelectors: ['[data-item-name]'],
    placeOrderSelectors: ['[data-place-order]'],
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
    itemSelectors: [
      '#sc-active-cart .sc-product-title .a-truncate-full',
      '#sc-active-cart .sc-product-title',
      '.lineitem-title-text',
      '.item-title',
    ],
    placeOrderSelectors: [
      // Checkout
      '#submitOrderButtonId',
      '#bottomSubmitOrderButtonId',
      'input[name="placeYourOrder1"]',
      '#placeYourOrder',
      // Cart
      'input[name="proceedToRetailCheckout"]',
      '#sc-buy-box-ptc-button',
    ],
  },
];

export function findStore(url) {
  return STORES.find((store) => store.matches(url)) ?? null;
}
