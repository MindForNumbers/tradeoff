import { useEffect, useState } from 'react';

/* Dashboard formatting helpers and shared class names (the components live in components/ui.jsx). */

export const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-zinc-950';
export const card = 'rounded-3xl border border-white/10 bg-zinc-900/60 backdrop-blur-xl light:shadow-sm';
export const inputClass =
  'w-full rounded-xl border border-white/10 bg-zinc-950/60 px-3.5 py-2.5 text-sm text-white placeholder:text-zinc-600 transition focus:border-emerald-400/60 focus:outline-none focus:ring-2 focus:ring-emerald-400/20 disabled:opacity-60';
export const primaryButton = `inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60 ${focusRing}`;
export const quietButton = `inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-white/5 disabled:opacity-60 ${focusRing}`;

export const MAX_AMOUNT = 1_000_000_000;
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
export const formatMoney = (n) => currency.format(Number.isFinite(n) ? n : 0);

/** Parses "1,250.5" / "$1250" → 1250.5, rounded to cents. NaN if invalid. */
export function toMoney(raw) {
  const cleaned = String(raw).replace(/[$,\s]/g, '');
  if (cleaned === '') return NaN;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Re-renders every minute so relative times stay fresh. */
export function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

const relativeFormat = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const UNITS = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];
export function relativeTime(date, now) {
  if (!date) return 'just now';
  const seconds = Math.round((date.getTime() - now) / 1000);
  if (Math.abs(seconds) < 45) return 'just now';
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size || unit === 'minute') return relativeFormat.format(Math.round(seconds / size), unit);
  }
  return 'just now';
}


export const ROUTE_UI = {
  'on-device': { label: 'On-device', title: 'Gemini Nano answered on this device', className: 'border-emerald-400/25 text-emerald-300' },
  cloud: { label: 'Cloud', title: 'The cloud answered with sanitized numbers', className: 'border-sky-400/25 text-sky-300' },
  pending: { label: 'Before AI', title: 'Decided before the AI answered', className: 'border-zinc-500/30 bg-zinc-500/10 text-zinc-400' },
  fallback: { label: 'Fallback', title: "The AI couldn't answer, so a sentence built on the device was shown", className: 'border-amber-400/30 bg-amber-500/10 text-amber-300' },
};

// The glossary: Wait 24 hours → Waiting; Buy anyway → Went ahead → Bought or Changed your mind.
export const STATUS_UI = {
  saved: { label: 'Waiting', className: 'bg-emerald-500/15 text-emerald-300', hint: '"Wait 24 hours": held back, not bought' },
  bought: { label: 'Bought', className: 'bg-amber-500/15 text-amber-300', hint: 'the order was confirmed' },
  continued: { label: 'Went ahead', className: 'bg-sky-500/10 text-sky-300', hint: '"Buy anyway": waiting up to 24 hours for an order confirmation' },
  'didnt-buy': { label: 'Changed your mind', className: 'bg-teal-500/15 text-teal-200', hint: 'went ahead, but no order confirmation within 24 hours' },
};

