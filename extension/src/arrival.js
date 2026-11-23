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

/* ---------- impulse signals: how the store visit started ---------- */

// utm_medium values that mean the click was paid for.
const PAID_MEDIUM = /^(cpc|ppc|cpm|cpv|paid([_-]?\w+)?|paidsocial|paid[_-]social|ads?|display|banner|sponsored|retargeting)$/i;
const SOCIAL_MEDIUM = /social/i;
// Click IDs that only ads add. (fbclid is added to every Facebook/Instagram link, so it means social.)
const AD_ONLY_CLICK_PARAMS = AD_CLICK_PARAMS.filter((key) => key !== 'fbclid');
const SOCIAL_CLICK_PARAMS = ['fbclid', 'igshid', 'ttclid', 'twclid', 'li_fat_id'];
const SOCIAL_HOSTS =
  /(^|\.)(facebook\.com|fb\.com|instagram\.com|threads\.net|tiktok\.com|twitter\.com|x\.com|t\.co|pinterest\.[a-z.]+|pin\.it|reddit\.com|snapchat\.com|youtube\.com|youtu\.be|linkedin\.com|lnkd\.in)$/i;

/**
 * { ad, social } for the impulse score, from the page URL and, when it is another
 * site, the referrer. A referrer on the same host is ignored: a checkout page's
 * referrer is often the product page the visit already counted.
 */
export function detectArrivalSignals(pageUrl, referrer) {
  const page = toUrl(pageUrl);
  const ref = toUrl(referrer);
  const result = { ad: false, social: false };
  if (page) {
    const p = page.searchParams;
    const medium = p.get('utm_medium') ?? '';
    const source = p.get('utm_source') ?? '';
    if (
      PAID_MEDIUM.test(medium) ||
      AD_ONLY_CLICK_PARAMS.some((key) => p.has(key)) ||
      page.pathname.startsWith('/sspa/') ||
      p.has('sp_csd') ||
      /sspa/i.test(p.get('ref') ?? '')
    ) {
      result.ad = true;
    }
    if (SOCIAL_MEDIUM.test(medium) || SOCIAL_SOURCES.test(source) || SOCIAL_CLICK_PARAMS.some((key) => p.has(key))) {
      result.social = true;
    }
    if (/paid[_-]?social|social[_-]?(paid|ads?|cpc)/i.test(medium)) result.ad = true;
  }
  if (ref && (ref.protocol === 'http:' || ref.protocol === 'https:') && ref.host !== page?.host) {
    if (AD_HOSTS.test(ref.hostname) || ref.pathname.startsWith('/aclk')) result.ad = true;
    if (SOCIAL_HOSTS.test(ref.hostname)) result.social = true;
  }
  return result;
}
