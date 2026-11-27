/*
 * TradeOff Coach rules (iteration I4b): rules the user applies from the dashboard, saved on
 * users/{uid}.rules, and enforced by the extension's Boss Mechanics. Pure, shared by the
 * dashboard, the extension's background, and the tests. firestore.rules checks the same bounds.
 *
 * Rules only ever add friction to "Ignore & Buy", at every impulse level, up to a total of 60 s
 * (Remote Config boss_max_cooldown_seconds). "Save for 24 hours" is never locked. When the impulse
 * score doesn't arrive in time the overlay unlocks after 4 seconds, but rules that did arrive
 * still apply.
 *
 *   night_pause    extra cooldown seconds (10–60) between startHour and endHour (local, 0–23,
 *                  end exclusive; 23 → 4 wraps past midnight)
 *   ad_pause       extra cooldown seconds (10–60) when the visit came from an ad or social media
 *                  (so always at least that long)
 *   site_cooldown  extra cooldown seconds (10–60) on one store (by its recorded name), optionally
 *                  on weekdays only
 *   daily_cap      a gentle extra pause (10–60 s) once today's confirmed purchases pass `amount`
 */

export const RULE_TYPES = ['night_pause', 'ad_pause', 'site_cooldown', 'daily_cap'];
export const MAX_RULES = 5;
export const MIN_RULE_SECONDS = 10;
export const MAX_RULE_SECONDS = 60;
export const MAX_CAP_AMOUNT = 100_000;
export const MAX_COOLDOWN_SECONDS = 300; // as in impulseScore.js

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const isSeconds = (v) => isInt(v, MIN_RULE_SECONDS, MAX_RULE_SECONDS);
const isHour = (v) => isInt(v, 0, 23);
const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v);
const isStore = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 120;
const KEYS = {
  night_pause: ['id', 'type', 'enabled', 'seconds', 'startHour', 'endHour'],
  ad_pause: ['id', 'type', 'enabled', 'seconds'],
  site_cooldown: ['id', 'type', 'enabled', 'seconds', 'store', 'weekdaysOnly'],
  daily_cap: ['id', 'type', 'enabled', 'seconds', 'amount'],
};

/** A clean copy of one rule, or null if its type or any parameter is out of bounds. */
export function parseRule(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !RULE_TYPES.includes(raw.type)) return null;
  const keys = KEYS[raw.type];
  if (Object.keys(raw).some((k) => !keys.includes(k)) || keys.some((k) => !(k in raw))) return null;
  if (!isId(raw.id) || typeof raw.enabled !== 'boolean' || !isSeconds(raw.seconds)) return null;
  const base = { id: raw.id, type: raw.type, enabled: raw.enabled, seconds: raw.seconds };
  switch (raw.type) {
    case 'night_pause':
      if (!isHour(raw.startHour) || !isHour(raw.endHour) || raw.startHour === raw.endHour) return null;
      return { ...base, startHour: raw.startHour, endHour: raw.endHour };
    case 'ad_pause':
      return base;
    case 'site_cooldown':
      if (!isStore(raw.store) || typeof raw.weekdaysOnly !== 'boolean') return null;
      return { ...base, store: raw.store, weekdaysOnly: raw.weekdaysOnly };
    case 'daily_cap':
      if (typeof raw.amount !== 'number' || !Number.isFinite(raw.amount) || raw.amount <= 0 || raw.amount > MAX_CAP_AMOUNT) return null;
      return { ...base, amount: Math.round(raw.amount * 100) / 100 };
    default:
      return null;
  }
}

/** The valid rules from a stored list (anything malformed is dropped), at most MAX_RULES. */
export function parseRules(raw) {
  return Array.isArray(raw) ? raw.slice(0, MAX_RULES).map(parseRule).filter(Boolean) : [];
}

/** A new rule's id (short, random). */
export const newRuleId = () => `r${Math.random().toString(36).slice(2, 10)}`;

/* ---------- names ---------- */

const hourLabel = (h) => (h === 0 ? '12 am' : h < 12 ? `${h} am` : h === 12 ? '12 pm' : `${h - 12} pm`);
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

