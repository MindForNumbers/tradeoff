import { useEffect, useState } from 'react';
import { MSG_IMPULSE, parseImpulseAssessment } from '../src/messages.js';

/*
 * The impulse score for this checkout and the Boss Mechanics cooldown on Ignore & Buy.
 * The background scores this tab's visit (signals stay on this device) and stores the
 * cooldown's end time per tab and checkout, so refreshing or reopening doesn't reset it.
 */

const LOG = '[TradeOff overlay]';
const IMPULSE_TIMEOUT_MS = 4000;
const RETRY_DELAY_MS = 300;

/**
 * Returns { status: 'loading' } | { status: 'ready', assessment } | { status: 'unavailable' }.
 * 'unavailable' (any failure) never locks Ignore & Buy: checkout must never be blocked.
 */
export function useImpulse() {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('No answer in time')), IMPULSE_TIMEOUT_MS);
    });

    (async () => {
      try {
        let reply = await Promise.race([chrome.runtime.sendMessage({ type: MSG_IMPULSE }), timeout]);
        // No reply at all: the service worker was restarting. Ask once more.
        if (reply === undefined) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          reply = await Promise.race([chrome.runtime.sendMessage({ type: MSG_IMPULSE }), timeout]);
        }
        if (reply === undefined) throw new Error('the background sent no reply');
        if (!reply.ok) throw new Error(reply.error?.message ?? 'the background sent an error without details');
        const assessment = parseImpulseAssessment(reply.result);
        if (!assessment) throw new Error('Unexpected impulse reply');
        if (assessment.debug) logBreakdown(assessment);
        if (!cancelled) setState({ status: 'ready', assessment });
      } catch (err) {
        console.warn(`${LOG} no impulse score (${err?.message ?? err}); Ignore & Buy stays available.`);
        if (!cancelled) setState({ status: 'unavailable' });
      } finally {
        clearTimeout(timer);
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  return state;
}

/** Development installs only (the background adds `debug`): the full signal breakdown. */
function logBreakdown({ score, level, cooldownSeconds, cooldownEndsAt, debug }) {
  console.groupCollapsed(`${LOG} impulse score ${score} (${level}): signal breakdown, dev build only`);
  if (Array.isArray(debug.breakdown)) console.table(debug.breakdown);
  console.info('signals', debug.signals);
  console.info('Boss config', debug.config, {
    cooldownSeconds,
    cooldownEndsAt: cooldownEndsAt ? new Date(cooldownEndsAt).toLocaleTimeString() : 'none',
    reused: debug.reused,
  });
  console.groupEnd();
}

/** Whole seconds left until `endsAt` (epoch ms), ticking; 0 when there is no cooldown. */
export function useSecondsLeft(endsAt) {
  const [now, setNow] = useState(() => Date.now());
  const left = endsAt ? Math.max(0, Math.ceil((endsAt - now) / 1000)) : 0;

  useEffect(() => {
    if (!endsAt || left === 0) return undefined;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [endsAt, left]);

  return left;
}
