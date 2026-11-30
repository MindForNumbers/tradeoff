import { INTENTS } from '../../src/lib/wrappedStats.js';
import { IMPULSE_LEVEL_VALUES, MSG_DECISION } from '../src/messages.js';

const LOG = '[TradeOff overlay]';

/**
 * Builds the decision record (no impulse or browsing signals) and sends it to the
 * background, which forwards it to the offscreen document to save in Firestore.
 * Fire and forget: never awaited, and the overlay may be gone before it's saved.
 * Not called when the overlay knows the user is signed out (the offscreen document checks again).
 */
export function buildDecisionRecord({ choice, total, store, item, goal, facts, engine, intent = null, impulse = null }) {
  const level = impulse?.status === 'ready' ? impulse.assessment?.level : null;
  const answered = engine?.status === 'done';
  return {
    decision: choice === 'save' ? 'saved' : 'continued', // "Buy anyway": went on to checkout, not (yet) a purchase
    amount: total,
    goalId: goal && facts ? goal.id : null,
    goalName: goal && facts ? facts.goalName : null,
    store: store ?? '',
    itemName: item ?? '',
    route: routeFor(engine),
    validated: answered ? engine.result.validated : false,
    daysDelayed: goal && facts ? facts.daysDelayed : null,
    percentOfRemaining: goal && facts ? facts.percentOfRemaining : null,
    // The optional "What's behind this one?" tag, and the impulse score's label only.
    intent: INTENTS.includes(intent) ? intent : null,
    impulseLevel: IMPULSE_LEVEL_VALUES.includes(level) ? level : null,
  };
}

/**
 * Which reality check the user had at the moment they chose (see RECORDED_ROUTES):
 * the AI's route once it answered, 'fallback' when the engine failed, and 'pending'
 * while it was still working (or never ran, because there was no goal to compare).
 */
export function routeFor(engine) {
  if (engine?.status === 'done') return engine.result.route;
  if (engine?.status === 'failed') return 'fallback';
  return 'pending';
}

export function recordDecision(input) {
  const payload = buildDecisionRecord(input);
  try {
    chrome.runtime.sendMessage({ type: MSG_DECISION, payload }).catch((err) => {
      console.warn(`${LOG} couldn't hand the decision to the extension (${err?.message})`);
    });
  } catch (err) {
    console.warn(`${LOG} couldn't hand the decision to the extension (${err?.message})`);
  }
}