/** The rule's short name, as the overlay shows it: "Your late-night pause". */
export function ruleName(rule) {
  switch (rule.type) {
    case 'night_pause':
      return 'Your late-night pause';
    case 'ad_pause':
      return 'Your ad pause';
    case 'site_cooldown':
      return `Your ${rule.store} pause`;
    case 'daily_cap':
      return 'Your daily cap pause';
    default:
      return 'Your rule';
  }
}

/** What the rule does, in one line: "+30 s on Ignore & Buy from 11 pm to 4 am". */
export function describeRule(rule) {
  switch (rule.type) {
    case 'night_pause':
      return `+${rule.seconds} s on Ignore & Buy from ${hourLabel(rule.startHour)} to ${hourLabel(rule.endHour)}`;
    case 'ad_pause':
      return `+${rule.seconds} s on Ignore & Buy when you arrive from an ad or social media`;
    case 'site_cooldown':
      return `+${rule.seconds} s on Ignore & Buy at ${rule.store}${rule.weekdaysOnly ? ' on weekdays' : ''}`;
    case 'daily_cap':
      return `+${rule.seconds} s on Ignore & Buy once today's confirmed purchases pass ${money.format(rule.amount)}`;
    default:
      return '';
  }
}

/* ---------- enforcing them (extension background) ---------- */

const inHours = (hour, start, end) => (start < end ? hour >= start && hour < end : hour >= start || hour < end);

/**
 * The enabled rules that apply to this checkout: [{ rule, name, kind: 'extra', seconds }].
 *   now                 Date (local time)
 *   arrival             { ad, social } for this visit
 *   store               the store's recorded name (storeNameFor)
 *   todayConfirmedTotal today's confirmed purchases in dollars, or null if unknown (cap not applied)
 */
export function matchRules(rules, { now = new Date(), arrival = {}, store = '', todayConfirmedTotal = null } = {}) {
  const out = [];
  const day = now.getDay();
  for (const rule of parseRules(rules)) {
    if (!rule.enabled) continue;
    let applies = false;
    if (rule.type === 'night_pause') applies = inHours(now.getHours(), rule.startHour, rule.endHour);
    else if (rule.type === 'ad_pause') applies = Boolean(arrival.ad || arrival.social);
    else if (rule.type === 'site_cooldown') applies = rule.store === store && (!rule.weekdaysOnly || (day >= 1 && day <= 5));
    else if (rule.type === 'daily_cap') applies = typeof todayConfirmedTotal === 'number' && todayConfirmedTotal > rule.amount;
    if (applies) out.push({ rule, name: ruleName(rule), kind: 'extra', seconds: rule.seconds });
  }
  return out;
}

/** The default cap on the total wait with rules (Remote Config boss_max_cooldown_seconds). */
export const DEFAULT_MAX_COOLDOWN_SECONDS = 60;

/**
 * Adds the matched rules to the Boss Mechanics cooldown, at every impulse level: each rule's
 * seconds are added on top of the score's cooldown (Low 0 + 20 = 20, Medium 10 + 20 = 30, High
 * 30 + 20 = 50). The total is capped at `maxSeconds` (60 by default), but the cap never cuts the
 * score's own cooldown: rules only ever add.
 * Returns { seconds, applied: [{ name, seconds }] } with each rule's actual added seconds; rules
 * that added nothing (the cap was reached) are left out.
 */
export function applyRules(baseSeconds, matches, maxSeconds = DEFAULT_MAX_COOLDOWN_SECONDS) {
  const base = Math.max(0, Math.round(baseSeconds) || 0);
  const cap = Math.max(base, Number.isInteger(maxSeconds) && maxSeconds > 0 ? Math.min(maxSeconds, MAX_COOLDOWN_SECONDS) : DEFAULT_MAX_COOLDOWN_SECONDS);
  let seconds = base;
  const applied = [];
  for (const m of matches) {
    const added = Math.min(m.seconds, cap - seconds);
    if (added <= 0) continue;
    seconds += added;
    applied.push({ name: m.name, seconds: added });
  }
  return { seconds, applied };
}
