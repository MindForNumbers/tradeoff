// Tests firestore.rules with Google's Firebase Rules API (projects.test): the local file is
// evaluated against these cases on Google's servers, without deploying anything.
// Needs a signed-in Firebase CLI (`npx firebase-tools login`); run any firebase-tools command
// first if the stored access token has expired. Usage: npm run test:rules
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import process from 'node:process';

const PROJECT = 'opportunity-cost-fe9d6';
const config = JSON.parse(readFileSync(`${homedir()}/.config/configstore/firebase-tools.json`, 'utf8'));
const token = config.tokens?.access_token;
const source = { files: [{ name: 'firestore.rules', content: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8') }] };

const NOW = '2026-11-25T20:00:00Z';
const H = 3600e3;
const at = (ms) => new Date(Date.parse(NOW) + ms).toISOString();

const saved = {
  decision: 'saved', amount: 249.99, goalId: 'g1', goalName: 'Stocks', store: 'allbirds.com', itemName: 'Tree Runner',
  route: 'cloud', validated: true, daysDelayed: 16, percentOfRemaining: 16, createdAt: NOW, revisitAfter: at(24 * H),
};
const { revisitAfter: _r, ...noRevisit } = saved;
const continued = { ...noRevisit, decision: 'continued' };
const bought = { ...noRevisit, decision: 'bought' };
const earlier = { ...continued, createdAt: at(-2 * H) }; // a decision made 2 hours ago
const confirmedTrue = { ...earlier, confirmed: true, confirmedAt: NOW };

const base = '/databases/(default)/documents/users';
const sampleDecision = { ...saved, createdAt: at(-7 * 24 * H), revisitAfter: at(-6 * 24 * H), sample: true, intent: 'fomo', impulseLevel: 'high' };
const tc = (name, expectation, { uid = 'u1', method = 'create', data, before, coll = 'intercepts', doc, docId = 'x' } = {}) => ({
  name,
  tc: {
    expectation,
    request: {
      auth: uid ? { uid } : null,
      path: doc ? `${base}/u1` : `${base}/u1/${coll}/${docId}`,
      method,
      time: NOW,
      ...(data ? { resource: { data: JSON.parse(JSON.stringify(data)) } } : {}),
    },
    ...(before ? { resource: { data: before } } : {}),
  },
});

const cases = [
  // creating decisions
  tc('create saved', 'ALLOW', { data: saved }),
  tc('create continued (R2: "Buy anyway")', 'ALLOW', { data: continued }),
  tc('create bought (old value): denied for new records', 'DENY', { data: bought }),
  tc('create continued with revisitAfter', 'DENY', { data: { ...continued, revisitAfter: at(24 * H) } }),
  tc('create continued already confirmed', 'DENY', { data: { ...continued, confirmed: true, confirmedAt: NOW } }),
  tc('create with an unknown decision', 'DENY', { data: { ...continued, decision: 'kept' } }),
  tc('create by another user', 'DENY', { uid: 'u2', data: continued }),
  // I4a: the intent tag and the impulse level label (optional, fixed lists)
  tc('create with intent and impulse level', 'ALLOW', { data: { ...saved, intent: 'fomo', impulseLevel: 'high' } }),
  tc('create with intent and impulse level null', 'ALLOW', { data: { ...continued, intent: null, impulseLevel: null } }),
  tc('create with every intent', 'ALLOW', { data: { ...continued, intent: 'boredom', impulseLevel: 'low' } }),
  tc('create with an unknown intent', 'DENY', { data: { ...continued, intent: 'revenge' } }),
  tc('create with an intent that is not text', 'DENY', { data: { ...continued, intent: 3 } }),
  tc('create with a raw impulse score instead of the label', 'DENY', { data: { ...continued, impulseLevel: 78 } }),
  tc('create with an unknown impulse level', 'DENY', { data: { ...continued, impulseLevel: 'extreme' } }),
  tc('create with raw signals', 'DENY', { data: { ...continued, impulseLevel: 'high', impulseScore: 78 } }),
  tc('the intent can’t be changed later', 'DENY', { method: 'update', before: earlier, data: { ...earlier, intent: 'stress' } }),
  // M2: the iPhone app writes the same record with source 'ios' (ios/TradeOff/Model/DecisionRecord.swift)
  tc('iOS: Wait 24 hours, decided before the AI answered', 'ALLOW', { data: { ...saved, route: 'pending', validated: false, intent: null, impulseLevel: 'medium', source: 'ios' } }),
  tc('iOS: Buy anyway, verified on-device answer', 'ALLOW', { data: { ...continued, route: 'on-device', validated: true, intent: null, impulseLevel: 'low', source: 'ios' } }),
  tc('iOS: no goal to compare with', 'ALLOW', { data: { ...continued, goalId: null, goalName: null, daysDelayed: null, percentOfRemaining: null, route: 'pending', validated: false, intent: null, impulseLevel: null, source: 'ios' } }),
  tc('iOS: both routes failed (fallback)', 'ALLOW', { data: { ...saved, route: 'fallback', validated: false, intent: null, impulseLevel: 'high', source: 'ios' } }),
  tc('iOS: fallback can’t claim validated', 'DENY', { data: { ...saved, route: 'fallback', validated: true, source: 'ios' } }),
  tc('an unknown source', 'DENY', { data: { ...continued, source: 'android' } }),
  tc('a source that is not text', 'DENY', { data: { ...continued, source: true } }),
  tc('the source can’t be added later', 'DENY', { method: 'update', before: earlier, data: { ...earlier, confirmed: true, confirmedAt: NOW, source: 'ios' } }),
  tc('an iOS decision is confirmed like any other', 'ALLOW', { method: 'update', before: { ...earlier, source: 'ios' }, data: { ...earlier, source: 'ios', confirmed: true, confirmedAt: NOW } }),
  // the one update: confirmed + confirmedAt, once
  tc('confirm a continued decision (true)', 'ALLOW', { method: 'update', before: earlier, data: { ...earlier, confirmed: true, confirmedAt: NOW } }),
  tc('confirm a continued decision (false)', 'ALLOW', { method: 'update', before: earlier, data: { ...earlier, confirmed: false, confirmedAt: NOW } }),
  tc('confirm twice', 'DENY', { method: 'update', before: confirmedTrue, data: { ...confirmedTrue, confirmed: false, confirmedAt: NOW } }),
  tc('confirm without confirmedAt', 'DENY', { method: 'update', before: earlier, data: { ...earlier, confirmed: true } }),
  tc('confirmedAt without confirmed', 'DENY', { method: 'update', before: earlier, data: { ...earlier, confirmedAt: NOW } }),
  tc('confirmedAt not server time', 'DENY', { method: 'update', before: earlier, data: { ...earlier, confirmed: true, confirmedAt: at(-H) } }),
  tc('confirmed not a bool', 'DENY', { method: 'update', before: earlier, data: { ...earlier, confirmed: 'yes', confirmedAt: NOW } }),
  tc('confirm and change the amount', 'DENY', { method: 'update', before: earlier, data: { ...earlier, amount: 1, confirmed: true, confirmedAt: NOW } }),
  tc('confirm and add another field', 'DENY', { method: 'update', before: earlier, data: { ...earlier, confirmed: true, confirmedAt: NOW, orderNumber: '1001' } }),
  tc('confirm a saved decision', 'DENY', { method: 'update', before: { ...saved, createdAt: at(-2 * H) }, data: { ...saved, createdAt: at(-2 * H), confirmed: true, confirmedAt: NOW } }),
  tc('confirm an old bought decision', 'DENY', { method: 'update', before: { ...bought, createdAt: at(-2 * H) }, data: { ...bought, createdAt: at(-2 * H), confirmed: true, confirmedAt: NOW } }),
  tc('confirm true after more than a day', 'DENY', { method: 'update', before: { ...continued, createdAt: at(-26 * H) }, data: { ...continued, createdAt: at(-26 * H), confirmed: true, confirmedAt: NOW } }),
  tc('confirm false after more than a day', 'ALLOW', { method: 'update', before: { ...continued, createdAt: at(-26 * H) }, data: { ...continued, createdAt: at(-26 * H), confirmed: false, confirmedAt: NOW } }),
  tc('another user confirms', 'DENY', { uid: 'u2', method: 'update', before: earlier, data: { ...earlier, confirmed: true, confirmedAt: NOW } }),
  tc('signed out confirms', 'DENY', { uid: null, method: 'update', before: earlier, data: { ...earlier, confirmed: true, confirmedAt: NOW } }),
  tc('other updates still denied', 'DENY', { method: 'update', before: earlier, data: { ...earlier, itemName: 'x' } }),
  // reading, deleting, other collections (regression)
  tc('owner reads a bought (old) decision', 'ALLOW', { method: 'get', before: bought }),
  tc('owner lists decisions', 'ALLOW', { method: 'list' }),
  tc('owner deletes a decision', 'ALLOW', { method: 'delete', before: continued }),
  tc('other user reads', 'DENY', { uid: 'u2', method: 'get', before: continued }),
  tc('owner sets tone', 'ALLOW', { doc: true, method: 'update', before: {}, data: { tone: 'tough' } }),
  // I4b: Coach rules on users/{uid}
  tc('rules: one of each type', 'ALLOW', { doc: true, method: 'update', before: { tone: 'direct' }, data: { tone: 'direct', rules: [
    { id: 'r1', type: 'night_pause', enabled: true, seconds: 30, startHour: 23, endHour: 4 },
    { id: 'r2', type: 'ad_pause', enabled: false, seconds: 20 },
    { id: 'r3', type: 'site_cooldown', enabled: true, seconds: 15, store: 'allbirds.com', weekdaysOnly: true },
    { id: 'r4', type: 'daily_cap', enabled: true, seconds: 20, amount: 100 },
  ] } }),
  tc('rules: empty list (all removed)', 'ALLOW', { doc: true, method: 'update', before: {}, data: { rules: [] } }),
  tc('rules: created with the user doc', 'ALLOW', { doc: true, method: 'create', data: { rules: [{ id: 'r2', type: 'ad_pause', enabled: true, seconds: 10 }] } }),
  tc('rules: unknown type', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'block_checkout', enabled: true, seconds: 30 }] } }),
  tc('rules: too few seconds', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'ad_pause', enabled: true, seconds: 5 }] } }),
  tc('rules: too many seconds', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'ad_pause', enabled: true, seconds: 61 }] } }),
  tc('rules: seconds not whole', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'ad_pause', enabled: true, seconds: 20.5 }] } }),
  tc('rules: an extra field', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'ad_pause', enabled: true, seconds: 20, lockSave: true }] } }),
  tc('rules: hour out of range', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'night_pause', enabled: true, seconds: 30, startHour: 23, endHour: 24 }] } }),
  tc('rules: same start and end hour', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'night_pause', enabled: true, seconds: 30, startHour: 4, endHour: 4 }] } }),
  tc('rules: night pause missing an hour', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r1', type: 'night_pause', enabled: true, seconds: 30, startHour: 23 }] } }),
  tc('rules: empty store', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r3', type: 'site_cooldown', enabled: true, seconds: 15, store: '', weekdaysOnly: false }] } }),
  tc('rules: cap too high', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r4', type: 'daily_cap', enabled: true, seconds: 20, amount: 100001 }] } }),
  tc('rules: bad id', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [{ id: 'r 1', type: 'ad_pause', enabled: true, seconds: 20 }] } }),
  tc('rules: the 6th rule', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, type: 'ad_pause', enabled: true, seconds: 20 })) } }),
  tc('rules: a bad 5th rule', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: [...Array.from({ length: 4 }, (_, i) => ({ id: `r${i}`, type: 'ad_pause', enabled: true, seconds: 20 })), { id: 'r9', type: 'ad_pause', enabled: true, seconds: 99 }] } }),
  tc('rules: not a list', 'DENY', { doc: true, method: 'update', before: {}, data: { rules: { id: 'r1' } } }),
  tc('rules: another user', 'DENY', { uid: 'u2', doc: true, method: 'update', before: {}, data: { rules: [] } }),
  // I5: the agent's settings and the actions Apply can write
  tc('monthly savings from an agent card', 'ALLOW', { doc: true, method: 'update', before: { monthlySavings: 500 }, data: { monthlySavings: 700 } }),
  tc('monthly savings: zero or negative', 'DENY', { doc: true, method: 'update', before: {}, data: { monthlySavings: 0 } }),
  tc('monthly savings: not a number', 'DENY', { doc: true, method: 'update', before: {}, data: { monthlySavings: '700' } }),
  tc('cloud store names: on', 'ALLOW', { doc: true, method: 'update', before: {}, data: { agentCloudStores: true } }),
  tc('cloud store names: not a bool', 'DENY', { doc: true, method: 'update', before: {}, data: { agentCloudStores: 'yes' } }),
  tc('check-in reminder', 'ALLOW', { doc: true, method: 'update', before: {}, data: { checkin: { day: 'sunday', time: '18:30', enabled: true } } }),
  tc('check-in: bad day', 'DENY', { doc: true, method: 'update', before: {}, data: { checkin: { day: 'someday', time: '18:30', enabled: true } } }),
  tc('check-in: bad time', 'DENY', { doc: true, method: 'update', before: {}, data: { checkin: { day: 'sunday', time: '25:00', enabled: true } } }),
  tc('check-in: extra field', 'DENY', { doc: true, method: 'update', before: {}, data: { checkin: { day: 'sunday', time: '18:30', enabled: true, url: 'https://x' } } }),
  tc('check-in: missing enabled', 'DENY', { doc: true, method: 'update', before: {}, data: { checkin: { day: 'sunday', time: '18:30' } } }),
  tc('a goal from an agent card', 'ALLOW', { coll: 'goals', data: { goalName: 'Lisbon', goalType: 'trip', goalTarget: 1500, goalCurrent: 0, createdAt: NOW, updatedAt: NOW } }),
  tc('goal create still validated', 'ALLOW', { coll: 'goals', data: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 0, createdAt: NOW, updatedAt: NOW } }),
  tc('bad goal still denied', 'DENY', { coll: 'goals', data: { goalName: '', goalType: 'trip', goalTarget: 3000, goalCurrent: 0 } }),
  // Review fixes: only the fields the code writes on users/{uid}; goal timestamps are server times
  tc('user doc: every field the code writes', 'ALLOW', { doc: true, method: 'update', before: {}, data: {
    tone: 'gentle', monthlySavings: 600, agentCloudStores: false, checkin: { day: 'monday', time: '08:00', enabled: true }, rules: [], updatedAt: NOW,
  } }),
  tc('user doc: created with updatedAt (server time)', 'ALLOW', { doc: true, method: 'create', data: { monthlySavings: 500, updatedAt: NOW } }),
  tc('user doc: an unknown field', 'DENY', { doc: true, method: 'update', before: {}, data: { tone: 'direct', isAdmin: true } }),
  tc('user doc: a large blob field', 'DENY', { doc: true, method: 'update', before: {}, data: { notes: 'x'.repeat(5000) } }),
  tc('user doc: updatedAt not server time', 'DENY', { doc: true, method: 'update', before: {}, data: { tone: 'direct', updatedAt: at(-H) } }),
  tc('user doc: updatedAt not a timestamp', 'DENY', { doc: true, method: 'update', before: {}, data: { tone: 'direct', updatedAt: 'yesterday' } }),
  tc('goal: createdAt not server time', 'DENY', { coll: 'goals', data: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 0, createdAt: at(-24 * H), updatedAt: NOW } }),
  tc('goal: timestamps as text', 'DENY', { coll: 'goals', data: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 0, createdAt: 'now', updatedAt: 'now' } }),
  tc('goal: missing timestamps', 'DENY', { coll: 'goals', data: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 0 } }),
  tc('goal: update keeps createdAt, new updatedAt', 'ALLOW', { coll: 'goals', method: 'update',
    before: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 0, createdAt: at(-24 * H), updatedAt: at(-24 * H) },
    data: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 100, createdAt: at(-24 * H), updatedAt: NOW } }),
  tc('goal: update that moves createdAt', 'DENY', { coll: 'goals', method: 'update',
    before: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 0, createdAt: at(-24 * H), updatedAt: at(-24 * H) },
    data: { goalName: 'Trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 100, createdAt: NOW, updatedAt: NOW } }),
  // Onboarding flags on users/{uid}
  tc('onboarding: setup done and checklist dismissed', 'ALLOW', { doc: true, method: 'update', before: {}, data: { setupDone: true, checklistDismissed: true, updatedAt: NOW } }),
  tc('onboarding: setupDone not a bool', 'DENY', { doc: true, method: 'update', before: {}, data: { setupDone: 'yes' } }),
  tc('theme: light', 'ALLOW', { doc: true, method: 'update', before: {}, data: { theme: 'light', updatedAt: NOW } }),
  tc('theme: system', 'ALLOW', { doc: true, method: 'update', before: { theme: 'dark' }, data: { theme: 'system', updatedAt: NOW } }),
  tc('theme: dark, with the other settings', 'ALLOW', { doc: true, method: 'update', before: {}, data: { theme: 'dark', tone: 'gentle', monthlySavings: 600, updatedAt: NOW } }),
  tc('theme: an unknown value', 'DENY', { doc: true, method: 'update', before: {}, data: { theme: 'sepia' } }),
  tc('theme: not a string', 'DENY', { doc: true, method: 'update', before: {}, data: { theme: true } }),
  tc('theme: someone else', 'DENY', { uid: 'u2', doc: true, method: 'update', before: {}, data: { theme: 'light' } }),
  // Sample data: kept apart, created and deleted only
  tc('sample decision (a week ago)', 'ALLOW', { coll: 'sampleDecisions', data: { ...sampleDecision } }),
  tc('sample decision, confirmed purchase', 'ALLOW', { coll: 'sampleDecisions', data: { ...sampleDecision, decision: 'continued', confirmed: true, revisitAfter: undefined } }),
  tc('sample decision without the sample flag', 'DENY', { coll: 'sampleDecisions', data: { ...sampleDecision, sample: false } }),
  tc('sample decision in the future', 'DENY', { coll: 'sampleDecisions', data: { ...sampleDecision, createdAt: at(2 * H) } }),
  tc('sample decision more than 400 days old', 'DENY', { coll: 'sampleDecisions', data: { ...sampleDecision, createdAt: at(-401 * 24 * H) } }),
  tc('sample decision with an extra field', 'DENY', { coll: 'sampleDecisions', data: { ...sampleDecision, impulseScore: 80 } }),
  tc('sample decision: confirmed on a wait', 'DENY', { coll: 'sampleDecisions', data: { ...sampleDecision, confirmed: true } }),
  tc('sample decision can’t be updated', 'DENY', { coll: 'sampleDecisions', method: 'update', before: sampleDecision, data: { ...sampleDecision, amount: 1 } }),
  tc('sample decision: another user', 'DENY', { uid: 'u2', coll: 'sampleDecisions', data: sampleDecision }),
  tc('sample decision: owner deletes', 'ALLOW', { coll: 'sampleDecisions', method: 'delete', before: sampleDecision }),
  tc('sample goal', 'ALLOW', { coll: 'sampleGoals', data: { goalName: 'Lisbon trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 1350, createdAt: NOW, updatedAt: NOW } }),
  tc('sample goal without timestamps', 'DENY', { coll: 'sampleGoals', data: { goalName: 'Lisbon trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 1350 } }),
  tc('sample settings', 'ALLOW', { coll: 'sampleSettings', docId: 'main', data: { rules: [{ id: 'sample-night', type: 'night_pause', enabled: true, seconds: 30, startHour: 23, endHour: 4 }], monthlySavings: 600, createdAt: NOW } }),
  tc('sample settings: another doc id', 'DENY', { coll: 'sampleSettings', docId: 'other', data: { rules: [], monthlySavings: 600, createdAt: NOW } }),
  tc('sample settings: a bad rule', 'DENY', { coll: 'sampleSettings', docId: 'main', data: { rules: [{ id: 'x', type: 'block_checkout', enabled: true, seconds: 30 }], monthlySavings: 600, createdAt: NOW } }),
];

const res = await fetch(`https://firebaserules.googleapis.com/v1/projects/${PROJECT}:test`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ source, testSuite: { testCases: cases.map((c) => c.tc) } }),
});
const json = await res.json();
if (!res.ok || json.issues?.length) {
  console.log(res.status === 401 ? 'The Firebase CLI token expired: run any `npx firebase-tools` command, then try again.' : JSON.stringify(json, null, 2).slice(0, 3000));
}
let fails = 0;
(json.testResults ?? []).forEach((r, i) => {
  const ok = r.state === 'SUCCESS';
  if (!ok) fails += 1;
  console.log(ok ? 'PASS' : 'FAIL', cases[i].name, ok ? '' : JSON.stringify(r.debugMessages ?? r.errorPosition ?? r).slice(0, 300));
});
console.log(`${(json.testResults ?? []).length - fails}/${cases.length} rules cases passed`);
process.exit(fails || !json.testResults ? 1 : 0);
