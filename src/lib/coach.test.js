import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildCoachPrompt, coachCloudVariables, coachSuggestions, validateCoachReason } from './coach.js';
import { parseRule } from './coachRules.js';
import { acceptRephrasing, devilsAdvocateFact } from './devilsAdvocate.js';

const NOW = new Date(2026, 10, 25, 20, 0); // Wednesday
const at = (day, hour = 12) => new Date(2026, 10, day, hour, 0);
const rec = (o) => ({ decision: 'saved', amount: 50, store: 'shop.example.com', route: 'on-device', createdAt: at(20), ...o });

// 4 late-night checkouts, 3 ended in Ignore & Buy; allbirds.com 4 checkouts, 3 Ignore & Buy (weekdays);
// 2 high-pull Ignore & Buy; confirmed purchases on 2 days ($80 and $120).
const records = [
  rec({ decision: 'continued', confirmed: true, amount: 80, store: 'allbirds.com', impulseLevel: 'high', createdAt: at(23, 23) }),
  rec({ decision: 'continued', confirmed: true, amount: 120, store: 'allbirds.com', impulseLevel: 'high', createdAt: at(24, 1) }),
  rec({ decision: 'continued', store: 'allbirds.com', createdAt: at(25, 0) }),
  rec({ store: 'allbirds.com', createdAt: at(19, 23) }),
  rec({ createdAt: at(18, 14) }),
  rec({ createdAt: at(1, 14) }), // more than 30 days ago
];

