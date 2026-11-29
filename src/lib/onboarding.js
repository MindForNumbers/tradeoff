/*
 * The Home "Get started" checklist (pure): which steps are done, from the dashboard's data.
 *   goal       at least one goal of your own
 *   extension  the TradeOff extension answered the dashboard's ping and is signed in
 *   checkout   at least one real checkout decision (the demo store counts)
 *   ask        you asked TradeOff a question (remembered on this device)
 */
export const CHECKLIST = [
  { id: 'goal', title: 'Add a goal', detail: 'What TradeOff weighs every checkout against.', to: '/goals' },
  { id: 'extension', title: 'Install the extension and sign in', detail: 'It steps in at checkout with your goals.', to: '/welcome' },
  { id: 'checkout', title: 'Try a demo checkout', detail: 'A made-up store: nothing is bought.', href: '/demo-store/sponsored.html' },
  { id: 'ask', title: 'Ask TradeOff a question', detail: '“Where did my money go this month?”', action: 'ask' },
];

export function checklistState({ goals = [], extension = null, realDecisions = 0, asked = false }) {
  const done = {
    goal: goals.length > 0,
    extension: Boolean(extension?.installed && extension?.signedIn),
    checkout: realDecisions > 0,
    ask: asked,
  };
  const items = CHECKLIST.map((item) => ({ ...item, done: done[item.id] }));
  return { items, doneCount: items.filter((i) => i.done).length, allDone: items.every((i) => i.done) };
}

/** First sign-in: show the 3-step setup unless it was finished or skipped, or the account already has goals. */
export const needsSetup = ({ settingsLoading, goalsLoading, setupDone, goals }) =>
  !settingsLoading && !goalsLoading && setupDone !== true && (goals ?? []).length === 0;

const askedKey = (uid) => `tradeoff:asked:${uid}`;
export function rememberAsked(uid) {
  try {
    localStorage.setItem(askedKey(uid), '1');
  } catch {
    // storage blocked: the step stays open
  }
}
export function hasAsked(uid) {
  try {
    return localStorage.getItem(askedKey(uid)) === '1';
  } catch {
    return false;
  }
}
