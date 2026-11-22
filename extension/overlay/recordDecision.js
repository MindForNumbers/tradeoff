import { MSG_DECISION } from '../src/messages.js';

const LOG = '[TradeOff overlay]';

/**
 * Builds the decision record (no impulse or browsing signals) and sends it to the
 * background, which forwards it to the offscreen document to save in Firestore.
 * Fire and forget: never awaited, and the overlay may be gone before it's saved.
 * Only call this when signed in.
 */
export function buildDecisionRecord({ choice, total, store, item, goal, facts, engine }) {
  const answered = engine?.status === 'done';
  return {
    decision: choice === 'save' ? 'saved' : 'bought',
    amount: total,
    goalId: goal && facts ? goal.id : null,
    goalName: goal && facts ? facts.goalName : null,
    store: store ?? '',
    itemName: item ?? '',
    // Which reality check the user saw. 'fallback': the deterministic sentence, or none yet.
    route: answered ? engine.result.route : 'fallback',
    validated: answered ? engine.result.validated : false,
    daysDelayed: goal && facts ? facts.daysDelayed : null,
    percentOfRemaining: goal && facts ? facts.percentOfRemaining : null,
  };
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
