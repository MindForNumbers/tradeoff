/*
 * Impulse score (0 to 100) and Boss Mechanics settings. Pure: no browser APIs, so it
 * runs in the extension's background worker and in unit tests (impulseScore.test.js).
 *
 * The score is private. It is computed on the device from signals the extension keeps
 * per tab, used by the overlay and the on-device prompt, and never sent to Firestore
 * or to the cloud template.
 *
 * Formula: score = clamp(BASE + sum of the signal points below, 0, 100)
 *
 *   Signal                                   Points   Reason chip
 *   Base (every checkout)                      +10    (none)
 *   Arrived from an ad (cpc/paid, gclid…)      +25    "Arrived from an ad"
 *   Arrived from social media (no ad)          +15    "Came from social media"
 *   Arrived from an ad on social media         +30    "Arrived from a social media ad"
 *   Late night (11 pm to 3:59 am, local)       +20    "Late night"
 *   Product page to checkout under 60 s        +30    "Reached checkout in 38 s"
 *   Product page to checkout in 60 to 119 s    +15    "Reached checkout in 1 min 30 s"
 *   Tab switches during the visit         +5 each, max +15   "Switched tabs 3 times"
 *   Back within 24 h of saving this checkout   +25    "Back within 24 hours"
 *   Back 24 h to 7 days after saving it        -25    "Waited 24 hours"  (deliberate)
 *
 * Levels and cooldowns (Remote Config, these are the code defaults):
 *   low    score < 40         Ignore & Buy available at once
 *   medium 40 <= score < 70   10 s cooldown
 *   high   score >= 70        30 s cooldown
 * "Save for 24 hours" is always available at once.
 */

export const BASE_POINTS = 10;

export const POINTS = {
  ad: 25,
  social: 15,
  socialAd: 30,
  lateNight: 20,
  rushed: 30, // under RUSHED_SECONDS
  quick: 15, // under QUICK_SECONDS
  tabSwitch: 5,
  tabSwitchMax: 15,
  returnedSoon: 25,
  waited: -25,
};

export const RUSHED_SECONDS = 60;
export const QUICK_SECONDS = 120;
export const LATE_NIGHT_START_HOUR = 23; // 11 pm
export const LATE_NIGHT_END_HOUR = 4; // until 3:59 am
export const COOLDOWN_WINDOW_MS = 24 * 60 * 60 * 1000; // "Save for 24 hours"
export const WAITED_WINDOW_MS = 7 * 24 * 60 * 60 * 1000; // after this, an old save no longer counts

export const IMPULSE_LEVELS = ['low', 'medium', 'high'];

export const DEFAULT_BOSS_CONFIG = Object.freeze({
  mediumThreshold: 40,
  highThreshold: 70,
  mediumCooldownSeconds: 10,
  highCooldownSeconds: 30,
  // The most Coach rules can bring the total to (Remote Config boss_max_cooldown_seconds).
  maxCooldownSeconds: 60,
});

export const MAX_COOLDOWN_SECONDS = 300;

/** "38 s", "1 min 30 s", "2 min". */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  const rest = s % 60;
  return rest ? `${min} min ${rest} s` : `${min} min`;
}

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

/**
 * @param {object} signals
 * @param {{ad: boolean, social: boolean}} [signals.arrival]  how the store visit started
 * @param {number} signals.localHour             0 to 23, the device's local hour now
 * @param {number|null} [signals.secondsToCheckout]  first product page to checkout, or null
 * @param {number} [signals.tabSwitches]         times the store tab was hidden during the visit
 * @param {number|null} [signals.sinceSavedMs]   time since this checkout was last saved, or null
 * @returns {{ score: number, reasons: Array<{id: string, label: string, points: number}>,
 *            breakdown: Array<{id: string, label: string, points: number}> }}
 *   reasons: the signals that moved the score (for chips), biggest first.
 *   breakdown: every line of the formula, including the base, for debugging.
 */
