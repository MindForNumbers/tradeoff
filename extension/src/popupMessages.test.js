import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  MSG_STATUS,
  TONES,
  checkBareRequest,
  checkPauseRequest,
  parseStatus,
  parseToneRequest,
} from './messages.js';

const site = { host: 'www.amazon.com', origin: 'https://www.amazon.com', supported: true, builtIn: true, enabled: false, canEnable: false, paused: false };
const sites = [{ host: 'shop.example.com', paused: false }];
const engine = { nano: 'ready', nanoDetail: 'ready', cloud: 'available' };
const signedIn = {
  signedIn: true,
  displayName: 'Ada',
  goalsCount: 2,
  defaultTone: 'direct',
  tone: 'tough',
  saves: { today: { count: 1, amount: 249.99 }, total: { count: 4, amount: 812.5 } },
  streak: { current: 5, best: 9, started: true },
};

describe('tradeoff:status request', () => {
  it('takes no fields', () => {
    assert.equal(checkBareRequest({ type: MSG_STATUS }, MSG_STATUS).ok, true);
    assert.equal(checkBareRequest({ type: MSG_STATUS, tabId: 3 }, MSG_STATUS).ok, false);
    assert.equal(checkBareRequest({ type: 'tradeoff:other' }, MSG_STATUS).ok, false);
    assert.equal(checkBareRequest(null, MSG_STATUS).ok, false);
    assert.equal(checkBareRequest([MSG_STATUS], MSG_STATUS).ok, false);
  });
});

describe('parseStatus', () => {
  it('accepts a signed-in status and drops unknown fields', () => {
    const reply = { site: { ...site, extra: 1 }, sites, engine: { ...engine, raw: 'x' }, account: { ...signedIn, uid: 'secret' } };
    assert.deepEqual(parseStatus(reply), { site, sites, decisions: [], engine, account: signedIn });
  });

  it('accepts signed out, missing saves, the default tone and pages that are not sites', () => {
    assert.deepEqual(parseStatus({ site, sites, engine, account: { signedIn: false, defaultTone: 'gentle' } }).account, {
      signedIn: false,
      defaultTone: 'gentle',
    });
    assert.equal(parseStatus({ site, sites, engine, account: { ...signedIn, saves: null, tone: null } }).account.saves, null);
    const chromePage = { host: null, origin: null, supported: false, builtIn: false, enabled: false, canEnable: false, paused: false };
    assert.deepEqual(parseStatus({ site: chromePage, sites: [], engine, account: signedIn }).site, chromePage);
  });

  it('accepts the background-only reply when the offscreen document did not answer', () => {
    assert.deepEqual(parseStatus({ site, sites, engine: null, account: null }), { site, sites, decisions: [], engine: null, account: null });
  });

  it('"Last 5 decisions": times, choices and outcomes only; anything else rejects the reply', () => {
    const decisions = [
      { at: 1_800_000_000_000, kind: 'continued', status: 'not-saved', reason: 'rules' },
      { at: 1_799_999_000_000, kind: 'saved', status: 'saved', reason: null },
      { at: 1_799_998_000_000, kind: 'skipped', status: 'skipped', reason: 'no-total' },
    ];
    assert.deepEqual(parseStatus({ site, sites, decisions, engine, account: signedIn }).decisions, decisions);
    const withExtras = decisions.map((d) => ({ ...d, amount: 249.99, itemName: 'Earbuds' }));
    assert.doesNotMatch(JSON.stringify(parseStatus({ site, sites, decisions: withExtras, engine, account: signedIn }).decisions), /249|Earbuds/);
    for (const bad of [
      [{ ...decisions[0], reason: 'because' }],
      [{ ...decisions[0], kind: 'bought' }],
      [{ ...decisions[0], at: 'today' }],
      Array(6).fill(decisions[1]),
      'none',
    ]) {
      assert.equal(parseStatus({ site, sites, decisions: bad, engine, account: signedIn }), null, JSON.stringify(bad));
    }
  });

  it('rejects bad shapes and values', () => {
    const bad = [
      null,
      {},
      { site, engine, account: signedIn }, // no sites list
      { site, sites: [{ host: 'bad host/' , paused: false }], engine, account: signedIn },
      { site: { ...site, paused: 'no' }, sites, engine, account: signedIn },
      { site: { ...site, canEnable: 1 }, sites, engine, account: signedIn },
      { site: { ...site, origin: 'javascript:alert(1)' }, sites, engine, account: signedIn },
      { site: { ...site, host: '' }, sites, engine, account: signedIn },
      { site, sites, engine: { ...engine, nano: 'loading' }, account: signedIn },
      { site, sites, engine: { ...engine, nanoDetail: 'weird' }, account: signedIn },
      { site, sites, engine: { ...engine, cloud: 'up' }, account: signedIn },
      { site, sites, engine, account: { ...signedIn, tone: 'rude' } },
      { site, sites, engine, account: { ...signedIn, defaultTone: 'rude' } },
      { site, sites, engine, account: { ...signedIn, goalsCount: -1 } },
      { site, sites, engine, account: { ...signedIn, saves: { today: { count: 1, amount: -5 }, total: signedIn.saves.total } } },
      { site, sites, engine, account: { ...signedIn, displayName: 'x'.repeat(201) } },
      { site, sites, engine: null, account: signedIn },
    ];
    for (const reply of bad) assert.equal(parseStatus(reply), null, JSON.stringify(reply));
  });
});

describe('the calm-day streak in the popup status (I4a)', () => {
  it('a streak, or null when it didn’t load (or an older offscreen document sent none)', () => {
    assert.equal(parseStatus({ site, sites, engine, account: { ...signedIn, streak: null } }).account.streak, null);
    const noStreak = { ...signedIn };
    delete noStreak.streak;
    assert.equal(parseStatus({ site, sites, engine, account: noStreak }).account.streak, null);
  });
  it('a malformed streak rejects the reply', () => {
    for (const streak of [{ current: -1, best: 2, started: true }, { current: 5, best: 2, started: true }, { current: 1, best: 1 }, 'five']) {
      assert.equal(parseStatus({ site, sites, engine, account: { ...signedIn, streak } }), null, JSON.stringify(streak));
    }
  });
});

describe('popup requests', () => {
  it('accepts only the three tones, the same as Remote Config', () => {
    // remoteConfig.js loads Firebase, so compare with its source instead of importing it.
    const remoteConfig = readFileSync(new URL('../../src/lib/remoteConfig.js', import.meta.url), 'utf8');
    assert.match(remoteConfig, /ENGINE_TONES = \['gentle', 'direct', 'tough'\]/);
    assert.deepEqual(TONES, ['gentle', 'direct', 'tough']);
    for (const tone of TONES) assert.deepEqual(parseToneRequest({ type: 'tradeoff:set-tone', tone }), { tone });
    for (const tone of ['Gentle', 'nice', '', null, undefined, 3]) assert.equal(parseToneRequest({ tone }), null);
  });

  it('accepts only a boolean pause and never a site from the message', () => {
    assert.deepEqual(checkPauseRequest({ paused: true, host: 'evil.example' }).value, { paused: true });
    assert.deepEqual(checkPauseRequest({ paused: false }).value, { paused: false });
    for (const paused of ['true', 1, null, undefined]) assert.equal(checkPauseRequest({ paused }).ok, false);
  });
});
