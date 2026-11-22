/*
 * "Arrived via" for the engine's private context, guessed from the page URL and
 * document.referrer. It never leaves the device: only the on-device prompt uses it.
 * Values match the Engine Lab's options so the prompt reads the same way.
 */
export const ARRIVAL = {
  ad: 'clicked an ad',
  social: 'social media',
  email: 'a promo email',
  direct: 'browsing the store directly',
};
export const ARRIVAL_VALUES = Object.values(ARRIVAL);

// Click IDs that ad platforms append to landing-page URLs.
const AD_CLICK_PARAMS = ['gclid', 'gbraid', 'wbraid', 'dclid', 'msclkid', 'fbclid', 'ttclid', 'twclid', 'li_fat_id'];
const AD_HOSTS = /(^|\.)(googleadservices\.com|doubleclick\.net|googlesyndication\.com|adnxs\.com|criteo\.com)$/i;
const SOCIAL_SOURCES = /facebook|instagram|tiktok|twitter|^x$|x\.com|pinterest|reddit|snapchat|youtube/i;

function toUrl(value) {
  try {
    return value ? new URL(value) : null;
  } catch {
    return null;
  }
}

function classify(url) {
  const params = url.searchParams;
  const medium = (params.get('utm_medium') ?? '').toLowerCase();
  const source = (params.get('utm_source') ?? '').toLowerCase();

  if (/e-?mail|newsletter/.test(medium) || /newsletter/.test(source)) return ARRIVAL.email;
  if (/social/.test(medium) || SOCIAL_SOURCES.test(source)) return ARRIVAL.social;
  if (
    AD_CLICK_PARAMS.some((key) => params.has(key)) ||
    [...params.keys()].some((key) => key.startsWith('utm_')) ||
    AD_HOSTS.test(url.hostname) ||
    url.pathname.startsWith('/aclk') || // Google/Bing ad redirect
    url.pathname.startsWith('/sspa/') || // Amazon sponsored-product click
    params.has('sp_csd') ||
    /sspa/i.test(params.get('ref') ?? '')
  ) {
    return ARRIVAL.ad;
  }
  return null;
}

/** Returns one of ARRIVAL's values. The page URL is checked first, then the referrer. */
export function detectArrival(pageUrl, referrer) {
  for (const url of [toUrl(pageUrl), toUrl(referrer)]) {
    const result = url && classify(url);
    if (result) return result;
  }
  return ARRIVAL.direct;
}
