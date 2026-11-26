/*
 * Per-store rules: which URLs belong to the store, which page type a URL is,
 * and ordered selector lists (first match wins) for:
 *   totalSelectors       the cart / order total
 *   itemSelectors        item titles (the first is shown, plus "+ N more")
 *   placeOrderSelectors  buttons whose clicks TradeOff intercepts
 *   productPriceSelectors, buyButtonSelectors   product pages: the price, and Add to cart /
 *                        Buy now (the hover goal bar; never intercepted)
 * The Amazon selectors are not yet confirmed on a live cart; for the total, the
 * "Order total" text search in detect.js is the fallback.
 */
/** The hosted dashboard and demo store (Firebase Hosting, the project's default site). */
export const HOSTED_DEMO_HOST = 'opportunity-cost-fe9d6.web.app';

/** Hosts of the built-in stores: TradeOff never treats their other pages as an enabled site. */
export const BUILT_IN_HOSTS = ['localhost:5173', HOSTED_DEMO_HOST, 'www.amazon.com'];

export const STORES = [
  {
    id: 'demo',
    name: 'Northwind Supply (demo)',
    // Local dev server, or the hosted copy on Firebase Hosting (manifest.json matches both).
    matches: (url) =>
      (url.hostname === 'localhost' || (url.protocol === 'https:' && url.hostname === HOSTED_DEMO_HOST)) &&
      url.pathname.startsWith('/demo-store/'),
    pageType: (url) => {
      if (/\/confirmation(\.html)?$/.test(url.pathname)) return 'confirmation'; // after "Place your order"
      if (/\/checkout(\.html)?$/.test(url.pathname)) return 'checkout';
      if (/\/product(\.html)?$/.test(url.pathname)) return 'product';
      return 'unknown';
    },
    totalSelectors: ['[data-order-total]'],
    confirmationTotalSelectors: ['[data-order-total]'],
    itemSelectors: ['[data-item-name]'],
    placeOrderSelectors: ['[data-place-order]'],
    // Product page (hover goal bar, I2)
    productPriceSelectors: ['[data-product-price]'],
    buyButtonSelectors: ['[data-add-to-cart]', '[data-buy-now]', '#add-to-cart'],
  },
  {
    id: 'amazon',
    name: 'amazon.com',
    matches: (url) => url.hostname === 'www.amazon.com',
    pageType: (url) => {
      // Order confirmation ("Order placed, thanks!"): /gp/buy/thankyou/…, /checkout/…/thankyou
      if (/^\/(gp\/buy\/|checkout\/)/.test(url.pathname) && /thank-?you/i.test(url.pathname)) return 'confirmation';
      // The cart (and the "Added to cart" page) is the step before checkout; treat it the same way.
      if (/^\/(gp\/cart\/|cart(\/|$)|gp\/aw\/c(\/|$))/.test(url.pathname)) return 'checkout';
      if (/^\/(gp\/buy\/|checkout\/)/.test(url.pathname)) return 'checkout';
      if (/\/(dp|gp\/product|gp\/aw\/d)\//.test(url.pathname)) return 'product';
      return 'unknown';
    },
    // Reviewed in step 3.7 against Amazon's cart and checkout markup as far as it's known;
    // not yet confirmed on a live cart (see "Checking Amazon" in README.md).
    totalSelectors: [
      // Checkout ("Place your order"): the "Order total" row
      '#subtotals-marketplace-table .grand-total-price',
      '#subtotals-marketplace-spp-bottom .grand-total-price',
      '.grand-total-price',
      '[data-testid="order-summary-total"]',
      // Cart: "Subtotal (N items): $X", in the buy box and under the item list
      '#sc-subtotal-amount-buybox .a-offscreen',
      '#sc-subtotal-amount-buybox .sc-price',
      '#sc-subtotal-amount-buybox',
      '#sc-subtotal-amount-activecart .a-offscreen',
      '#sc-subtotal-amount-activecart .sc-price',
      '#sc-subtotal-amount-activecart',
      // "Added to cart" page (/cart/smart-wagon)
      '#sw-subtotal .a-offscreen',
      '#sw-subtotal',
    ],
    itemSelectors: [
      // Cart: active items only (not "Saved for later")
      '#sc-active-cart .sc-product-title .a-truncate-full',
      '#sc-active-cart .sc-product-title',
      '[data-name="Active Items"] .sc-product-title .a-truncate-full',
      // Checkout item list
      '.lineitem-title-text',
      '.item-title',
    ],
    placeOrderSelectors: [
      // Checkout
      '#submitOrderButtonId',
      '#bottomSubmitOrderButtonId',
      'input[name="placeYourOrder1"]',
      '#placeYourOrder',
      '#placeOrder',
      // Cart and "Added to cart": Proceed to checkout
      'input[name="proceedToRetailCheckout"]',
      '#sc-buy-box-ptc-button',
      '[data-feature-id="proceed-to-checkout-action"]',
      '#sw-ptc-form input[type="submit"]',
    ],
    // Product page (hover goal bar, I2): the buy box price; not yet confirmed on a live page.
    productPriceSelectors: [
      '#corePrice_feature_div .a-price .a-offscreen',
      '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
      '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen',
      '#corePrice_desktop .a-price .a-offscreen',
      '#apex_desktop .a-price .a-offscreen',
      '#tp_price_block_total_price_ww .a-offscreen',
      '#price_inside_buybox',
      '#newBuyBoxPrice',
      '#priceblock_ourprice',
      '#priceblock_dealprice',
    ],
    buyButtonSelectors: [
      '#add-to-cart-button',
      '#buy-now-button',
      'input[name="submit.add-to-cart"]',
      'input[name="submit.buy-now"]',
      '#add-to-cart-button-ubb',
    ],
  },
];

/**
 * The store name decisions are recorded under: a built-in store's name, or for a site the
 * user enabled, its host without "www." (as the adapters name it). Null on a built-in host
 * outside its store pages.
 */
export function storeNameFor(url) {
  const store = findStore(url);
  if (store) return store.name;
  if (BUILT_IN_HOSTS.includes(url.host)) return null;
  return url.hostname.replace(/^www\./, '');
}

export function findStore(url) {
  return STORES.find((store) => store.matches(url)) ?? null;
}
