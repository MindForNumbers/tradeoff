// Matches US dollar amounts such as "$249.99", "$ 1,249.50", "US$12" or "USD 1,249.50".
const PRICE_RE = /(?:US\s?\$|USD\s?|\$)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/i;

/**
 * Returns the first dollar amount in `text` as a number (e.g. "$1,249.50" -> 1249.5),
 * or null if there is none or it is not a positive, finite amount.
 */
export function parsePrice(text) {
  const match = PRICE_RE.exec(String(text ?? '').replace(/\u00a0/g, ' '));
  if (!match) return null;
  const whole = match[1].replace(/,/g, '');
  const cents = (match[2] ?? '00').padEnd(2, '0');
  const value = Number(`${whole}.${cents}`);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export const formatPrice = (value) => usd.format(value);
