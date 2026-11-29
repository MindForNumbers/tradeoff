import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { app } from './firebaseCore';
import { DEFAULT_BOSS_CONFIG, parseBossConfig } from './impulseScore';

export const ENGINE_TONES = ['gentle', 'direct', 'tough'];

const DEFAULTS = {
  engine_template_id: 'tradeoff-reality-check-v1-1-0', // v1-0-0 is the previous version (docs/prompt-template-v1-1-0.md)
  engine_tone: 'direct',
  engine_on_device_enabled: true,
  // Wrapped summary on the dashboard (I4a): the cloud fallback's Server Prompt Template.
  wrapped_template_id: 'tradeoff-wrapped-v1-1-0', // v1-0-0 is the previous version
  // TradeOff Coach on the dashboard (I4b): the reason sentence's cloud fallback.
  coach_template_id: 'tradeoff-coach-v1-0-0',
  // The agent's cloud fallback (I5): a Gemini model called with function calling.
  agent_cloud_model: 'gemini-3.5-flash-lite',
  // Boss Mechanics (extension overlay): impulse-score thresholds and Buy anyway cooldowns.
  boss_medium_threshold: DEFAULT_BOSS_CONFIG.mediumThreshold,
  boss_high_threshold: DEFAULT_BOSS_CONFIG.highThreshold,
  boss_medium_cooldown_seconds: DEFAULT_BOSS_CONFIG.mediumCooldownSeconds,
  boss_high_cooldown_seconds: DEFAULT_BOSS_CONFIG.highCooldownSeconds,
  // The most Coach rules can bring the Buy anyway wait to (I4b; the score's own cooldown is never cut).
  boss_max_cooldown_seconds: DEFAULT_BOSS_CONFIG.maxCooldownSeconds,
};

let rcPromise = null;

/**
 * Fetches and activates Remote Config once per page. Always resolves with the
 * Remote Config instance; if it is unreachable, the defaults above apply.
 */
function loadRemoteConfig() {
  if (!rcPromise) {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 3_600_000;
    rc.settings.fetchTimeoutMillis = 5_000;
    rc.defaultConfig = DEFAULTS;

    rcPromise = fetchAndActivate(rc)
      .catch((err) => {
        console.warn('[remote-config] Using defaults:', err?.message ?? err);
      })
      .then(() => rc);
  }
  return rcPromise;
}

let configPromise = null;

/**
 * Remote Config is the Director's dial: tone, template version and the
 * on-device kill switch can change without shipping a new build.
 * Always resolves. If Remote Config is unreachable, the defaults above are used.
 */
export function getEngineConfig() {
  if (!configPromise) {
    configPromise = loadRemoteConfig().then((rc) => {
      const tone = getValue(rc, 'engine_tone').asString().trim().toLowerCase();
      const templateId = getValue(rc, 'engine_template_id').asString().trim();
      const wrappedTemplateId = getValue(rc, 'wrapped_template_id').asString().trim();
      const coachTemplateId = getValue(rc, 'coach_template_id').asString().trim();
      const agentModel = getValue(rc, 'agent_cloud_model').asString().trim();
      return {
        tone: ENGINE_TONES.includes(tone) ? tone : DEFAULTS.engine_tone,
        templateId: templateId || DEFAULTS.engine_template_id,
        onDeviceEnabled: getValue(rc, 'engine_on_device_enabled').asBoolean(),
        wrappedTemplateId: wrappedTemplateId || DEFAULTS.wrapped_template_id,
        coachTemplateId: coachTemplateId || DEFAULTS.coach_template_id,
        agentModel: /^gemini-[a-z0-9.-]{1,60}$/.test(agentModel) ? agentModel : DEFAULTS.agent_cloud_model,
      };
    });
  }
  return configPromise;
}

/** Reads a whole-number parameter; anything else becomes NaN, which parseBossConfig rejects. */
function intValue(rc, key) {
  const raw = getValue(rc, key).asString().trim();
  return /^-?\d+$/.test(raw) ? Number(raw) : Number.NaN;
}

/**
 * Boss Mechanics settings: when Buy anyway gets a cooldown and for how long.
 * Tunable without a release. Invalid values fall back to the code defaults.
 * Always resolves.
 */
export function getBossConfig() {
  return loadRemoteConfig().then((rc) =>
    parseBossConfig({
      mediumThreshold: intValue(rc, 'boss_medium_threshold'),
      highThreshold: intValue(rc, 'boss_high_threshold'),
      mediumCooldownSeconds: intValue(rc, 'boss_medium_cooldown_seconds'),
      highCooldownSeconds: intValue(rc, 'boss_high_cooldown_seconds'),
      maxCooldownSeconds: intValue(rc, 'boss_max_cooldown_seconds'),
    })
  );
}

/** Display order and labels for configSources(). */
export const CONFIG_KEYS = Object.keys(DEFAULTS);

/**
 * Every parameter's current value and where it came from, for the Engine Lab:
 * [{ key, value, source: 'Remote Config' | 'default' }]. 'default' covers both the in-app
 * default (nothing published for that key) and the SDK's static value. Always resolves.
 */
export function configSources() {
  return loadRemoteConfig().then((rc) =>
    CONFIG_KEYS.map((key) => {
      const v = getValue(rc, key);
      return { key, value: v.asString(), source: v.getSource() === 'remote' ? 'Remote Config' : 'default' };
    })
  );
}