describe('coach suggestions: chosen in code from the stats', () => {
  const { enough, suggestions } = coachSuggestions(records, { now: NOW });

  it('up to 3, strongest first, each a valid rule with a reason from the numbers', () => {
    assert.equal(enough, true);
    assert.deepEqual(suggestions.map((s) => s.type), ['night_pause', 'site_cooldown', 'ad_pause']);
    assert.equal(suggestions[0].reason, '3 of your 4 late-night checkouts ended in Ignore & Buy.');
    assert.equal(suggestions[1].reason, '3 of your 4 checkouts at allbirds.com ended in Ignore & Buy.');
    assert.equal(suggestions[2].reason, 'Both of your 2 high-pull checkouts ended in Ignore & Buy.');
    assert.deepEqual(suggestions[1].params, { seconds: 20, store: 'allbirds.com', weekdaysOnly: true });
    for (const s of suggestions) assert.ok(parseRule({ id: 'x', type: s.type, enabled: true, ...s.params }), s.type);
    for (const s of suggestions) assert.deepEqual(validateCoachReason(s.reason, s), { ok: true }, s.reason);
  });

  it('the daily cap shows up once the others are applied or put off', () => {
    const rules = [{ id: 'a', type: 'night_pause', enabled: false, seconds: 30, startHour: 23, endHour: 4 }];
    const next = coachSuggestions(records, { now: NOW, rules, dismissed: ['site_cooldown:allbirds.com'] }).suggestions;
    assert.deepEqual(next.map((s) => s.type), ['ad_pause', 'daily_cap']);
    const cap = next[1];
    assert.deepEqual(cap.params, { seconds: 20, amount: 100 });
    assert.equal(cap.reason, 'You confirmed purchases on 2 days in the last 30 days, about $100.00 a day.');
  });

  it('not enough data yet: no suggestions', () => {
    assert.deepEqual(coachSuggestions(records.slice(0, 3), { now: NOW }), { enough: false, recent: 3, suggestions: [] });
  });

  it('the cloud gets counts and labels only (no store name); Nano gets the store', () => {
    const site = suggestions[1];
    assert.deepEqual(coachCloudVariables(site), { rule: 'store pause', situation: 'checkouts at a single store', count: '3', outOf: '4', amount: 'none', windowDays: '30' });
    assert.match(buildCoachPrompt(site), /About: checkouts at allbirds\.com/);
    assert.match(buildCoachPrompt(site), /Don't describe a count of 1 or 2 as frequent or often\./);
  });

  it('a reason with an invented number or shaming wording is refused', () => {
    const s = suggestions[0];
    assert.equal(validateCoachReason('3 of your 4 late-night checkouts ended in Ignore & Buy, so a 30-second pause could help.', s).ok, true);
    assert.equal(validateCoachReason('Most of your 5 late-night checkouts ended in Ignore & Buy.', s).ok, false);
    assert.equal(validateCoachReason('You failed 3 times late at night.', s).ok, false);
    const site = suggestions[1];
    assert.equal(validateCoachReason('3 of your 4 checkouts at allbirds ended in Ignore & Buy.', site, { onDevice: true }).ok, false, 'store name mangled');
    assert.equal(validateCoachReason('3 of your 4 checkouts at allbirds.com ended in Ignore & Buy.', site, { onDevice: true }).ok, true);
    assert.equal(validateCoachReason('3 of your 4 checkouts at a single store ended in Ignore & Buy.', site).ok, true, 'the cloud never has the name');
  });
});

describe('devil’s advocate: facts from code, never shaming', () => {
  it('the same tag on the last purchases comes first', () => {
    const fact = devilsAdvocateFact([rec({ intent: 'fomo', createdAt: at(25, 9) }), rec({ intent: 'fomo', createdAt: at(24, 9) }), rec({ intent: 'planned', createdAt: at(23, 9) })], { store: 'x', now: NOW });
    assert.deepEqual(fact, { kind: 'intent', text: 'You tagged your last 2 purchases as FOMO.', numbers: [2], keep: ['FOMO'] });
  });

  it('this week’s checkouts at this store (the current one counts)', () => {
    const fact = devilsAdvocateFact(records, { store: 'allbirds.com', now: NOW });
    assert.equal(fact.text, 'This is your 4th checkout at allbirds.com this week.');
    assert.equal(devilsAdvocateFact([rec({ store: 'allbirds.com', createdAt: at(24) })], { store: 'allbirds.com', now: NOW }).text, 'This is your 2nd checkout at allbirds.com this week.');
  });

  it('no relevant history: no line', () => {
    assert.equal(devilsAdvocateFact([], { store: 'allbirds.com', now: NOW }), null);
    assert.equal(devilsAdvocateFact([rec({ store: 'other.com', createdAt: at(24) })], { store: 'allbirds.com', now: NOW }), null);
  });

  it('a rephrasing must keep the number and the name, add nothing, and not shame', () => {
    const fact = { text: 'This is your 3rd checkout at allbirds.com this week.', numbers: [3], keep: ['allbirds.com'] };
    assert.equal(acceptRephrasing('Heads up: checkout number 3 at allbirds.com this week.', fact), 'Heads up: checkout number 3 at allbirds.com this week.');
    for (const bad of ['Your third checkout at allbirds.com this week.', 'This is your 4th checkout at allbirds.com.', 'This is your 3rd checkout here this week.', 'You failed again: 3 checkouts at allbirds.com.', '']) {
      assert.equal(acceptRephrasing(bad, fact), fact.text, bad);
    }
  });
});

describe('the coach prompts match docs/prompt-template-coach-v1-0-0.md', () => {
  it('the same instructions and fact lines on the device and in the template', () => {
    const doc = readFileSync(new URL('../../docs/prompt-template-coach-v1-0-0.md', import.meta.url), 'utf8');
    const s = coachSuggestions(records, { now: NOW }).suggestions[0];
    const prompt = buildCoachPrompt(s);
    const instructions = prompt.split('\n').slice(0, 8).filter((l) => l && !l.startsWith('You write'));
    for (const line of instructions) assert.ok(doc.includes(line), `doc: ${line}`);
    for (const label of ['- Suggested rule:', '- About:', '- Count:', '- Out of:', '- Average a day:', '- Period: the last']) {
      assert.ok(prompt.includes(label) && doc.includes(label), label);
    }
    const box3 = JSON.parse(doc.split('```json')[1].split('```')[0]);
    assert.deepEqual(Object.keys(box3), Object.keys(coachCloudVariables(s)), 'the test input has exactly the template’s variables');
  });
});
