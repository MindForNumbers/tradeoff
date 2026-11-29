import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CHECKIN_QUESTION,
  CODE_ADVICE,
  STEP_SCHEMA,
  buildComposePrompt,
  buildStepPrompt,
  checkAdvice,
  checkAnswer,
  checkPremise,
  clarifyGoal,
  contradictsFacts,
  finishCompose,
  goalCalledAStore,
  parseCompose,
  parseStep,
  planCompose,
  premiseFact,
  runAgentLoop,
  storeNamesOf,
  withGoalCard,
} from './agent.js';
import { budgetFacts, cloudView, formatDuration, goalFacts, runTool, suggestExtra, validateToolCall } from './agentTools.js';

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
    assert.deepEqual(out.proposals, [{ kind: 'rule', rule: { type: 'night_pause', seconds: 30, startHour: 23, endHour: 4 } }], 'at most 1 card per answer');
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
    const { step } = script([{ calls: [{ name: 'get_stats', args: { period: 'week' } }] }, { answer: 'This week TradeOff paused 3 checkouts: you snoozed 1 worth $249.99 and spent $98.00 on 1 confirmed purchase.' }]);
    const out = await runAgentLoop({ step, data: data(), route: 'on-device' });
    assert.equal(out.validated, true, out.reason);
    assert.match(out.text, /\$249\.99/);
  });

  it('an invented number: the tool results are shown plainly instead', async () => {
    const { step } = script([{ calls: [{ name: 'get_stats', args: { period: 'week' } }] }, { answer: 'You spent $412 at night this week, about 70% of your budget.' }]);
    const out = await runAgentLoop({ step, data: data(), route: 'on-device' });
    assert.equal(out.validated, false);
    assert.match(out.reason, /isn't in the stats/);
    assert.equal(out.text, 'TradeOff paused 3 checkouts this week. You spent $98.00 on 1 confirmed purchase. 1 checkout worth $30.00 went ahead without a confirmed order. You held back $249.99 by waiting on 1 checkout.');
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
    assert.match(sent, /"checkoutsPaused":3/);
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
    assert.deepEqual(parseStep('{"kind":"tool","tool":"get_stats","period":"week","answer":""}'), { calls: [{ name: 'get_stats', args: { period: 'week' } }] });
    assert.deepEqual(parseStep('{"kind":"tool","tool":"propose_rule","ruleType":"night_pause","seconds":30,"startHour":23,"endHour":4,"period":"week","answer":""}'), {
      calls: [{ name: 'propose_rule', args: { type: 'night_pause', params: { seconds: 30, startHour: 23, endHour: 4 } } }],
    }, 'a flat step: only the fields that tool takes');
    assert.deepEqual(parseStep('{"kind":"tool","tool":"propose_goal","goalName":"Lisbon","goalType":"trip","target":1500,"answer":""}'), { calls: [{ name: 'propose_goal', args: { name: 'Lisbon', type: 'trip', target: 1500 } }] });
    assert.deepEqual(parseStep('{"kind":"tool","tool":"get_stats","args":"{\\"period\\":\\"week\\"}","answer":""}'), { calls: [{ name: 'get_stats', args: { period: 'week' } }] }, 'the earlier format still reads');
    assert.deepEqual(parseStep('{"kind":"answer","tool":"none","args":"{}","answer":"All good."}'), { answer: 'All good.' });
    assert.equal(parseStep('not json'), null);
    assert.equal(parseStep('{"kind":"tool","tool":"rm_rf","args":"{}","answer":""}'), null);
  });

  it('too many tool calls without an answer: the results are shown plainly', async () => {
    let n = 0;
    const forever = async () => ({ calls: [{ name: 'list_decisions', args: { limit: (n += 1) } }] });
    const out = await runAgentLoop({ step: forever, data: data(), route: 'on-device', maxCalls: 3 });
    assert.equal(out.calls.length, 3);
    assert.equal(out.validated, false);
    assert.match(out.text, /^TradeOff paused 3 checkouts this month for these filters\./);
  });
});

