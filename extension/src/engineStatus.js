/*
 * Engine status and friendly copy shared by the popup and the overlay. Pure: no
 * Chrome or Firebase APIs, so it's unit-tested. No raw error text is ever shown;
 * every state maps to a sentence and, where there is one, a next step.
 */

/**
 * Turns the on-device model's state into what the popup shows.
 *   status:     LanguageModel.availability() ('available' | 'downloadable' | 'downloading' |
 *               'unavailable' | 'unsupported')
 *   warm:       Gemini Nano has answered in this browser session
 *   preloading: a warm-up is running
 *   enabled:    Remote Config's on-device switch
 * Returns { state: 'ready' | 'warming-up' | 'unavailable', detail } (detail: one of NANO_DETAILS).
 */
export function describeNano({ status, warm = false, preloading = false, enabled = true } = {}) {
  if (!enabled) return { state: 'unavailable', detail: 'disabled' };
  switch (status) {
    case 'available':
      return warm && !preloading ? { state: 'ready', detail: 'ready' } : { state: 'warming-up', detail: 'warming-up' };
    case 'downloading':
      return { state: 'warming-up', detail: 'downloading' };
    case 'downloadable':
      return { state: 'unavailable', detail: 'not-downloaded' };
    case 'unsupported':
      return { state: 'unavailable', detail: 'unsupported' };
    default:
      return { state: 'unavailable', detail: 'unavailable' };
  }
}

export const NANO_STATE_LABEL = {
  ready: 'Ready',
  'warming-up': 'Warming up',
  unavailable: 'Unavailable',
};

// Chrome's guide to turning on the built-in model (the next step when Nano can't run).
export const NANO_HELP_URL = 'https://developer.chrome.com/docs/ai/get-started';

/** Popup copy for each NANO_DETAILS value. help: show the "How to turn it on" link. */
export const NANO_DETAIL_COPY = {
  ready: { text: 'Loaded on this device. Reality checks stay private.' },
  'warming-up': { text: 'Loading on this device. The cloud answers until it’s ready.' },
  downloading: { text: 'Chrome is downloading Gemini Nano. The cloud answers until it finishes.' },
  'not-downloaded': { text: 'Gemini Nano isn’t downloaded in Chrome yet, so the cloud answers.', help: true },
  unsupported: { text: 'This Chrome has no built-in AI, so the cloud answers.', help: true },
  unavailable: { text: 'This device can’t run Gemini Nano, so the cloud answers.', help: true },
  disabled: { text: 'On-device AI is switched off for now, so the cloud answers.' },
};

/**
 * Overlay copy for why a reality check came from the cloud (the engine's fallbackCode).
 * Unknown or missing codes get the general sentence.
 */
const CLOUD_REASON_COPY = {
  forced: 'The cloud answered (on-device AI was skipped for this test).',
  disabled: 'On-device AI is switched off for now, so the cloud answered.',
  'warming-up': 'Gemini Nano was still loading, so the cloud answered this time.',
  busy: 'Gemini Nano was busy, so the cloud answered this time.',
  downloading: 'Gemini Nano is still downloading, so the cloud answered.',
  'not-downloaded': 'Gemini Nano isn’t downloaded in Chrome yet, so the cloud answered.',
  unavailable: 'This device can’t run Gemini Nano, so the cloud answered.',
  unsupported: 'This Chrome has no built-in AI, so the cloud answered.',
  slow: 'Gemini Nano took a little long, so the cloud answered this time.',
  failed: 'Gemini Nano ran into a problem, so the cloud answered.',
};

/** { text, help } for a cloud answer's fallbackCode. help: link to NANO_HELP_URL. */
export function cloudReason(code) {
  const text = CLOUD_REASON_COPY[code] ?? 'The cloud answered this time.';
  return { text, help: code === 'not-downloaded' || code === 'unavailable' || code === 'unsupported' };
}

export const TONE_LABEL = { gentle: 'Gentle', direct: 'Direct', tough: 'Tough' };
export const TONE_HINT = {
  gentle: 'Warm and encouraging.',
  direct: 'Clear and matter-of-fact.',
  tough: 'Blunt, a little sassy, never insulting.',
};

/** A site's key for the pause list: its host ("www.amazon.com", "localhost:5173"), or null. */
export function siteKey(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.host : null;
  } catch {
    return null;
  }
}
