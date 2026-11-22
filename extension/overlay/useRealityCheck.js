import { useEffect, useState } from 'react';
import { isEngineResult, MSG_RUN } from '../src/messages.js';
import { PLACEHOLDER_IMPULSE_SCORE, TEST_GOAL } from './testGoal.js';

/*
 * Asks the Opportunity Cost Engine (in the extension's offscreen document, via the
 * background service worker) for a reality check. The facts and the Save / Buy
 * buttons never wait for it. Engine logs: chrome://extensions → TradeOff →
 * Inspect views: offscreen.html
 */

const LOG = '[TradeOff overlay]';

/**
 * Returns { status: 'loading' } | { status: 'done', result } | { status: 'offline' }.
 * 'offline' covers every failure: messaging, the engine throwing, or an unexpected reply.
 */
export function useRealityCheck({ facts, store, item, arrivedVia }) {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    if (!facts) return undefined;
    let cancelled = false;

    const message = {
      type: MSG_RUN,
      payload: {
        goal: {
          goalName: TEST_GOAL.goalName,
          goalTarget: TEST_GOAL.goalTarget,
          goalCurrent: TEST_GOAL.goalCurrent,
        },
        cartTotal: facts.cartTotal,
        monthlySavings: TEST_GOAL.monthlySavings,
        privateContext: {
          impulseScore: PLACEHOLDER_IMPULSE_SCORE,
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
        if (!cancelled) setState({ status: 'done', result: reply.result });
      } catch (err) {
        console.warn(`${LOG} no reality check (${err?.name}: ${err?.message}); showing the deterministic fallback sentence.`);
        if (!cancelled) setState({ status: 'offline' });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [facts, store, item, arrivedVia]);

  return state;
}
