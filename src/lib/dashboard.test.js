import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { STATUS_FILTERS, filterDecisions } from './activityFilters.js';
import { decisionStatus } from './decisionStatus.js';
import { EXTENSION_ID, parsePingReply, pingExtension, watchExtension } from './extensionLink.js';
import { checklistState, needsSetup } from './onboarding.js';
import { routeFor } from './router.js';
import { goalRunway } from './runway.js';
import { SAMPLE_GOALS, SAMPLE_RULES, makeSampleData, totalsFromRecords } from './sampleData.js';
import { parseRules } from './coachRules.js';

const NOW = new Date(2026, 10, 28, 15, 0);

describe('the Home goal-runway line (computed in code)', () => {
  it('the unfinished goal closest to done, at the monthly savings', () => {
    const goals = [
      { id: 'a', goalName: 'Stocks', goalTarget: 2000, goalCurrent: 1300 },
      { id: 'b', goalName: 'House', goalTarget: 50000, goalCurrent: 1000 },
    ];
    assert.deepEqual(goalRunway(goals, 500), { text: 'Your Stocks goal is about 6 weeks away at $500 a month.', goalId: 'a' });
    assert.equal(goalRunway(goals, null).text, 'Your Stocks goal is about 6 weeks away at $500 a month (the default until you set yours).');
    assert.equal(goalRunway([{ id: 'c', goalName: 'Trip', goalTarget: 100, goalCurrent: 90 }], 600).text, 'Your Trip goal is 1 day away at $600 a month.');
    assert.equal(goalRunway([{ id: 'd', goalName: 'Car', goalTarget: 9000, goalCurrent: 0 }], 1000).text, 'Your Car goal is about 9.0 months away at $1,000 a month.');
  });

  it('no goals, or all funded', () => {
    assert.equal(goalRunway([{ id: 't', goalName: 'trip', goalTarget: 1200, goalCurrent: 600 }], 1200).text, 'Your trip goal is about 2 weeks away at $1,200 a month.');
    assert.equal(goalRunway([{ id: 'e', goalName: 'Emergency goal', goalTarget: 100, goalCurrent: 90 }], 600).text, 'Your Emergency goal is 1 day away at $600 a month.');
    assert.equal(goalRunway([], 500).text, 'Add a goal to see how far away it is.');
    assert.equal(goalRunway([{ goalName: 'Trip', goalTarget: 100, goalCurrent: 100 }], 500).text, 'Your Trip goal is fully funded.');
    assert.equal(goalRunway([{ goalName: 'A', goalTarget: 1, goalCurrent: 2 }, { goalName: 'B', goalTarget: 1, goalCurrent: 1 }], 500).text, 'All 2 of your goals are fully funded.');
  });
});