describe('clear money facts: checkouts, spent (confirmed only), continued, saved', () => {
  // 23 Buy anyway checkouts, only 6 confirmed; 4 snoozed.
  const many = [
    ...Array.from({ length: 6 }, (_, i) => ({ decision: 'continued', confirmed: true, amount: 100, store: 'allbirds.com', itemName: 'A', createdAt: at(20 + (i % 5), 12) })),
    ...Array.from({ length: 17 }, (_, i) => ({ decision: 'continued', amount: 50, store: 'Northwind Supply (demo)', itemName: 'B', createdAt: at(20 + (i % 5), 13) })),
    ...Array.from({ length: 4 }, () => ({ decision: 'saved', amount: 249.99, store: 'Northwind Supply (demo)', itemName: 'C', createdAt: at(22, 14) })),
  ];
  const d = { ...data(), records: many };

  it('get_stats keeps them apart, in total and per store, with money as "$1,234.56"', () => {
    const r = runTool('get_stats', { period: 'month' }, d);
    assert.equal(r.checkoutsPaused, 27);
    assert.deepEqual(r.moneySpent, { amount: '$600.00', confirmedPurchases: 6 });
    assert.equal(r.wentAheadNoOrder.checkouts, 17);
    assert.equal(r.wentAheadNoOrder.amount, '$850.00');
    assert.deepEqual(r.moneyHeldBack, { amount: '$999.96', waitedCheckouts: 4 });
    assert.deepEqual(r.byStore[0], { store: 'Northwind Supply (demo)', checkoutsPaused: 21, moneySpent: '$0.00', confirmedPurchases: 0, moneyHeldBack: '$999.96', waitedCheckouts: 4, wentAheadNoOrder: '$850.00' });
  });

  it('on the device the results are shorter but use the same fields (6 confirmed purchases, not 23)', () => {
    const compact = runTool('get_stats', { period: 'month' }, d, { compact: true });
    assert.deepEqual(compact.moneySpent, { amount: '$600.00', confirmedPurchases: 6 });
    assert.ok(compact.byStore.length <= 3);
    assert.ok(runTool('list_decisions', { period: 'month', limit: 20 }, d, { compact: true }).checkouts.length <= 5);
  });

  it('the cloud gets the same fields, ranked instead of named', () => {
    const view = cloudView('get_stats', runTool('get_stats', { period: 'month' }, d));
    assert.deepEqual(view.moneySpent, { amount: '$600.00', confirmedPurchases: 6 });
    assert.deepEqual(Object.keys(view.byStore[0]).slice(0, 2), ['rank', 'checkoutsPaused']);
    assert.ok(!JSON.stringify(view).includes('allbirds'));
  });

  it('the number check accepts money as the tools write it', () => {
    assert.deepEqual(checkAnswer('You spent $10,999.56 on 6 confirmed purchases.', [{ moneySpent: { amount: '$10,999.56', confirmedPurchases: 6 } }]), { ok: true });
    assert.equal(checkAnswer('You spent $11,000 on 6 confirmed purchases.', [{ moneySpent: { amount: '$10,999.56', confirmedPurchases: 6 } }]).ok, false);
  });

  it('the instructions say what each word means', () => {
    const prompt = buildStepPrompt('Where did my money go this month?', []);
    assert.match(prompt, /Only confirmed purchases are "purchases" or money "spent"/);
    assert.match(prompt, /never call it spent/);
    assert.match(prompt, /Read-only tools .* never need permission: call them right away/);
  });
});

