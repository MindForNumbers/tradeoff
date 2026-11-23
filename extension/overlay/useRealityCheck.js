import { useEffect, useState } from 'react';
import { isEngineResult, MSG_RUN } from '../src/messages.js';

/*
 * Asks the Opportunity Cost Engine (in the extension's offscreen document, via the
 * background service worker) for a reality check. The facts and the Save / Buy
 * buttons never wait for it. Engine logs: chrome://extensions → TradeOff →
 * Inspect views: offscreen.html
 */

const LOG = '[TradeOff overlay]';

/**
 * `impulse` is useImpulse()'s state. The run waits until it has settled (a few ms: the
 * background answers from this device), so the private prompt gets the real score and
 * reasons. If there is no score, the prompt leaves the impulse lines out.
 *
 * Returns { status: 'idle' } (no facts) | { status: 'loading' } | { status: 'done', result } | { status: 'offline' }.
 * 'offline' covers every failure: messaging, the engine throwing, or an unexpected reply.
 * Switching goals starts a new run; until it answers, the status is 'loading' again.
 */
export function useRealityCheck({ facts, goal, monthlySavings, store, item, arrivedVia, impulse }) {
  const [answer, setAnswer] = useState({ facts: null, state: null });
  const impulseSettled = impulse.status !== 'loading';
  const assessment = impulse.status === 'ready' ? impulse.assessment : null;

  useEffect(() => {
    if (!facts || !goal || !impulseSettled) return undefined;
    let cancelled = false;

    const message = {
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

    (async () => {
      try {
        const reply = await chrome.runtime.sendMessage(message);
        if (!reply?.ok) throw Object.assign(new Error(reply?.error?.message ?? 'No reply'), { name: reply?.error?.name ?? 'Error' });
        if (!isEngineResult(reply.result)) throw new Error('Unexpected engine reply');
        console.info(`${LOG} engine answered via ${reply.result.route} in ${reply.result.latencyMs} ms`);
        if (!cancelled) setAnswer({ facts, state: { status: 'done', result: reply.result } });
      } catch (err) {
        console.warn(`${LOG} no reality check (${err?.name}: ${err?.message}); showing the deterministic fallback sentence.`);
        if (!cancelled) setAnswer({ facts, state: { status: 'offline' } });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [facts, goal, monthlySavings, store, item, arrivedVia, impulseSettled, assessment]);

  if (!facts || !goal) return { status: 'idle' };
  return answer.facts === facts && answer.state ? answer.state : { status: 'loading' };
}