describe('sample data', () => {
  const data = makeSampleData(NOW);

  it('is the same for the same seed, realistic and made up', () => {
    assert.deepEqual(makeSampleData(NOW), data);
    assert.equal(data.decisions.length, 46);
    assert.ok(data.decisions.every((d) => d.createdAt <= NOW && NOW - d.createdAt < 44 * 86_400_000), 'the last 6 weeks, never in the future');
    assert.ok(data.decisions.every((d) => d.store.endsWith('.example')), 'invented stores only');
    assert.ok(data.decisions.every((d) => d.amount > 0 && d.amount < 500));
    const statuses = new Set(data.decisions.map((d) => decisionStatus(d, NOW.getTime())));
    for (const s of ['saved', 'bought', 'didnt-buy']) assert.ok(statuses.has(s), `has ${s}`);
    const saved = data.decisions.filter((d) => d.decision === 'saved').length / data.decisions.length;
    assert.ok(saved > 0.25 && saved < 0.6, `about 40% waits (${saved})`);
    const late = data.decisions.filter((d) => d.createdAt.getHours() >= 21 || d.createdAt.getHours() < 4).length;
    assert.ok(late >= 10, 'more checkouts late in the evening and at night');
  });

  it('only the fields the Firestore rules allow, with the right combinations', () => {
    const allowed = ['id', 'decision', 'amount', 'goalId', 'goalName', 'store', 'itemName', 'route', 'validated', 'daysDelayed', 'percentOfRemaining', 'createdAt', 'revisitAfter', 'intent', 'impulseLevel', 'confirmed'];
    for (const d of data.decisions) {
      assert.deepEqual(Object.keys(d).filter((k) => !allowed.includes(k)), []);
      if ('confirmed' in d) assert.equal(d.decision, 'continued');
      if ('revisitAfter' in d) assert.equal(d.decision, 'saved');
      assert.ok(SAMPLE_GOALS.some((g) => g.id === d.goalId));
    }
    assert.equal(parseRules(SAMPLE_RULES).length, SAMPLE_RULES.length, 'the sample rules are valid rules');
  });

  it('all-time totals from records match the outcome of each decision', () => {
    const t = totalsFromRecords(data.decisions, NOW.getTime());
    const sum = (f) => Math.round(data.decisions.filter(f).reduce((s, d) => s + d.amount * 100, 0)) / 100;
    assert.equal(t.heldBack.count, data.decisions.filter((d) => d.decision === 'saved').length);
    assert.equal(t.heldBack.amount, sum((d) => d.decision === 'saved'));
    assert.equal(t.changedMind.amount, sum((d) => decisionStatus(d, NOW.getTime()) === 'didnt-buy'));
    assert.equal(t.wentAhead, t.bought + t.changedMind.count + t.waitingForOrder);
    assert.equal(t.decisions, 46);
    assert.deepEqual(totalsFromRecords([], NOW.getTime()).heldBack, { amount: 0, count: 0 });
  });
});

describe('the Get started checklist and the first-sign-in setup', () => {
  it('each step from the data; all done', () => {
    const none = checklistState({});
    assert.deepEqual(none.items.map((i) => [i.id, i.done]), [['goal', false], ['extension', false], ['checkout', false], ['ask', false]]);
    assert.equal(checklistState({ goals: [{}], extension: { installed: true, signedIn: false } }).doneCount, 1, 'installed but signed out is not done');
    assert.equal(checklistState({ goals: [{}], extension: { installed: true, signedIn: true }, realDecisions: 1, asked: true }).allDone, true);
  });

  it('setup shows once data has loaded, for a new account, until finished or skipped', () => {
    assert.equal(needsSetup({ settingsLoading: false, goalsLoading: false, setupDone: false, goals: [] }), true);
    assert.equal(needsSetup({ settingsLoading: true, goalsLoading: false, setupDone: false, goals: [] }), false);
    assert.equal(needsSetup({ settingsLoading: false, goalsLoading: false, setupDone: true, goals: [] }), false);
    assert.equal(needsSetup({ settingsLoading: false, goalsLoading: false, setupDone: false, goals: [{}] }), false, 'existing users with goals skip it');
  });
});

describe('extension detection (externally_connectable ping)', () => {
  it('only the expected reply counts as installed', () => {
    assert.deepEqual(parsePingReply({ ok: true, result: { installed: true, version: '0.1.0', signedIn: true } }), { installed: true, version: '0.1.0', signedIn: true });
    assert.deepEqual(parsePingReply({ ok: true, result: { installed: true } }), { installed: true, version: null, signedIn: null });
    for (const r of [undefined, null, { ok: false }, { ok: true, result: { installed: 'yes' } }]) assert.deepEqual(parsePingReply(r), { installed: false });
  });

  it('sends one bare ping to TradeOff’s fixed id; no chrome.runtime, an error or silence mean missing', async () => {
    const sent = [];
    const runtime = { sendMessage: (id, msg, cb) => (sent.push([id, msg]), cb({ ok: true, result: { installed: true, version: '0.1.0', signedIn: false } })) };
    assert.deepEqual(await pingExtension({ runtime }), { installed: true, version: '0.1.0', signedIn: false });
    assert.deepEqual(sent, [[EXTENSION_ID, { type: 'tradeoff:ping' }]]);
    assert.deepEqual(await pingExtension({ runtime: undefined }), { installed: false });
    assert.deepEqual(await pingExtension({ runtime: { sendMessage: () => { throw new Error('x'); } } }), { installed: false });
    assert.deepEqual(await pingExtension({ runtime: { sendMessage: () => {} }, timeoutMs: 10 }), { installed: false });
    assert.deepEqual(await pingExtension({ runtime: { lastError: { message: 'no' }, sendMessage: (id, m, cb) => cb(undefined) } }), { installed: false });
  });
});