describe('goal questions get a concrete answer', () => {
  it('get_goals returns ready-made fact sentences, written in code with the right meaning', () => {
    const d = { ...data(), records: [{ decision: 'continued', confirmed: true, amount: 98, store: 's', createdAt: at(24) }, { decision: 'saved', amount: 40, store: 's', createdAt: at(24) }] };
    const g = runTool('get_goals', {}, d).goals[0];
    assert.deepEqual(g, {
      name: 'Stocks',
      stillNeeded: '$3,800.00',
      suggestedMonthlySavings: 650,
      facts: [
        'Stocks has $1,200.00 of $5,000.00, so it still needs $3,800.00.',
        "At $600.00 a month, that's about 6.3 months.",
        'Saving $50.00 more a month ($650.00) would get you there in about 5.8 months, about 2 weeks sooner.',
        "If this month's $98.00 in purchases had gone to Stocks, you'd reach it 5 days sooner.",
        'This month you held back $40.00 by waiting on 1 checkout instead of buying right away.',
      ],
    });
  });

  it('time in weeks under 3 months, one decimal month above; the extra amount must save 2+ weeks ($100 left out when it saves less)', () => {
    assert.equal(formatDuration(45), 'about 6 weeks');
    assert.equal(formatDuration(192.8), 'about 6.3 months');
    assert.equal(formatDuration(3), '3 days');
    // $1,500 at $600 a month: $100 more saves under 2 weeks, $150 more saves about 2.
    const lisbon = goalFacts({ goalName: 'Lisbon', goalTarget: 2400, goalCurrent: 900 }, { monthly: 600 });
    assert.deepEqual(lisbon.facts.slice(1, 3), ["At $600.00 a month, that's about 11 weeks.", 'Saving $150.00 more a month ($750.00) would get you there in about 9 weeks, about 2 weeks sooner.']);
    assert.equal(lisbon.suggestedMonthlySavings, 750);
    // Nearly there: no extra amount saves 2 weeks, so none is suggested.
    const near = goalFacts({ goalName: 'Bike', goalTarget: 1100, goalCurrent: 1000 }, { monthly: 600 });
    assert.equal(near.suggestedMonthlySavings, null);
    assert.ok(!near.facts.some((f) => /more a month/.test(f)));
    assert.equal(suggestExtra(3800, 600).extra, 50);
    assert.equal(suggestExtra(3800, 20), null, 'capped: never more than doubling the savings');
  });

  it('an answer that turns a fact around is refused, and the fact sentences are shown instead (with one card)', async () => {
    const d = { ...data(), records: [{ decision: 'continued', confirmed: true, amount: 1499.94, store: 's', createdAt: at(24) }] };
    const { step } = script([{ calls: [{ name: 'get_goals', args: {} }] }, { answer: 'You spent $1,499.94 this month, which brought you 39 days closer to your goal.' }]);
    const out = await runAgentLoop({ step, data: d, route: 'on-device', question: 'Help me reach my Stocks goal sooner.' });
    assert.equal(out.validated, false);
    assert.match(out.reason, /contradicts a fact/);
    assert.match(out.text, /^Stocks has \$1,200\.00 of \$5,000\.00, so it still needs \$3,800\.00\. At \$600\.00 a month/);
    assert.match(out.text, /If this month's \$1,499\.94 in purchases had gone to Stocks, you'd reach it about 11 weeks sooner\./);
    assert.deepEqual(out.proposals, [{ kind: 'monthly_savings', amount: 650 }]);
  });

  it('a faithful goal answer is kept, and ends with one card even if the model proposed none', async () => {
    const { step } = script([
      { calls: [{ name: 'get_goals', args: {} }] },
      { answer: "Stocks still needs $3,800.00, and at $600.00 a month that's about 6.3 months. Saving $50.00 more a month ($650.00) would get you there about 2 weeks sooner. You're making real progress." },
    ]);
    const out = await runAgentLoop({ step, data: data(), route: 'on-device', question: 'Help me reach my Stocks goal sooner.' });
    assert.equal(out.validated, true, out.reason);
    assert.deepEqual(out.proposals, [{ kind: 'monthly_savings', amount: 650 }]);
    assert.deepEqual(withGoalCard([], { question: 'Where did my money go?', calls: out.calls, data: data() }), [], 'not a goal question: no card added');
  });

  it('the same tool with the same arguments twice: the result is reused, and the model is asked to answer', async () => {
    const lasts = [];
    const moves = [{ calls: [{ name: 'get_goals', args: {} }] }, { calls: [{ name: 'get_goals', args: {} }] }, { answer: "Stocks still needs $3,800.00." }];
    const step = async (feedback, { last }) => {
      lasts.push(last);
      if (feedback?.[0]?.result?.note) assert.match(feedback[0].result.note, /already have this result/);
      return moves.shift();
    };
    const out = await runAgentLoop({ step, data: data(), route: 'on-device', question: 'Help me reach my Stocks goal sooner.' });
    assert.equal(out.calls.length, 1, 'get_goals ran once');
    assert.deepEqual(lasts, [false, false, true]);
    assert.equal(out.validated, true);
  });

  it('several goals, none named: asks which, with the goals as choices (no model); one goal or a named one: no question', () => {
    const goals = [{ goalName: 'Stocks' }, { goalName: 'Lisbon trip' }];
    assert.deepEqual(clarifyGoal('Help me reach my goal sooner.', goals), {
      text: 'Which goal should we look at?',
      choices: [{ label: 'Stocks', question: 'Help me reach my Stocks goal sooner.' }, { label: 'Lisbon trip', question: 'Help me reach my Lisbon trip goal sooner.' }],
    });
    assert.equal(clarifyGoal('Help me reach my Stocks goal sooner.', goals), null);
    assert.equal(clarifyGoal('Help me reach my goal sooner.', [goals[0]]), null);
    assert.equal(clarifyGoal('Where did my money go?', goals), null);
  });

  it('read-only tools never need permission: an answer that offers to look something up is refused', () => {
    assert.match(checkAnswer('You are doing well. Would you like me to review your recent checkout activity?', []).reason, /offered to look/);
  });

  it('the on-device prompt has few-shot examples of the steps, including a good goal answer', () => {
    const prompt = buildStepPrompt('Help me reach my Stocks goal sooner.', []);
    assert.match(prompt, /Example 2\. User: Help me reach my Trip goal sooner\.\n\{"kind":"tool","tool":"get_goals","answer":""\}/);
    assert.match(prompt, /"tool":"propose_monthly_savings","amount":600/);
    assert.ok(!/Example/.test(buildStepPrompt('x', [], { simple: true })), 'the simpler retry prompt is short');
    assert.equal(STEP_SCHEMA.properties.args, undefined, 'no JSON inside a string any more');
  });
});

