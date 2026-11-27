import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkAnswer, parseStep, runAgentLoop } from './agent.js';
import { cloudView, runTool, validateToolCall } from './agentTools.js';

const NOW = new Date(2026, 10, 25, 20, 0); // Wednesday
const at = (day, hour = 12) => new Date(2026, 10, day, hour, 0);
const records = [
  { decision: 'continued', confirmed: true, amount: 98, store: 'allbirds.com', itemName: "Men's Tree Runner", intent: 'fomo', impulseLevel: 'high', route: 'on-device', createdAt: at(24, 23) },
  { decision: 'saved', amount: 249.99, store: 'Northwind Supply (demo)', itemName: 'Aurora Wireless Earbuds', intent: 'boredom', impulseLevel: 'medium', route: 'cloud', createdAt: at(23, 22) },
  { decision: 'continued', amount: 30, store: 'allbirds.com', itemName: 'Wool socks', impulseLevel: 'high', route: 'on-device', createdAt: at(25, 1) },
];
const data = () => ({
  records,
  goals: [{ id: 'g1', goalName: 'Stocks', goalType: 'investment', goalTarget: 5000, goalCurrent: 1200 }],
  rules: [{ id: 'r1', type: 'site_cooldown', enabled: true, seconds: 20, store: 'allbirds.com', weekdaysOnly: true }],
  monthlySavings: 600,
  checkin: null,
  now: NOW,
});

/** A stand-in model: plays the given moves in order. */
const script = (moves) => {
  const seen = [];
  const step = async (feedback) => {
    // What the cloud route sends back: functionResponse { name, response }, never the arguments.
    if (feedback) seen.push(...feedback.map((f) => ({ name: f.name, result: f.result })));
    return moves.shift() ?? { answer: 'Done.' };
  };
  return { step, seen };
};

describe('agent tools: arguments are validated', () => {
  it('accepts valid calls and returns clean copies with defaults', () => {
    assert.deepEqual(validateToolCall('get_stats', { period: 'month' }), { ok: true, args: { period: 'month' } });
    assert.deepEqual(validateToolCall('list_decisions', { hourBand: 'night' }), { ok: true, args: { hourBand: 'night', period: 'month', limit: 10 } });
    assert.deepEqual(validateToolCall('propose_rule', { type: 'night_pause', params: { seconds: 30, startHour: 23, endHour: 4 } }), {
      ok: true,
      args: { type: 'night_pause', seconds: 30, startHour: 23, endHour: 4 },
    });
    assert.deepEqual(validateToolCall('propose_goal', { name: 'Trip <b>to</b> Lisbon', type: 'trip', target: 1500 }), { ok: true, args: { name: 'Trip bto/b Lisbon', type: 'trip', target: 1500 } });
    assert.deepEqual(validateToolCall('propose_checkin', { day: 'sunday', time: '18:30' }), { ok: true, args: { day: 'sunday', time: '18:30' } });
  });

  it('refuses unknown tools, unknown or extra arguments, and out-of-range values', () => {
    for (const [name, args] of [
      ['delete_goal', {}],
      ['get_stats', { period: 'year' }],
      ['get_stats', { period: 'week', uid: 'x' }],
      ['list_decisions', { limit: 50 }],
      ['list_decisions', { decision: 'returned' }],
      ['get_goals', { all: true }],
      ['propose_rule', { type: 'block_checkout', params: {} }],
      ['propose_rule', { type: 'ad_pause', params: { seconds: 600 } }],
      ['propose_monthly_savings', { amount: -5 }],
      ['propose_monthly_savings', { amount: '500' }],
      ['propose_goal', { name: '', type: 'trip', target: 10 }],
      ['propose_goal', { name: 'X', type: 'car', target: 10 }],
      ['propose_checkin', { day: 'someday', time: '18:30' }],
      ['propose_checkin', { day: 'monday', time: '25:00' }],
      ['get_stats', 'month'],
    ]) {
      assert.equal(validateToolCall(name, args).ok, false, `${name} ${JSON.stringify(args)}`);
    }
  });

  it('a store pause can only name one of the user’s stores', () => {
    const v = validateToolCall('propose_rule', { type: 'site_cooldown', params: { seconds: 20, store: 'evil.example', weekdaysOnly: false } });
    assert.equal(v.ok, true);
    assert.match(runTool('propose_rule', v.args, data()).error, /one of the user’s stores/);
  });
});

describe('no write without Apply', () => {
  it('a run that proposes a rule, savings, a goal and a check-in changes nothing; it returns proposals', async () => {
    const d = data();
    const before = JSON.stringify(d);
    const { step } = script([
      { calls: [{ name: 'propose_rule', args: { type: 'night_pause', params: { seconds: 30, startHour: 23, endHour: 4 } } }] },
      { calls: [{ name: 'propose_monthly_savings', args: { amount: 700 } }, { name: 'propose_goal', args: { name: 'Lisbon', type: 'trip', target: 1500 } }] },
      { answer: 'Here are two ideas you can apply if you like.' },
    ]);
    const out = await runAgentLoop({ step, data: d, route: 'on-device' });
    assert.equal(JSON.stringify(d), before, 'the data is untouched');
    assert.deepEqual(out.proposals, [
      { kind: 'rule', rule: { type: 'night_pause', seconds: 30, startHour: 23, endHour: 4 } },
      { kind: 'monthly_savings', amount: 700 },
    ], 'at most 2 cards per answer');
  });

  it('the tools module has no way to write: no Firestore, no settings writers', async () => {
    const { readFileSync } = await import('node:fs');
    for (const f of ['./agentTools.js', './agent.js']) {
      const code = readFileSync(new URL(f, import.meta.url), 'utf8');
      assert.ok(!/firebase|setDoc|addDoc|updateDoc|saveRules|saveMonthlySavings|createGoal|saveCheckin/.test(code), f);
    }
  });
});

