import { useCallback, useEffect, useState } from 'react';
import { isEngineResult, MSG_RUN } from '../src/messages.js';

/*
 * Asks the Opportunity Cost Engine (in the extension's offscreen document, via the
 * background service worker) for a reality check. The facts and the Save / Buy
 * buttons never wait for it. Engine logs: chrome://extensions → TradeOff →
 * Inspect views: offscreen.html
 */

const LOG = '[TradeOff overlay]';

/**
 * The tradeoff:run message for this checkout. Pure (exported for tests).
 * `assessment` is the impulse assessment, or null when there's no score.
 */
export function buildRunMessage({ facts, goal, monthlySavings, store, item, arrivedVia, assessment }) {
  return {
    type: MSG_RUN,
    payload: {
      goal: { goalName: goal.goalName, goalTarget: goal.goalTarget, goalCurrent: goal.goalCurrent },
      cartTotal: facts.cartTotal,
      monthlySavings,
      // Private: only the on-device prompt reads these; never the cloud payload.
      privateContext: {
        impulseScore: assessment ? assessment.score : null,
        impulseLevel: assessment ? assessment.level : null,
        impulseReasons: assessment ? assessment.reasons.map((r) => r.label) : [],
        itemCategory: item || 'this item',
        store: store || 'this store',
        arrivedVia,
      },
    },
  };
}

/**
 * `impulse` is useImpulse()'s state. The run waits until it has settled (a few ms: the
 * background answers from this device), so the private prompt gets the real score and
 * reasons. If there is no score, the prompt leaves the impulse lines out.
 *
 * Returns { status: 'idle' } (no facts) | { status: 'loading' } | { status: 'done', result }
 *       | { status: 'failed', reason: 'offline' | 'error' }, plus retry().
 * 'failed' covers every failure: messaging, the engine throwing, or an unexpected reply.
 * reason is 'offline' when the browser has no connection. retry() runs it again.
 * Switching goals starts a new run; until it answers, the status is 'loading' again.
 */
export function useRealityCheck({ facts, goal, monthlySavings, store, item, arrivedVia, impulse }) {
  const [answer, setAnswer] = useState({ facts: null, attempt: -1, state: null });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const impulseSettled = impulse.status !== 'loading';
  const assessment = impulse.status === 'ready' ? impulse.assessment : null;

  useEffect(() => {
    if (!facts || !goal || !impulseSettled) return undefined;
    let cancelled = false;

    const message = buildRunMessage({ facts, goal, monthlySavings, store, item, arrivedVia, assessment });

    (async () => {
      try {
        const reply = await chrome.runtime.sendMessage(message);
        if (reply === undefined) throw Object.assign(new Error('the background sent no reply'), { name: 'NoReply' });
        if (!reply.ok) throw Object.assign(new Error(reply.error?.message ?? 'no details'), { name: reply.error?.name ?? 'Error' });
        if (!isEngineResult(reply.result)) throw new Error('Unexpected engine reply');
        console.info(`${LOG} engine answered via ${reply.result.route} in ${reply.result.latencyMs} ms`);
        if (!cancelled) setAnswer({ facts, attempt, state: { status: 'done', result: reply.result } });
      } catch (err) {
        const reason = navigator.onLine === false ? 'offline' : 'error';
        // Offline is expected; anything else is a real failure worth a warning.
        console[reason === 'offline' ? 'info' : 'warn'](
          `${LOG} no reality check (${err?.name}: ${err?.message}); showing the sentence built on this device.`
        );
        if (!cancelled) setAnswer({ facts, attempt, state: { status: 'failed', reason } });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [facts, goal, monthlySavings, store, item, arrivedVia, impulseSettled, assessment, attempt]);

  if (!facts || !goal) return { status: 'idle', retry };
  const current = answer.facts === facts && answer.attempt === attempt && answer.state;
  return { ...(current || { status: 'loading' }), retry };
}
