import { useEffect, useState } from 'react';
import { preloadOnDevice, runOpportunityCostEngine } from '../../src/lib/opportunityCostEngine.js';
import { PLACEHOLDER_IMPULSE_SCORE, TEST_GOAL } from './testGoal.js';

/*
 * Runs the Opportunity Cost Engine in the background while the overlay is open.
 * The facts and the Save / Buy buttons never wait for it.
 *
 * Gemini Nano inside an extension page is still an open question (does it need a
 * click to start?), so every case is logged with a "[TradeOff overlay] Nano" prefix:
 *   Nano A  preload worked without any user gesture
 *   Nano B  preload refused for lack of user activation -> retry on first pointerdown/keydown
 *   Nano C  preload worked after that gesture
 *   Nano D  preload still failed after that gesture
 *   Nano -  not available / busy / failed for another reason
 */

const LOG = '[TradeOff overlay]';

let gestureRetryArmed = false;

function retryPreloadOnFirstGesture() {
  if (gestureRetryArmed) return;
  gestureRetryArmed = true;
  const onGesture = (event) => {
    window.removeEventListener('pointerdown', onGesture, true);
    window.removeEventListener('keydown', onGesture, true);
    console.info(`${LOG} Nano: retrying the preload on the first ${event.type} inside the overlay.`);
    // Called synchronously inside the event handler, while the user activation is fresh.
    preloadOnDevice().then((result) => reportPreload(result, { afterGesture: event.type }));
  };
  window.addEventListener('pointerdown', onGesture, true);
  window.addEventListener('keydown', onGesture, true);
}

function reportPreload(result, { afterGesture = null } = {}) {
  if (!result) return;
  if (result.ok) {
    if (afterGesture) {
      console.info(`${LOG} Nano C: preload succeeded after a ${afterGesture} in ${result.ms} ms. In an extension page, Nano needed a user gesture.`);
    } else {
      console.info(`${LOG} Nano A: preload succeeded WITHOUT a user gesture in ${result.ms} ms. In an extension page, Nano starts without a click.`);
    }
    return;
  }
  switch (result.reason) {
    case 'needs-user-activation':
      if (afterGesture) {
        console.warn(`${LOG} Nano D: preload still refused after a ${afterGesture}:`, result.error);
      } else {
        console.info(`${LOG} Nano B: preload refused for lack of user activation (${result.error}). Will retry on the first pointerdown or keydown inside the overlay.`);
        retryPreloadOnFirstGesture();
      }
      break;
    case 'not-available':
      console.info(`${LOG} Nano -: availability is "${result.status}", so no preload. The engine will use the cloud.`);
      break;
    case 'busy':
      console.info(`${LOG} Nano -: another Nano generation is still running, so no preload.`);
      break;
    default:
      console.warn(
        `${LOG} Nano -: preload failed for a reason other than user activation${afterGesture ? ` (after a ${afterGesture})` : ''}:`,
        result.error
      );
  }
}

function logResult(result) {
  console.info(`${LOG} engine answered via ${result.route} in ${result.latencyMs} ms`, {
    route: result.route,
    validated: result.validated,
    fallbackReason: result.fallbackReason,
  });
}

/**
 * Returns { status: 'loading' } | { status: 'done', result } | { status: 'offline' }.
 * 'offline' means the engine threw entirely (e.g. no network and no Nano).
 */
export function useRealityCheck({ facts, store, item, arrivedVia }) {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    if (!facts) return undefined;
    let cancelled = false;

    // Start the preload first and synchronously, so the engine sees it in progress
    // and uses the cloud instead of queueing a prompt behind the cold model.
    const preload = preloadOnDevice();
    preload.then((result) => reportPreload(result));

    const run = () =>
      runOpportunityCostEngine({
        goal: TEST_GOAL,
        cartTotal: facts.cartTotal,
        monthlySavings: TEST_GOAL.monthlySavings,
        privateContext: {
          impulseScore: PLACEHOLDER_IMPULSE_SCORE,
          itemCategory: item || 'this item',
          store: store || 'this store',
          arrivedVia,
        },
      });

    (async () => {
      try {
        let result;
        try {
          result = await run();
        } catch (err) {
          // The cloud failed (e.g. offline) while Nano was warming up. If the warm-up
          // worked, Nano can answer now: try once more before giving up.
          const warm = await preload;
          if (!warm?.ok) throw err;
          console.info(`${LOG} engine failed (${err?.message ?? err}); Nano is warm now, so retrying once.`);
          result = await run();
        }
        logResult(result);
        if (!cancelled) setState({ status: 'done', result });
      } catch (err) {
        console.warn(`${LOG} engine failed entirely; showing the deterministic fallback sentence.`, err);
        if (!cancelled) setState({ status: 'offline' });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [facts, store, item, arrivedVia]);

  return state;
}
