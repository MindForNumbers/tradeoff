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
 * An answer that came after the 4-second unlock: the score's cooldown no longer applies (the
 * unlock is for the score), but Coach rules that loaded still do. Returns the assessment with
 * only the rules' seconds (ending that much later than when the background scored the checkout,
 * so a refresh keeps the same end), or null when no rule applied.
 */
export function rulesOnly(assessment) {
  const rulesSeconds = (assessment?.rules ?? []).reduce((sum, r) => sum + r.seconds, 0);
  if (rulesSeconds <= 0) return null;
  const scoreSeconds = Math.max(0, assessment.cooldownSeconds - rulesSeconds);
  return {
    ...assessment,
    cooldownSeconds: rulesSeconds,
    cooldownEndsAt: assessment.cooldownEndsAt - scoreSeconds * 1000,
    lateRulesOnly: true, // the score card stays hidden: only the rules apply
  };
}

/**
 * Returns { status: 'loading' } | { status: 'ready', assessment } | { status: 'unavailable' }.
 * 'unavailable' (no answer within 4 seconds, or any failure) never locks Ignore & Buy for the
 * score; if the answer arrives later with Coach rules, the rules' wait still applies.
 */
export function useImpulse() {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    let timedOut = false;
    let done = false;
    const timer = setTimeout(() => {
      if (done || cancelled) return;
      timedOut = true;
      console.warn(`${LOG} no impulse score within ${IMPULSE_TIMEOUT_MS / 1000} s; Ignore & Buy stays available unless a rule applies.`);
      setState({ status: 'unavailable' });
    }, IMPULSE_TIMEOUT_MS);

    (async () => {
      try {
        let reply = await chrome.runtime.sendMessage({ type: MSG_IMPULSE });
        // No reply at all: the service worker was restarting. Ask once more.
        if (reply === undefined) {
          await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
          reply = await chrome.runtime.sendMessage({ type: MSG_IMPULSE });
        }
        if (reply === undefined) throw new Error('the background sent no reply');
        if (!reply.ok) throw new Error(reply.error?.message ?? 'the background sent an error without details');
        const assessment = parseImpulseAssessment(reply.result);
        if (!assessment) throw new Error('Unexpected impulse reply');
        if (assessment.debug) logBreakdown(assessment);
        if (cancelled) return;
        if (timedOut) {
          const late = rulesOnly(assessment);
          if (late) {
            console.info(`${LOG} the score came late, but your rules still apply (${late.cooldownSeconds} s).`);
            setState({ status: 'ready', assessment: late });
          }
          return;
        }
        done = true;
        clearTimeout(timer);
        setState({ status: 'ready', assessment });
      } catch (err) {
        if (cancelled || timedOut) return;
        done = true;
        clearTimeout(timer);
        console.warn(`${LOG} no impulse score (${err?.message ?? err}); Ignore & Buy stays available.`);
        setState({ status: 'unavailable' });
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