describe('money answers keep each count with its own amount', () => {
  const seen = [{ checkoutsPaused: 44, moneySpent: { amount: '$1,499.94', confirmedPurchases: 6 }, moneyHeldBack: { amount: '$5,638.71', waitedCheckouts: 18 }, wentAheadNoOrder: { amount: '$4,999.80', checkouts: 20 } }];

  it('"saving $5,638.71 by pausing 44 checkouts" is refused: that amount is the 18 snoozed checkouts', () => {
    assert.match(checkAnswer('You protected $5,638.71 by pausing 44 checkouts.', seen).reason, /count doesn't match its amount/);
    assert.match(checkAnswer('TradeOff paused 44 checkouts worth $5,638.71.', seen).reason, /count doesn't match/);
  });

  it('matched pairs are kept', () => {
    assert.deepEqual(checkAnswer('TradeOff paused 44 checkouts this month. You held back $5,638.71 by waiting on 18 checkouts and spent $1,499.94 on 6 confirmed purchases.', seen), { ok: true });
    assert.deepEqual(checkAnswer('You kept $5,638.71 by waiting on 18 checkouts.', seen), { ok: true });
  });

  it('turning a fact around is caught; hypotheticals are fine', () => {
    assert.equal(contradictsFacts('You spent $1,499.94 this month, which brought you 39 days closer to your goal.'), true);
    assert.equal(contradictsFacts('Your purchases helped you get ahead.'), true);
    assert.equal(contradictsFacts("If this month's $1,499.94 had gone to Stocks, you'd reach it 39 days sooner."), false);
    assert.equal(contradictsFacts('Saving $50.00 more a month would get you there about 2 weeks sooner.'), false);
  });
});

describe('stores are named as stores: never a goal, never the cloud\'s rank placeholder', () => {
  const goalNames = ['Lisbon trip', 'Emergency fund'];
  const storeNames = ['allbirds.com', 'amazon.com'];
  const waited = [{ moneyHeldBack: { amount: '$1,634.47', waitedCheckouts: 13 } }];

  it('a goal described as a store is refused (seen from the on-device model on iPhone)', () => {
    assert.equal(goalCalledAStore('You waited on 13 checkouts at the store Lisbon trip most.', { goalNames, storeNames }), 'Lisbon trip');
    assert.deepEqual(checkAnswer('You waited on 13 checkouts at the store Lisbon trip most.', waited, { goalNames, storeNames }), { ok: false, reason: 'it called a goal a store (Lisbon trip)' });
    assert.deepEqual(checkAnswer('You waited on 13 checkouts, most of them at allbirds.com, a store you like.', waited, { goalNames, storeNames }), { ok: true });
    assert.deepEqual(checkAnswer('Waiting more helps your Lisbon trip goal.', waited, { goalNames, storeNames }), { ok: true }, 'a goal named as a goal is fine');
    assert.equal(goalCalledAStore('Most checkouts were at the Trip shop.', { goalNames: ['Trip'], storeNames: ['Trip'] }), null, 'unless a store really has that name');
  });

  it('"rank N" (how the cloud sees a hidden store) is refused (seen from Gemini on iPhone)', () => {
    const ranked = [{ byStore: [{ rank: 4, waitedCheckouts: 3, moneyHeldBack: '$749.97' }] }];
    assert.deepEqual(checkAnswer('You wait on rank 4 most with $749.97 held back across 3 waited checkouts.', ranked), { ok: false, reason: 'it named a store by its rank' });
    assert.equal(checkAnswer('Your top store, rank #1, is busy.', [{ byStore: [{ rank: 1 }] }]).ok, false);
    assert.deepEqual(checkAnswer('You held back $749.97 by waiting on 3 checkouts.', ranked), { ok: true });
  });

  it('the tool loop uses both checks: the facts are shown instead', async () => {
    const goals = { ...data(), goals: [{ id: 'g2', goalName: 'Lisbon trip', goalType: 'trip', goalTarget: 3000, goalCurrent: 1200 }] };
    const onDevice = script([{ calls: [{ name: 'get_stats', args: { period: 'week' } }] }, { answer: 'You waited on 1 checkout at the store Lisbon trip.' }]);
    const a = await runAgentLoop({ step: onDevice.step, data: goals, route: 'on-device' });
    assert.equal(a.validated, false);
    assert.equal(a.reason, 'it called a goal a store (Lisbon trip)');
    assert.match(a.text, /^TradeOff paused 3 checkouts this week\./);

    const cloud = script([{ calls: [{ name: 'get_stats', args: { period: 'week' } }] }, { answer: 'You wait on rank 1 most.' }]);
    const b = await runAgentLoop({ step: cloud.step, data: data(), route: 'cloud' });
    assert.equal(b.validated, false);
    assert.equal(b.reason, 'it named a store by its rank');
    assert.ok(!JSON.stringify(cloud.seen).includes('allbirds'), 'the cloud still saw ranks, not names');
  });
});

describe('money facts as sentences written in code', () => {
  it('get_stats starts with ready-made money sentences, counts matched to their amounts', () => {
    assert.deepEqual(runTool('get_stats', { period: 'week' }, data()).facts, [
      'TradeOff paused 3 checkouts this week.',
      'You spent $98.00 on 1 confirmed purchase.',
      '1 checkout worth $30.00 went ahead without a confirmed order.',
      'You held back $249.99 by waiting on 1 checkout.',
    ]);
  });

  it('an answer that writes a field name is replaced by the sentences', () => {
    const seen = [{ wentAheadNoOrder: { amount: '$4,999.80', checkouts: 20 } }];
    assert.match(checkAnswer('You also had $4,999.80 in wentAheadNoOrder across 20 checkouts.', seen).reason, /field name \(wentAheadNoOrder\)/);
  });
});

describe('natural period wording; refusals never loop', () => {
  it('"this month", "monthly", "last 30 days" are the month; "this week", "weekly", "last 7 days" the week; missing is the month', () => {
    for (const p of ['this month', 'monthly', 'current month', 'past month', 'last 30 days', 'Month']) assert.deepEqual(validateToolCall('get_stats', { period: p }), { ok: true, args: { period: 'month' } }, p);
    for (const p of ['this week', 'weekly', 'last 7 days']) assert.deepEqual(validateToolCall('get_stats', { period: p }), { ok: true, args: { period: 'week' } }, p);
    assert.deepEqual(validateToolCall('get_stats', {}), { ok: true, args: { period: 'month' } });
    assert.equal(validateToolCall('list_decisions', { period: 'all time' }).args.period, 'all');
    assert.equal(validateToolCall('get_stats', { period: 'year' }).ok, false);
  });

  it('after one refusal the model gets the exact allowed values; the same refusal again runs the defaults and asks for the answer', async () => {
    const told = [];
    const lasts = [];
    let calls = 0;
    const step = async (feedback, { last }) => {
      lasts.push(last);
      if (feedback) told.push(...feedback.map((f) => f.result));
      calls += 1;
      return calls <= 2 ? { calls: [{ name: 'get_stats', args: { period: 'year' } }] } : { answer: 'TradeOff paused 3 checkouts this month.' };
    };
    const out = await runAgentLoop({ step, data: data(), route: 'on-device' });
    assert.deepEqual(told[0].allowedValues, { period: ['week', 'month'] });
    assert.match(told[0].error, /period must be "week" or "month"/);
    assert.equal(told[1].period, 'this month', 'the second time, the defaults ran');
    assert.deepEqual(lasts, [false, false, true], 'and the model was asked to answer');
    assert.equal(out.validated, true, out.reason);
    assert.equal(out.calls.length, 1);
  });
});

describe('compose mode: code writes the facts; the model only picks fact IDs and writes the advice', () => {
  const month = { ...data(), records: [
    ...Array.from({ length: 6 }, (_, i) => ({ decision: 'continued', confirmed: true, amount: 249.99, store: 'Northwind Supply (demo)', intent: 'fomo', createdAt: at(10 + i, 9) })),
    ...Array.from({ length: 9 }, (_, i) => ({ decision: 'continued', amount: 249.99, store: 'Northwind Supply (demo)', createdAt: at(10 + i, 10) })),
    ...Array.from({ length: 18 }, (_, i) => ({ decision: 'saved', amount: 313.26, store: 'Northwind Supply (demo)', intent: 'boredom', createdAt: at(1 + i, 22) })),
    ...Array.from({ length: 17 }, (_, i) => ({ decision: 'saved', amount: 10, store: 'allbirds.com', createdAt: at(1 + i, 8) })),
  ] };
  const stores = storeNamesOf(month);

  it('money questions: the money facts, numbered, the first always shown', () => {
    const plan = planCompose('Where did my money go this month?', month);
    assert.equal(plan.kind, 'money');
    assert.deepEqual(plan.facts, [
      { id: 1, text: 'TradeOff paused 50 checkouts this month.', required: true },
      { id: 2, text: 'You spent $1,499.94 on 6 confirmed purchases.', required: false },
      { id: 3, text: '9 checkouts worth $2,249.91 went ahead without a confirmed order.', required: false },
      { id: 4, text: 'You held back $5,808.68 by waiting on 35 checkouts.', required: false },
      { id: 5, text: 'At Northwind Supply (demo), you spent $1,499.94 on 6 confirmed purchases.', required: false },
    ]);
    assert.deepEqual(plan.calls, [{ name: 'get_stats', args: { period: 'month' } }]);
    assert.equal(planCompose('How much did I spend this week?', month).calls[0].args.period, 'week');
  });

  it('spending questions in other words go to compose mode too', () => {
    for (const q of [
      'what am i spending my money on',
      'What am I spending on?',
      'Give me a spending breakdown',
      'Where’s my money going?'.replace('’', "'"),
      'wheres my money going',
      'Where is my money going this month?',
      'What do I buy most?',
      'What do I spend the most on?',
      'What have I been buying lately?',
      'Break down my spending',
      'Show me my purchases',
    ]) assert.equal(planCompose(q, month)?.kind, 'money', q);
  });

  it('per-store confirmed spending is a fact on the device; the cloud prompt leaves it out unless store names are allowed', () => {
    const plan = planCompose('what am i spending my money on', month);
    const storeFact = plan.facts.find((f) => f.text.startsWith('At Northwind'));
    assert.ok(storeFact, 'the per-store fact is there');
    assert.ok(buildComposePrompt('what am i spending my money on', plan).includes('Northwind Supply (demo)'), 'on the device: everything');
    assert.ok(!buildComposePrompt('what am i spending my money on', plan, { forCloud: true, stores }).includes('Northwind'), 'cloud, by default: no store names');
    assert.ok(buildComposePrompt('what am i spending my money on', plan, { forCloud: true, showStores: true, stores }).includes('Northwind Supply (demo)'));
  });

  it('every answer path gets the meaning checks: wrong count for an amount, continued called saved, paused called purchases', () => {
    const seen = [runTool('get_stats', { period: 'month' }, month, { compact: true })];
    const bad = [
      ['This month, TradeOff paused 50 checkouts, saving you $5,808.68.', /count doesn't match/],
      ['You held back $2,249.91 by not finishing 9 checkouts.', /saved/],
      ['You saved $2,249.91 this month.', /saved/],
      ['You made 50 purchases this month.', /paused checkouts purchases/],
      ['This month you bought 50 things.', /paused checkouts purchases/],
    ];
    for (const [text, why] of bad) {
      const check = checkAnswer(text, seen);
      assert.equal(check.ok, false, text);
      assert.match(check.reason, why, text);
    }
    for (const text of [
      'TradeOff paused 50 checkouts this month. You held back $5,808.68 by waiting on 35 checkouts.',
      '9 checkouts worth $2,249.91 went ahead without a confirmed order.',
      'You spent $1,499.94 on 6 confirmed purchases.',
    ]) assert.equal(checkAnswer(text, seen).ok, true, text);
  });

  it('the tool loop refuses the merged sentence and shows the facts instead', async () => {
    const { step } = script([{ calls: [{ name: 'get_stats', args: { period: 'month' } }] }, { answer: 'This month, TradeOff paused 50 checkouts, saving you $5,808.68.' }]);
    const out = await runAgentLoop({ step, data: month, route: 'on-device', question: 'How did I do?' });
    assert.equal(out.validated, false);
    assert.ok(!/saving you/.test(out.text));
  });

  it('the facts are printed verbatim and in their order, whatever order the model gives; then its advice', () => {
    const plan = planCompose('Where did my money go this month?', month);
    const out = finishCompose(plan, { factIds: [4, 2], advice: 'Snoozing gives you room to decide. Keep that habit going.' }, { stores });
    assert.equal(out.text, 'TradeOff paused 50 checkouts this month. You spent $1,499.94 on 6 confirmed purchases. You held back $5,808.68 by waiting on 35 checkouts. Snoozing gives you room to decide. Keep that habit going.');
    assert.equal(out.adviceFromModel, true);
  });

  it('the model can’t merge or rephrase facts any more: the merged sentence from the test is just advice, and it has a number, so the code’s line is used', () => {
    const plan = planCompose('Where did my money go this month?', month);
    const out = finishCompose(plan, { factIds: [1, 4], advice: 'TradeOff paused 50 checkouts this month, saving you $5,638.71.' }, { stores });
    assert.equal(out.adviceFromModel, false);
    assert.match(out.reason, /number or an amount/);
    assert.equal(out.text, `TradeOff paused 50 checkouts this month. You held back $5,808.68 by waiting on 35 checkouts. ${CODE_ADVICE.money}`);
  });

  it('advice is checked: no numbers or number words, no store names, no reason a chosen fact doesn’t name, no offers, no shaming, at most 2 sentences', () => {
    const chosen = [{ text: 'At night (9 pm–12 am), you tagged Boredom 18 times.' }];
    assert.equal(checkAdvice('A short pause at night could help you decide.', { stores, chosen }), null);
    assert.equal(checkAdvice('When boredom shows up at night, try saving the link for later.', { stores, chosen }), null, 'a chosen fact names Boredom');
    for (const [advice, why] of [
      ['Try to cut back by twenty dollars.', /number/],
      ['You tagged Boredom 2 times in the morning.', /number/],
      ['Maybe skip allbirds for a while.', /store \(allbirds\)/],
      ['FOMO is probably behind it.', /reason no chosen fact names|guessed cause/],
      ['Would you like me to look at your goals?', /offer/],
      ['You failed again, but try harder.', /shaming/],
      ['One. Two. Three.', /more than 2 sentences|number/],
      ['ok', /no advice/],
    ]) {
      assert.match(checkAdvice(advice, { stores, chosen }) ?? 'passed', why, advice);
    }
  });

  it('no usable reply (or no valid IDs): the first four facts and the code’s line', () => {
    const plan = planCompose('Where did my money go this month?', month);
    assert.equal(finishCompose(plan, null, { stores }).text, `${plan.facts.slice(0, 4).map((f) => f.text).join(' ')} ${CODE_ADVICE.money}`);
    assert.deepEqual(finishCompose(plan, { factIds: [42], advice: 'Keep going.' }, { stores }).factIds, [1, 2, 3, 4]);
    assert.deepEqual(parseCompose('{"factIds":[2,3],"advice":"Nice."}'), { factIds: [2, 3], advice: 'Nice.' });
    assert.equal(parseCompose('not json'), null);
  });

  it('time questions: the premise correction is always first, then the time facts the model picks', () => {
    const plan = planCompose('Why do I keep buying at night?', month);
    assert.equal(plan.kind, 'time');
    assert.deepEqual(plan.facts[0], { id: 1, text: 'Most of your checkouts this month happen in the morning (5 am–12 pm); 18 were at night.', required: true });
    const out = finishCompose(plan, { factIds: [5], advice: 'Knowing your pattern makes it easier to pause.' }, { stores });
    assert.equal(out.text, 'Most of your checkouts this month happen in the morning (5 am–12 pm); 18 were at night. At night (9 pm–12 am), you tagged Boredom 18 times. Knowing your pattern makes it easier to pause.');
  });

  it('goal questions: the goal’s facts, the first always shown, with one card', () => {
    const plan = planCompose('Help me reach my Stocks goal sooner.', data());
    assert.equal(plan.kind, 'goal');
    assert.equal(plan.facts[0].text, 'Stocks has $1,200.00 of $5,000.00, so it still needs $3,800.00.');
    assert.equal(plan.facts[0].required, true);
    assert.deepEqual(plan.card, { kind: 'monthly_savings', amount: 650 });
  });

  it('the cloud prompt never shows a fact that names a store (unless store names are allowed)', () => {
    const plan = planCompose('Why do I keep buying at allbirds?', { ...month, records: month.records });
    assert.equal(plan, null, 'not a time, money, goal or budget question: the tool loop answers it');
    const timePlan = { kind: 'time', facts: [{ id: 1, text: '3 of your checkouts this month were at Northwind Supply (demo); 1 was at allbirds.com.', required: true }, { id: 2, text: '18 checkouts this month were at night (9 pm–12 am).', required: false }] };
    const cloud = buildComposePrompt('Why?', timePlan, { forCloud: true, stores });
    assert.ok(!/Northwind|allbirds/.test(cloud));
    assert.match(cloud, /1\. \(a fact about one of their stores\) \(always shown\)/);
    assert.ok(buildComposePrompt('Why?', timePlan, { forCloud: true, showStores: true, stores }).includes('allbirds.com'));
    assert.ok(buildComposePrompt('Why?', timePlan).includes('allbirds.com'), 'on the device: everything');
  });

  it('open questions are not routed (the tool loop answers them)', () => {
    assert.equal(planCompose('What should I do about my rules?', data()), null);
  });
});

describe('the budget route', () => {
  const weeks = { ...data(), records: [
    // 8 weeks: confirmed $100 every week, plus 4 Buy anyway checkouts with no order.
    ...Array.from({ length: 8 }, (_, i) => ({ decision: 'continued', confirmed: true, amount: 100, store: 's', createdAt: new Date(NOW.getTime() - (i * 7 + 1) * 86_400_000) })),
    ...Array.from({ length: 4 }, (_, i) => ({ decision: 'continued', confirmed: false, amount: 40, store: 's', createdAt: new Date(NOW.getTime() - (i * 7 + 2) * 86_400_000) })),
  ] };

  it('average weekly and monthly confirmed spending, the share not confirmed, a cap 20% below average, written in code', () => {
    const b = budgetFacts(weeks);
    assert.deepEqual(b.facts, [
      'Over the last 8 weeks, you spent about $100.00 a week on confirmed purchases (about $433.33 a month).',
      'Of your 12 “Buy anyway” checkouts, 4 (33%) didn\'t end in a confirmed order.',
      'A weekly cap of $80.00, about 20% below your average, would be a gentle place to start.',
      "That's about $10.00 a day.",
    ]);
    assert.equal(b.weeklyCap, 80);
    assert.equal(b.dailyCap, 10);
  });

  it('"how can I budget my spending?", "help me spend less", "set a budget": the budget plan with a daily cap card', () => {
    for (const q of ['How can I budget my spending?', 'Help me spend less', 'Set a budget']) {
      const plan = planCompose(q, weeks);
      assert.equal(plan.kind, 'budget', q);
      assert.deepEqual(plan.card, { kind: 'rule', rule: { type: 'daily_cap', seconds: 20, amount: 10 } });
    }
  });

  it('with a daily cap already: a monthly savings card instead; with no purchases: no cap and no card', () => {
    const withCap = { ...weeks, rules: [{ id: 'r', type: 'daily_cap', enabled: true, seconds: 20, amount: 50 }] };
    // At $600 a month, the cap frees about $87 a month: rounded to $50s, +$100 (within +25%).
    assert.deepEqual(planCompose('Set a budget', withCap).card, { kind: 'monthly_savings', amount: 700 });
    const none = planCompose('Help me spend less', { ...data(), records: [{ decision: 'saved', amount: 10, store: 's', createdAt: at(24) }] });
    assert.equal(none.card, null);
    assert.match(none.facts[0].text, /no confirmed purchases, so there's nothing to cap yet/);
  });

  // 1 week of data: 3 confirmed orders worth $6,000 in total.
  const oneWeek = { ...data(), monthlySavings: 1200, records: Array.from({ length: 3 }, (_, i) => ({ decision: 'continued', confirmed: true, amount: 2000, store: 's', createdAt: new Date(NOW.getTime() - (i + 1) * 86_400_000) })) };

  it('under 4 weeks of data: says so, and no monthly figure', () => {
    const b = budgetFacts(oneWeek);
    assert.equal(b.facts[0], 'Based on only 1 week of checkouts, you spent about $6,000.00 a week on confirmed purchases.');
    assert.ok(!b.facts.some((t) => /a month/.test(t)), 'no extrapolation to a month');
    assert.equal(b.monthlyAverage, null);
    assert.equal(b.weeks, 1);
  });

  it('a monthly savings suggestion is at most +25% of the current amount, in $50s', () => {
    const withCap = { ...oneWeek, rules: [{ id: 'r', type: 'daily_cap', enabled: true, seconds: 20, amount: 50 }] };
    assert.deepEqual(planCompose('How can I budget my spending?', withCap).card, { kind: 'monthly_savings', amount: 1500 });
    assert.deepEqual(planCompose('Set a budget', { ...withCap, monthlySavings: 130 }).card, { kind: 'monthly_savings', amount: 180 }, 'never less than +$50');
  });
});

describe('the premise check compares the named one with the busiest', () => {
  const at9 = (n, h, extra = {}) => Array.from({ length: n }, (_, i) => ({ decision: 'continued', amount: 50, store: 'Northwind Supply (demo)', createdAt: at(1 + (i % 24), h), ...extra }));
  const mornings = { ...data(), records: [
    { decision: 'continued', amount: 20, store: 'Northwind Supply (demo)', intent: 'fomo', createdAt: at(20, 9) },
    { decision: 'continued', amount: 30, store: 'Northwind Supply (demo)', intent: 'fomo', createdAt: at(21, 10) },
    { decision: 'saved', amount: 40, store: 'Northwind Supply (demo)', intent: 'boredom', createdAt: at(22, 11) },
    { decision: 'continued', amount: 50, store: 'allbirds.com', createdAt: at(23, 22) },
  ] };

  it('morning 20, night 17: "Most of your checkouts this month happen in the morning (5 am–12 pm); 17 were at night."', () => {
    const d = { ...data(), records: [...at9(20, 9), ...at9(17, 22)] };
    assert.equal(premiseFact('Why do I keep buying at night?', d), 'Most of your checkouts this month happen in the morning (5 am–12 pm); 17 were at night.');
    assert.deepEqual(checkPremise('Why do I keep buying at night?', d).check, { named: 'at night', namedCheckouts: 17, busiest: 'in the morning', busiestCheckouts: 20 });
  });

  it('night has the most: no correction; none at night: "none were at night"', () => {
    assert.equal(premiseFact('Why do I keep buying at night?', { ...data(), records: [...at9(5, 9), ...at9(17, 22)] }), null);
    assert.equal(premiseFact('Why do I keep buying at night?', { ...data(), records: at9(5, 9) }), 'Most of your checkouts this month happen in the morning (5 am–12 pm); none were at night.');
  });

  it('store and tag', () => {
    assert.equal(premiseFact('Why do I keep buying at allbirds?', mornings), '3 of your checkouts this month were at Northwind Supply (demo); 1 was at allbirds.com.');
    assert.equal(premiseFact('Why do I keep shopping out of boredom?', mornings), 'You tagged FOMO most often this month (2 times); Boredom 1 time.');
    assert.equal(premiseFact('Where did my money go?', mornings), null);
  });
});

describe('time facts and the checks that still guard the tool loop', () => {
  it('get_stats counts checkouts and tags per time of day, written as sentences', () => {
    const stats = runTool('get_stats', { period: 'month' }, data());
    assert.deepEqual(stats.checkoutsByTimeOfDay, { night: 2, 'late night': 1 });
    assert.ok(stats.timeFacts.includes('2 checkouts this month were at night (9 pm–12 am).'));
  });

  it('the loop still refuses the wrong count attached to an amount, and guessed causes', () => {
    const seen = [{ checkoutsPaused: 50, moneySpent: { amount: '$1,499.94', confirmedPurchases: 6 } }];
    assert.match(checkAnswer('You paused 50 checkouts this month, totaling $1,499.94 spent on 6 confirmed purchases.', seen).reason, /count doesn't match its amount \(\$1499\.94 with 50\)/);
    assert.match(checkAnswer('Your night checkouts are possibly driven by boredom or FOMO.', seen).reason, /guessed cause/);
  });
});

describe('today’s briefing: a win, one pattern and one action card', () => {
  it('builds the win and the pattern in code, with the Coach’s top suggestion or a monthly-savings card', () => {
    const plan = planCompose(CHECKIN_QUESTION, data());
    assert.equal(plan.kind, 'checkin');
    assert.equal(plan.facts.length, 2);
    assert.ok(plan.facts.every((f) => f.required));
    assert.equal(plan.facts[0].text, 'You held back $249.99 this week by waiting on 1 checkout.');
    assert.match(plan.facts[1].text, /this week/);
    assert.ok(plan.card, 'one action card');
    assert.ok(['rule', 'monthly_savings'].includes(plan.card.kind));
  });

  it('the pattern names the most tagged reason once it was tagged 2 or more times', () => {
    const tagged = [0, 1, 2].map((i) => ({ decision: 'continued', amount: 20, store: 'a.example', intent: 'boredom', impulseLevel: 'low', route: 'code', createdAt: at(24, 9 + i) }));
    const plan = planCompose(CHECKIN_QUESTION, { ...data(), records: tagged });
    assert.equal(plan.facts[1].text, 'The reason you tagged most this week was Boredom (3 times).');
  });

  it('with nothing to suggest, the line is encouraging, never empty', () => {
    const d = { ...data(), records: records.slice(0, 1), goals: [], rules: [] };
    const plan = planCompose(CHECKIN_QUESTION, d);
    if (plan.card) return; // the Coach found something to suggest for this history
    const out = finishCompose(plan, null);
    assert.equal(out.briefing.advice, CODE_ADVICE.checkinNoCard);
    assert.ok(out.briefing.win && out.briefing.pattern);
  });

  it('falls back to this month when the week had no checkouts, and to a gentle line when nothing stands out', () => {
    const old = [{ decision: 'saved', amount: 40, store: 'a.example', impulseLevel: 'low', route: 'code', createdAt: at(3, 12) }];
    const plan = planCompose(CHECKIN_QUESTION, { ...data(), records: old, goals: [] });
    assert.equal(plan.facts[0].text, 'You held back $40.00 this month by waiting on 1 checkout.');
    assert.equal(plan.facts[1].text, 'No clear pattern stands out this month yet.');
    assert.equal(plan.card, null);
    assert.equal(plan.codeAdvice, CODE_ADVICE.checkinNoCard);
  });

  it('the model’s advice is used when it passes the check; the briefing keeps win, pattern, advice in order', () => {
    const plan = planCompose(CHECKIN_QUESTION, data());
    const out = finishCompose(plan, { factIds: [], advice: 'A short pause before buying keeps your plans on track.' });
    assert.equal(out.adviceFromModel, true);
    assert.deepEqual(Object.keys(out.briefing), ['win', 'pattern', 'advice']);
    assert.ok(out.text.startsWith(plan.facts[0].text));
    assert.ok(!buildComposePrompt(CHECKIN_QUESTION, plan).includes('propose_'), 'the compose prompt doesn’t mention tools');
  });
});