describe('the number check: every number must come from a tool result', () => {
  it('an answer using only the tool’s numbers is kept', async () => {
    const { step } = script([{ calls: [{ name: 'get_stats', args: { period: 'week' } }] }, { answer: 'This week you snoozed $249.99 across 1 save, and 2 of your checkouts were Ignore & Buy.' }]);
    const out = await runAgentLoop({ step, data: data(), route: 'on-device' });
    assert.equal(out.validated, true, out.reason);
    assert.match(out.text, /\$249\.99/);
  });

  it('an invented number: the tool results are shown plainly instead', async () => {
    const { step } = script([{ calls: [{ name: 'get_stats', args: { period: 'week' } }] }, { answer: 'You spent $412 at night this week, about 70% of your budget.' }]);
    const out = await runAgentLoop({ step, data: data(), route: 'on-device' });
    assert.equal(out.validated, false);
    assert.match(out.reason, /isn't in the stats/);
    assert.match(out.text, /^This week: 3 checkouts paused, \$249\.99 snoozed across 1 save,/);
  });

  it('numbers with no tool call at all are refused; shaming is refused', () => {
    assert.equal(checkAnswer('You bought 12 things this month.', []).ok, false);
    assert.equal(checkAnswer('Nice and steady.', []).ok, true);
    assert.equal(checkAnswer('You failed again.', []).ok, false);
  });
});

describe('the cloud gets totals, counts and labels only', () => {
  const run = async (showStores) => {
    const { step, seen } = script([
      { calls: [{ name: 'get_stats', args: { period: 'month' } }, { name: 'list_decisions', args: { period: 'month' } }] },
      { calls: [{ name: 'get_rules', args: {} }, { name: 'propose_rule', args: { type: 'site_cooldown', params: { seconds: 20, store: 'allbirds.com', weekdaysOnly: true } } }] },
      { answer: 'ok' },
    ]);
    const out = await runAgentLoop({ step, data: data(), route: 'cloud', showStores });
    return { sent: JSON.stringify(seen), out };
  };

  it('by default: no store names, item names, dates or days in anything sent', async () => {
    const { sent, out } = await run(false);
    for (const secret of ['allbirds', 'Northwind', 'Tree Runner', 'Earbuds', 'Wool socks', 'Nov 24', 'Monday', 'Tuesday', 'Wednesday']) {
      assert.ok(!sent.includes(secret), secret);
    }
    assert.match(sent, /"count":3/);
    assert.match(sent, /"Your store pause"/);
    // The card shown to the user still has the real store (it never left the device).
    assert.equal(out.proposals[0].rule.store, 'allbirds.com');
  });

  it('with "Let the cloud coach see store names": store names, but still no item names, dates or days', async () => {
    const { sent } = await run(true);
    assert.ok(sent.includes('allbirds.com'));
    for (const secret of ['Tree Runner', 'Earbuds', 'Wool socks', 'Nov 24', 'Monday']) assert.ok(!sent.includes(secret), secret);
  });

  it('on the device, Nano sees the full results (store and item names)', async () => {
    const full = runTool('list_decisions', { period: 'month', limit: 10 }, data());
    assert.ok(JSON.stringify(full).includes('Tree Runner'));
    assert.ok(!JSON.stringify(cloudView('list_decisions', full)).includes('Tree Runner'));
  });
});

describe('reading Gemini Nano’s steps (structured output)', () => {
  it('a tool call, an answer, and anything unreadable', () => {
    assert.deepEqual(parseStep('{"kind":"tool","tool":"get_stats","args":"{\\"period\\":\\"week\\"}","answer":""}'), { calls: [{ name: 'get_stats', args: { period: 'week' } }] });
    assert.deepEqual(parseStep('{"kind":"answer","tool":"none","args":"{}","answer":"All good."}'), { answer: 'All good.' });
    assert.equal(parseStep('not json'), null);
    assert.equal(parseStep('{"kind":"tool","tool":"rm_rf","args":"{}","answer":""}'), null);
  });

  it('too many tool calls without an answer: the results are shown plainly', async () => {
    const forever = async () => ({ calls: [{ name: 'get_goals', args: {} }] });
    const out = await runAgentLoop({ step: forever, data: data(), route: 'on-device', maxCalls: 3 });
    assert.equal(out.calls.length, 3);
    assert.equal(out.validated, false);
    assert.match(out.text, /Stocks: \$1,200\.00 of \$5,000\.00 saved\./);
  });
});