describe('Activity filters and routes', () => {
  const items = makeSampleData(NOW).decisions;
  it('filters by outcome (the glossary), store, tag and period', () => {
    const count = (o) => filterDecisions(items, { ...o, now: NOW.getTime() }).length;
    assert.equal(count({}), items.length);
    assert.equal(count({ status: 'waiting' }) + count({ status: 'went-ahead' }), items.length);
    assert.equal(count({ status: 'went-ahead' }), count({ status: 'bought' }) + count({ status: 'changed' }) + items.filter((d) => decisionStatus(d, NOW.getTime()) === 'continued').length);
    const store = items[0].store;
    assert.ok(filterDecisions(items, { store, now: NOW.getTime() }).every((d) => d.store === store));
    assert.ok(count({ period: 'week' }) < count({ period: 'month' }) || count({ period: 'month' }) <= items.length);
    assert.ok(filterDecisions(items, { intent: 'fomo', now: NOW.getTime() }).every((d) => d.intent === 'fomo'));
    assert.deepEqual(STATUS_FILTERS.map((f) => f.label), ['All', 'Waiting', 'Went ahead', 'Bought', 'Changed your mind']);
  });

  it('client-side routes; unknown paths go Home', () => {
    assert.equal(routeFor('/activity'), '/activity');
    assert.equal(routeFor('/goals/'), '/goals');
    assert.equal(routeFor('/how-it-works?x=1'), '/how-it-works');
    assert.equal(routeFor('/welcome'), '/welcome');
    assert.equal(routeFor('/nope'), '/');
  });
});

describe('watching the extension: installed at once, the sign-in state retried for up to 10 s', () => {
  const run = (replies, { retryForMs = 10_000, step = 1000 } = {}) =>
    new Promise((resolve) => {
      const updates = [];
      let clock = 0;
      let i = 0;
      const ping = async () => {
        const r = replies[Math.min(i, replies.length - 1)];
        i += 1;
        clock += step;
        return r;
      };
      watchExtension((u) => updates.push(u), { ping, retryMs: 1, retryForMs, now: () => clock });
      setTimeout(() => resolve({ updates, pings: i }), 120);
    });
  const installed = (signedIn) => ({ installed: true, version: '0.1.0', signedIn });

  it('cold start: "checking" first, never "not installed", then the sign-in state when it comes', async () => {
    const { updates, pings } = await run([installed(null), installed(null), installed(false)]);
    assert.equal(updates[0].status, 'checking');
    assert.ok(updates.slice(1).every((u) => u.installed), 'never reported as not installed');
    assert.deepEqual(updates.slice(1).map((u) => [u.signedIn, u.signInCheck]), [[null, 'checking'], [null, 'checking'], [false, 'done']]);
    assert.equal(pings, 3, 'stops asking once it knows');
  });

  it('gives up on the sign-in state after 10 s (still installed)', async () => {
    const { updates, pings } = await run([installed(null)], { retryForMs: 10_000, step: 1000 });
    assert.equal(pings, 10, 'about one ping a second for 10 s');
    assert.deepEqual([updates.at(-1).installed, updates.at(-1).signedIn, updates.at(-1).signInCheck], [true, null, 'done']);
  });

  it('no extension: one answer, no retries; stop() halts the retries', async () => {
    const missing = await run([{ installed: false }]);
    assert.equal(missing.pings, 1);
    assert.deepEqual([missing.updates.at(-1).status, missing.updates.at(-1).installed], ['done', false]);
    const updates = [];
    let pings = 0;
    const stop = watchExtension((u) => updates.push(u), { ping: async () => (pings++, installed(null)), retryMs: 5 });
    await new Promise((r) => setTimeout(r, 8));
    stop();
    const after = pings;
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(pings, after);
  });
});