export function computeImpulseScore(signals = {}) {
  const lines = [];
  const add = (id, label, points) => lines.push({ id, label, points });

  const { ad = false, social = false } = signals.arrival ?? {};
  if (ad && social) add('arrival', 'Arrived from a social media ad', POINTS.socialAd);
  else if (ad) add('arrival', 'Arrived from an ad', POINTS.ad);
  else if (social) add('arrival', 'Came from social media', POINTS.social);

  const hour = signals.localHour;
  if (Number.isInteger(hour) && (hour >= LATE_NIGHT_START_HOUR || hour < LATE_NIGHT_END_HOUR)) {
    add('lateNight', 'Late night', POINTS.lateNight);
  }

  const secs = signals.secondsToCheckout;
  if (isFiniteNumber(secs) && secs >= 0) {
    if (secs < RUSHED_SECONDS) add('speed', `Reached checkout in ${formatDuration(secs)}`, POINTS.rushed);
    else if (secs < QUICK_SECONDS) add('speed', `Reached checkout in ${formatDuration(secs)}`, POINTS.quick);
  }

  const switches = Number.isInteger(signals.tabSwitches) ? Math.max(0, signals.tabSwitches) : 0;
  if (switches > 0) {
    add(
      'distraction',
      `Switched tabs ${switches === 1 ? 'once' : `${switches} times`}`,
      Math.min(POINTS.tabSwitchMax, switches * POINTS.tabSwitch)
    );
  }

  const since = signals.sinceSavedMs;
  if (isFiniteNumber(since) && since >= 0) {
    if (since < COOLDOWN_WINDOW_MS) add('return', 'Back within 24 hours', POINTS.returnedSoon);
    else if (since < WAITED_WINDOW_MS) add('return', 'Waited 24 hours', POINTS.waited);
  }

  const total = lines.reduce((sum, line) => sum + line.points, BASE_POINTS);
  const score = Math.min(100, Math.max(0, Math.round(total)));
  const reasons = [...lines].sort((a, b) => Math.abs(b.points) - Math.abs(a.points));
  return {
    score,
    reasons,
    breakdown: [{ id: 'base', label: 'Base', points: BASE_POINTS }, ...lines],
  };
}

/**
 * Cleans Boss Mechanics settings (from Remote Config). Each value falls back to its
 * default when missing or out of range; thresholds fall back as a pair if they
 * aren't 1 <= medium < high <= 100.
 */
export function parseBossConfig(raw) {
  const d = DEFAULT_BOSS_CONFIG;
  const r = raw !== null && typeof raw === 'object' ? raw : {};
  const intIn = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

  let mediumThreshold = intIn(r.mediumThreshold, 1, 100) ? r.mediumThreshold : d.mediumThreshold;
  let highThreshold = intIn(r.highThreshold, 1, 100) ? r.highThreshold : d.highThreshold;
  if (mediumThreshold >= highThreshold) {
    mediumThreshold = d.mediumThreshold;
    highThreshold = d.highThreshold;
  }
  return {
    mediumThreshold,
    highThreshold,
    mediumCooldownSeconds: intIn(r.mediumCooldownSeconds, 0, MAX_COOLDOWN_SECONDS)
      ? r.mediumCooldownSeconds
      : d.mediumCooldownSeconds,
    highCooldownSeconds: intIn(r.highCooldownSeconds, 0, MAX_COOLDOWN_SECONDS)
      ? r.highCooldownSeconds
      : d.highCooldownSeconds,
    maxCooldownSeconds: intIn(r.maxCooldownSeconds, 1, MAX_COOLDOWN_SECONDS) ? r.maxCooldownSeconds : d.maxCooldownSeconds,
  };
}

/** 'low' | 'medium' | 'high' for a score, using the (parsed) Boss config. */
export function impulseLevel(score, config = DEFAULT_BOSS_CONFIG) {
  if (score >= config.highThreshold) return 'high';
  if (score >= config.mediumThreshold) return 'medium';
  return 'low';
}

/** Seconds that Ignore & Buy stays locked for a level. Low is always 0. */
export function cooldownSeconds(level, config = DEFAULT_BOSS_CONFIG) {
  if (level === 'high') return config.highCooldownSeconds;
  if (level === 'medium') return config.mediumCooldownSeconds;
  return 0;
}
