import { fetchAndActivate, getRemoteConfig, getValue } from 'firebase/remote-config';
import { app } from './firebaseCore';

export const ENGINE_TONES = ['gentle', 'direct', 'tough'];

const DEFAULTS = {
  engine_template_id: 'tradeoff-reality-check-v1-0-0',
  engine_tone: 'direct',
  engine_on_device_enabled: true,
};

let configPromise = null;

/**
 * Remote Config is the Director's dial: tone, template version and the
 * on-device kill switch can change without shipping a new build.
 * Always resolves. If Remote Config is unreachable, the defaults above are used.
 */
export function getEngineConfig() {
  if (!configPromise) {
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = import.meta.env.DEV ? 60_000 : 3_600_000;
    rc.settings.fetchTimeoutMillis = 5_000;
    rc.defaultConfig = DEFAULTS;

    configPromise = fetchAndActivate(rc)
      .catch((err) => {
        console.warn('[remote-config] Using defaults:', err?.message ?? err);
      })
      .then(() => {
        const tone = getValue(rc, 'engine_tone').asString().trim().toLowerCase();
        const templateId = getValue(rc, 'engine_template_id').asString().trim();
        return {
          tone: ENGINE_TONES.includes(tone) ? tone : DEFAULTS.engine_tone,
          templateId: templateId || DEFAULTS.engine_template_id,
          onDeviceEnabled: getValue(rc, 'engine_on_device_enabled').asBoolean(),
        };
      });
  }
  return configPromise;
}