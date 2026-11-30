import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { computeImpulseScore } from '../../src/lib/impulseScore.js';
import { computeFacts } from '../../src/lib/opportunityMath.js';
import { readOverlayInputs } from '../overlay/inputs.js';
import { buildRunMessage } from '../overlay/useRealityCheck.js';
import { ARRIVAL_VALUES } from './arrival.js';
import { checkRunPayload, parseContext } from './messages.js';

/*
 * The real background listener with a stand-in `chrome`: can any real overlay run be
 * rejected? And when something is rejected, does the log say which check failed?
 */

const ID = 'kcegoipihmgmfdcpflnlbafjcbgbkgnm';
const ORIGIN = `chrome-extension://${ID}`;
let listener;
const forwarded = [];
const warnings = [];

before(async () => {
  globalThis.__alarms = {};
  globalThis.__notes = [];
  globalThis.__tabsCreated = [];
  const store = () => {
    const data = {};
    return {
      get: async (k) => (typeof k === 'string' ? { [k]: data[k] } : { ...data }),
      set: async (o) => Object.assign(data, o),
      remove: async (k) => { delete data[k]; },
    };
  };
  globalThis.chrome = {
    runtime: {
      id: ID,
      getURL: (p) => `${ORIGIN}/${p}`,
      getContexts: async () => [{ documentUrl: `${ORIGIN}/offscreen.html` }],
      onMessage: { addListener: (fn) => { listener = fn; } },
      onMessageExternal: { addListener: (fn) => { globalThis.__external = fn; } },
      getManifest: () => ({ version: '0.1.0' }),
      onStartup: { addListener: () => {} },
      onInstalled: { addListener: (fn) => (globalThis.__onInstalled ??= []).push(fn) },
      // The offscreen document: re-checks the run exactly as offscreen/main.js does.
      sendMessage: async (message) => {
        forwarded.push(message);
        if (message.type === 'tradeoff:rules') return globalThis.__rulesReply ?? { ok: true, result: { rules: [], todayConfirmedTotal: null } };
        if (message.type === 'tradeoff:boss-config') return globalThis.__bossReply ?? { ok: true, result: null };
        if (message.type === 'tradeoff:checkin-get') return { ok: true, result: { checkin: globalThis.__storedCheckin ?? null } };
        if (message.type === 'tradeoff:status' || message.type === 'tradeoff:engine-status') {
          (globalThis.__statusAsks ??= []).push(message.type);
          // A cold start: the offscreen document is still being created and Firebase is starting.
          if (globalThis.__statusDelayMs) await new Promise((r) => setTimeout(r, globalThis.__statusDelayMs));
          const signedIn = globalThis.__signedIn ?? true;
          const engine = { nano: 'ready', nanoDetail: 'ready', cloud: 'available' };
          if (message.type === 'tradeoff:engine-status' || !signedIn) return { ok: true, result: { engine, account: { signedIn, defaultTone: 'direct' } } };
          return { ok: true, result: { engine, account: { signedIn: true, displayName: 'Ana', goalsCount: 2, defaultTone: 'direct', tone: 'gentle', streak: null, saves: { today: { count: 1, amount: 10 }, total: { count: globalThis.__saves ?? 3, amount: 30 } } } } };
        }
        if (message.type === 'tradeoff:decision') return globalThis.__decisionReply ?? { ok: true, result: {} };
        if (message.type !== 'tradeoff:run') return { ok: true, result: {} };
        const again = checkRunPayload(message.payload);
        return again.ok ? { ok: true, result: { route: 'cloud' } } : { ok: false, error: { name: 'InvalidMessage', message: again.field } };
      },
    },
    offscreen: { createDocument: async () => {} },
    storage: { session: store(), local: store(), onChanged: { addListener: () => {} } },
    tabs: { onRemoved: { addListener: () => {} }, query: async ({ active } = {}) => (active && globalThis.__activeTab ? [globalThis.__activeTab] : []), sendMessage: async (tabId, message, options) => { if (globalThis.__tabsFail) throw new Error('Could not establish connection. Receiving end does not exist.'); (globalThis.__tabMessages ??= []).push({ tabId, message, options }); }, create: async (o) => globalThis.__tabsCreated.push(o) },
    alarms: {
      create: async (name, info) => { globalThis.__alarms[name] = info; },
      clear: async (name) => { delete globalThis.__alarms[name]; return true; },
      onAlarm: { addListener: (fn) => { globalThis.__onAlarm = fn; } },
    },
    notifications: {
      create: (id, options) => globalThis.__notes.push([id, options]),
      clear: () => {},
      onClicked: { addListener: (fn) => { globalThis.__onNoteClick = fn; } },
    },
    // One site the user enabled; a wildcard grant must not count as enabling every site.
    permissions: {
      getAll: async () => ({ origins: ['https://shop.example.com/*', 'https://*/*', 'https://www.amazon.com/*'] }),
      onAdded: { addListener: () => {} },
      onRemoved: { addListener: () => {} },
    },
    scripting: { getRegisteredContentScripts: async () => [], registerContentScripts: async () => {}, unregisterContentScripts: async () => {} },
    management: { getSelf: async () => ({ installType: 'normal' }) },
  };
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  await import('./background.js');
  console.warn = realWarn;
  globalThis.__restoreWarn = realWarn;
});

const AMAZON_CART = 'https://www.amazon.com/gp/cart/view.html';
const overlaySender = { id: ID, url: `${ORIGIN}/overlay.html?total=1`, tab: { id: 7, url: AMAZON_CART }, frameId: 3 };
const contentSender = { id: ID, url: AMAZON_CART, tab: { id: 7, url: AMAZON_CART }, frameId: 0 };
const popupSender = { id: ID, url: `${ORIGIN}/popup.html` };

/** Sends through the real listener; resolves with the reply and the warnings it logged. */
function send(message, sender) {
  const start = warnings.length;
  const realWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  return new Promise((resolve) => {
    let sync = true;
    const handled = listener(message, sender, (reply) => resolve({ reply, logged: warnings.slice(start), sync }));
    sync = false;
    if (handled === false && !sync) resolve({ reply: undefined, logged: warnings.slice(start) });
  }).finally(() => {
    console.warn = realWarn;
  });
}

/* ---------- what real checkouts produce ---------- */

const query = (o) => `?${new URLSearchParams(o)}`;
const ITEMS = {
  normal: 'Aurora Wireless Earbuds',
  'several items': 'Aurora Wireless Earbuds + 12 more',
  'very long Amazon title': 'Sony WH-1000XM5 Wireless Industry Leading Noise Canceling Headphones '.repeat(80),
  'emoji everywhere': '🎧'.repeat(400),
  'right-to-left': 'سماعات لاسلكية مع إلغاء الضوضاء'.repeat(10),
  'line breaks and tabs': 'Earbuds\n\n\tCase\r\nCharger',
  'markup characters': '<b>Earbuds</b> {limited} `edition`',
  'zero-width and NBSP': 'Ear​buds Pro‍',
  'only symbols': '{}<>`',
  empty: '',
};
const TOTALS = ['249.99', '0.01', '1249.5', '99999.99', '1000000'];
const GOAL_NAMES = ['Trip', `${'🏝️'.repeat(70)}`.slice(0, 200), 'x'.repeat(200), 'Car "fund" {2027}'];
const realReasons = computeImpulseScore({
  arrival: { ad: true, social: true }, localHour: 1, secondsToCheckout: 119, tabSwitches: 1000, sinceSavedMs: 3600e3,
}).reasons;

function realRun({ item = ITEMS.normal, total = '249.99', store = 'amazon.com', arrivedVia = 'social media', goalName = 'Trip', monthlySavings = 500, assessment = null }) {
  const inputs = readOverlayInputs(query({ total, store, item, arrivedVia, parentOrigin: 'https://www.amazon.com' }));
  const ctx = parseContext({
    signedIn: true, user: { displayName: 'Ana' }, monthlySavings, monthlySavingsIsDefault: false,
    goals: [{ id: 'g1', goalName, goalTarget: 1e9, goalCurrent: 0 }],
  });
  const goal = ctx.goals[0];
  const facts = computeFacts({ cartTotal: inputs.total, goal, monthlySavings: ctx.monthlySavings });
  return buildRunMessage({ facts, goal, monthlySavings: ctx.monthlySavings, store: inputs.store, item: inputs.item, arrivedVia: inputs.arrivedVia, assessment });
}

describe('no real overlay run is rejected', () => {
  it('real impulse reasons fit (including the longest labels)', () => {
    assert.ok(realReasons.some((r) => r.label.startsWith('Reached checkout in 1 min 59 s')), JSON.stringify(realReasons));
  });

  const cases = [
    ...Object.entries(ITEMS).map(([name, item]) => [`item: ${name}`, { item }]),
    ...TOTALS.map((total) => [`Amazon total ${total}`, { total }]),
    ...GOAL_NAMES.map((goalName, i) => [`goal name ${i + 1}`, { goalName }]),
    ...ARRIVAL_VALUES.map((arrivedVia) => [`arrived via ${arrivedVia}`, { arrivedVia }]),
    ['arrived via an unknown value', { arrivedVia: 'carrier pigeon' }],
    ['very long store name', { store: 'Store '.repeat(100) }],
    ['impulse score unavailable', { assessment: null }],
    ['high score with the most reasons', { assessment: { score: 100, level: 'high', reasons: realReasons } }],
    ['lowest monthly savings', { monthlySavings: 0.01 }],
    ['highest monthly savings', { monthlySavings: 1e9 }],
  ];
  for (const [name, input] of cases) {
    it(name, async () => {
      const message = realRun(input);
      const { reply, logged } = await send(message, overlaySender);
      assert.deepEqual(logged, [], 'nothing rejected');
      assert.equal(reply?.ok, true, JSON.stringify(reply));
      assert.ok(!('tone' in forwarded.at(-1).payload), 'the tone override is added in the offscreen document, after the checks');
    });
  }

  it('a reopened overlay sends the same run again, and it is accepted again', async () => {
    const a = await send(realRun({}), overlaySender);
    const b = await send(realRun({}), overlaySender);
    assert.equal(a.reply.ok && b.reply.ok, true);
  });
});

describe('rejections say which check failed', () => {
  it('a run from a content script: the sender check, by kind only', async () => {
    const { reply, logged } = await send(realRun({}), contentSender);
    assert.equal(reply.ok, false);
    assert.match(reply.error.message, /^Rejected tradeoff:run \(sender: expected the overlay, got a content script\)$/);
    assert.equal(logged.length, 1);
    assert.ok(!logged[0].includes('amazon.com/gp/cart'), 'no URLs in the log');
  });

  it('a bad payload: the field and the reason, without the value', async () => {
    const message = realRun({});
    message.payload.privateContext.itemCategory = 'secret item '.repeat(30);
    const { reply, logged } = await send(message, overlaySender);
    assert.match(reply.error.message, /privateContext\.itemCategory: expected text of at most 200 characters, got text of 360 characters/);
    assert.ok(!logged[0].includes('secret item'));
  });

  it('popup messages from a tab, and extra fields', async () => {
    const fromTab = await send({ type: 'tradeoff:status' }, { id: ID, url: `${ORIGIN}/popup.html`, tab: { id: 1 } });
    assert.match(fromTab.reply.error.message, /sender: expected the popup, got an extension page in a tab/);
    const extra = await send({ type: 'tradeoff:status', tabId: 2 }, popupSender);
    assert.match(extra.reply.error.message, /tabId: unexpected field/);
  });

  it('signals from a page TradeOff does not support', async () => {
    const uk = 'https://www.amazon.co.uk/cart';
    const { reply } = await send({ type: 'tradeoff:signal', signal: 'hidden' }, { ...contentSender, url: uk, tab: { id: 7, url: uk } });
    assert.match(reply.error.message, /sender\.tab\.url: the tab is not on a built-in or enabled site/);
  });

  it('every handled message gets a reply; others are left alone', async () => {
    const { reply } = await send({ type: 'tradeoff:auth-changed' }, { id: ID, url: `${ORIGIN}/offscreen.html` });
    assert.equal(reply, undefined, 'broadcasts are not answered by the background');
  });
});

describe('enabled sites (iteration R)', () => {
  const shop = 'https://shop.example.com/cart';
  const other = 'https://evil.example/page';
  const overlayOn = (url) => ({ ...overlaySender, tab: { id: 9, url } });

  it('serves the overlay on a site the user enabled', async () => {
    const { reply } = await send({ type: 'tradeoff:context' }, overlayOn(shop));
    assert.equal(reply.ok, true, JSON.stringify(reply));
  });

  it('refuses the overlay framed on any other site, even with a wildcard grant', async () => {
    for (const type of ['tradeoff:context', 'tradeoff:impulse']) {
      const { reply } = await send({ type }, overlayOn(other));
      assert.equal(reply.ok, false);
      assert.match(reply.error.message, /sender\.tab\.url: the tab is not on a built-in or enabled site/);
    }
    const run = await send(realRun({}), overlayOn(other));
    assert.equal(run.reply.ok, false);
    const noUrl = await send({ type: 'tradeoff:context' }, { ...overlaySender, tab: { id: 9 } });
    assert.match(noUrl.reply.error.message, /the tab URL is not visible/);
  });

  it('records impulse signals on an enabled site, keyed by its host', async () => {
    const sender = { id: ID, url: shop, tab: { id: 11, url: shop }, frameId: 0 };
    const { reply } = await send({ type: 'tradeoff:signal', signal: 'page', arrival: { ad: true, social: true } }, sender);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    const stored = await chrome.storage.session.get('visit:11');
    assert.equal(stored['visit:11'].storeId, 'shop.example.com');
  });

  it('forwards pick-total snippets to the offscreen document only from an enabled site', async () => {
    const candidates = ['Subtotal $249.99', 'Estimated total $268.74'];
    const ok = await send({ type: 'tradeoff:pick-total', candidates }, { id: ID, url: shop, tab: { id: 11, url: shop } });
    assert.equal(ok.reply.ok, true);
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:pick-total', candidates, target: 'offscreen' });
    const no = await send({ type: 'tradeoff:pick-total', candidates }, { id: ID, url: other, tab: { id: 12, url: other } });
    assert.equal(no.reply.ok, false);
    const bad = await send({ type: 'tradeoff:pick-total', candidates: ['x'.repeat(161)] }, { id: ID, url: shop, tab: { id: 11, url: shop } });
    assert.match(bad.reply.error.message, /candidates\[0\]: expected text of 1 to 160 characters/);
  });

  it('disables only sites that are enabled, and only from the popup', async () => {
    const notEnabled = await send({ type: 'tradeoff:disable-site', host: 'evil.example' }, popupSender);
    assert.equal(notEnabled.reply.ok, false);
    assert.match(notEnabled.reply.error.message, /isn’t enabled/);
    const fromTab = await send({ type: 'tradeoff:disable-site', host: 'shop.example.com' }, contentSender);
    assert.match(fromTab.reply.error.message, /sender: expected the popup/);
    const bad = await send({ type: 'tradeoff:disable-site', host: 'https://shop.example.com/' }, popupSender);
    assert.match(bad.reply.error.message, /host: expected a host name/);
  });
});

describe('order confirmations (R2)', () => {
  const demoConfirm = 'http://localhost:5173/demo-store/confirmation.html?total=249.99';
  const shopThanks = 'https://shop.example.com/checkouts/cn/abc123/thank-you';
  const fromPage = (url) => ({ id: ID, url, tab: { id: 21, url }, frameId: 0 });

  it('forwards only the total, with the store name taken from the page URL', async () => {
    const { reply } = await send({ type: 'tradeoff:order-confirmed', total: 249.99 }, fromPage(demoConfirm));
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:confirm-decision', store: 'Northwind Supply (demo)', total: 249.99, target: 'offscreen' });
    await send({ type: 'tradeoff:order-confirmed', total: null }, fromPage(shopThanks));
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:confirm-decision', store: 'shop.example.com', total: null, target: 'offscreen' });
  });

  it('refuses it from pages that are not order confirmations, from other senders, and with extra fields', async () => {
    const cart = await send({ type: 'tradeoff:order-confirmed', total: 10 }, fromPage('https://shop.example.com/cart'));
    assert.match(cart.reply.error.message, /sender\.url: not an order confirmation page/);
    const notEnabled = await send({ type: 'tradeoff:order-confirmed', total: 10 }, fromPage('https://evil.example/checkouts/cn/x/thank-you'));
    assert.equal(notEnabled.reply.ok, false);
    const overlay = await send({ type: 'tradeoff:order-confirmed', total: 10 }, { ...overlaySender, tab: { id: 9, url: demoConfirm } });
    assert.match(overlay.reply.error.message, /expected a content script/);
    const extra = await send({ type: 'tradeoff:order-confirmed', total: 10, orderNumber: '1001' }, fromPage(demoConfirm));
    assert.match(extra.reply.error.message, /orderNumber: not a field this message has/);
  });
});


describe('product-page layer (I2): goal preview and urgency, on this device', () => {
  const product = 'https://opportunity-cost-fe9d6.web.app/demo-store/product.html';
  const fromPage = (url) => ({ id: ID, url, tab: { id: 31, url }, frameId: 0 });
  const candidates = [
    { kind: 'countdown', text: 'Deal ends in 14:59' },
    { kind: 'pre-checked', text: 'Subscribe & save 5%' },
  ];

  it('goal preview: no fields in; the background adds only the goal picked in the overlay', async () => {
    await chrome.storage.local.set({ selectedGoalId: 'goal-2' });
    const { reply } = await send({ type: 'tradeoff:goal-preview' }, fromPage(product));
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:goal-preview', selectedGoalId: 'goal-2', target: 'offscreen' });
  });

  it('goal preview: refused with any field (no price or page data), from the overlay, or off-site', async () => {
    const withPrice = await send({ type: 'tradeoff:goal-preview', price: 249.99 }, fromPage(product));
    assert.match(withPrice.reply.error.message, /price: unexpected field/);
    const overlay = await send({ type: 'tradeoff:goal-preview' }, overlaySender);
    assert.match(overlay.reply.error.message, /expected a content script/);
    const other = await send({ type: 'tradeoff:goal-preview' }, fromPage('https://evil.example/products/x'));
    assert.equal(other.reply.ok, false);
  });

  it('urgency: forwards only the checked snippets to the offscreen document (Gemini Nano on this device)', async () => {
    const { reply } = await send({ type: 'tradeoff:describe-urgency', candidates }, fromPage(product));
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:describe-urgency', candidates, target: 'offscreen' });
  });

  it('urgency: refuses extra fields, unknown kinds, long snippets, too many, and other senders', async () => {
    const page = await send({ type: 'tradeoff:describe-urgency', candidates, pageText: 'x' }, fromPage(product));
    assert.match(page.reply.error.message, /pageText: not a field this message has/);
    const kind = await send({ type: 'tradeoff:describe-urgency', candidates: [{ kind: 'lie', text: 'x' }] }, fromPage(product));
    assert.match(kind.reply.error.message, /candidates\[0\]\.kind: expected one of/);
    const long = await send({ type: 'tradeoff:describe-urgency', candidates: [{ kind: 'countdown', text: 'x'.repeat(161) }] }, fromPage(product));
    assert.match(long.reply.error.message, /candidates\[0\]\.text: expected text of 1 to 160 characters/);
    const nested = await send({ type: 'tradeoff:describe-urgency', candidates: [{ kind: 'countdown', text: 'x', html: '<p>' }] }, fromPage(product));
    assert.match(nested.reply.error.message, /candidates\[0\]\.html: not a field a snippet has/);
    const many = await send({ type: 'tradeoff:describe-urgency', candidates: Array(9).fill(candidates[0]) }, fromPage(product));
    assert.match(many.reply.error.message, /expected 1 to 8 snippets/);
    const overlay = await send({ type: 'tradeoff:describe-urgency', candidates }, overlaySender);
    assert.match(overlay.reply.error.message, /expected a content script/);
  });
});

describe('Coach rules in Boss Mechanics (I4b)', () => {
  const rule = (o) => ({ id: 'r1', enabled: true, seconds: 15, ...o });
  const impulse = () => send({ type: 'tradeoff:impulse' }, overlaySender).then(({ reply }) => reply);

  it('a store rule adds its seconds to the cooldown and is named in the reply', async () => {
    globalThis.__rulesReply = { ok: true, result: { rules: [rule({ type: 'site_cooldown', store: 'amazon.com', weekdaysOnly: false })], todayConfirmedTotal: null } };
    const reply = await impulse();
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.deepEqual(reply.result.rules, [{ name: 'Your amazon.com pause', seconds: 15 }]);
    assert.ok(reply.result.cooldownSeconds >= 15);
    assert.ok(reply.result.cooldownEndsAt > Date.now());
  });

  it('switched off, another store, a cap not yet passed, or malformed rules: nothing added', async () => {
    for (const result of [
      { rules: [rule({ type: 'site_cooldown', store: 'amazon.com', weekdaysOnly: false, enabled: false })], todayConfirmedTotal: null },
      { rules: [rule({ type: 'site_cooldown', store: 'allbirds.com', weekdaysOnly: false })], todayConfirmedTotal: null },
      { rules: [rule({ type: 'daily_cap', amount: 100 })], todayConfirmedTotal: 40 },
      { rules: [rule({ type: 'block_checkout' }), rule({ type: 'ad_pause', seconds: 999 })], todayConfirmedTotal: null },
    ]) {
      globalThis.__rulesReply = { ok: true, result };
      const reply = await impulse();
      assert.deepEqual(reply.result.rules, [], JSON.stringify(result));
    }
  });

  it('a daily cap that has been passed adds a gentle pause', async () => {
    globalThis.__rulesReply = { ok: true, result: { rules: [rule({ type: 'daily_cap', amount: 100, seconds: 20 })], todayConfirmedTotal: 150 } };
    const reply = await impulse();
    assert.deepEqual(reply.result.rules, [{ name: 'Your daily cap pause', seconds: 20 }]);
  });

  it('no answer from the offscreen document: no rules, the score still arrives', async () => {
    globalThis.__rulesReply = { ok: false, error: { name: 'Error', message: 'down' } };
    const reply = await impulse();
    assert.equal(reply.ok, true);
    assert.deepEqual(reply.result.rules, []);
    globalThis.__rulesReply = undefined;
  });
});

describe('devil’s advocate (I4b): the store comes from the tab; only the overlay can ask', () => {
  it('forwards the tab’s store name, nothing else', async () => {
    const { reply } = await send({ type: 'tradeoff:devils-advocate' }, overlaySender);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:devils-advocate', store: 'amazon.com', target: 'offscreen' });
  });

  it('refuses fields (a store in the message), content scripts and the popup', async () => {
    const spoof = await send({ type: 'tradeoff:devils-advocate', store: 'evil.example' }, overlaySender);
    assert.match(spoof.reply.error.message, /store: unexpected field/);
    const content = await send({ type: 'tradeoff:devils-advocate' }, contentSender);
    assert.match(content.reply.error.message, /expected the overlay/);
    const popup = await send({ type: 'tradeoff:devils-advocate' }, popupSender);
    assert.match(popup.reply.error.message, /expected the overlay/);
  });
});

describe('bug fix: a rule applied after the checkout was first visited still applies', () => {
  // Tab 41 on the hosted demo store's checkout, as in the report.
  const DEMO = 'https://opportunity-cost-fe9d6.web.app/demo-store/checkout.html';
  const content = { id: ID, url: DEMO, tab: { id: 41, url: DEMO }, frameId: 0 };
  const overlay = { id: ID, url: `${ORIGIN}/overlay.html?total=249.99`, tab: { id: 41, url: DEMO }, frameId: 3 };
  const rule = { id: 'r1', type: 'site_cooldown', enabled: true, seconds: 20, store: 'Northwind Supply (demo)', weekdaysOnly: false };
  const impulse = () => send({ type: 'tradeoff:impulse' }, overlay).then(({ reply }) => reply.result);

  it('stored cooldown without the rule → rule applied → the next request scores again with it', async () => {
    await send({ type: 'tradeoff:signal', signal: 'page', arrival: { ad: false, social: false } }, content);
    await send({ type: 'tradeoff:signal', signal: 'checkout', total: 249.99, item: 'Aurora Wireless Earbuds' }, content);
    globalThis.__rulesReply = { ok: true, result: { rules: [], todayConfirmedTotal: null } };
    const first = await impulse();
    assert.deepEqual(first.rules, []);
    globalThis.__rulesReply = { ok: true, result: { rules: [rule], todayConfirmedTotal: null } };
    const second = await impulse();
    assert.deepEqual(second.rules, [{ name: 'Your Northwind Supply (demo) pause', seconds: 20 }], 'before the fix the stored cooldown was reused');
    assert.ok(second.cooldownSeconds >= 20 && second.cooldownEndsAt > Date.now() + 15_000);
  });

  it('the same rules: the stored cooldown is reused (a refresh never resets it)', async () => {
    const before = await impulse();
    const again = await impulse();
    assert.equal(again.cooldownEndsAt, before.cooldownEndsAt);
  });

  it('rules unknown (the offscreen document is slow): the stored cooldown is kept, rules included', async () => {
    const before = await impulse();
    globalThis.__rulesReply = { ok: false, error: { name: 'Error', message: 'down' } };
    const kept = await impulse();
    assert.equal(kept.cooldownEndsAt, before.cooldownEndsAt);
    assert.deepEqual(kept.rules, before.rules);
  });

  it('the rule switched off: scored again, without it', async () => {
    globalThis.__rulesReply = { ok: true, result: { rules: [{ ...rule, enabled: false }], todayConfirmedTotal: null } };
    assert.deepEqual((await impulse()).rules, []);
    globalThis.__rulesReply = undefined;
  });
});

describe('rules enforce their seconds at every impulse level, up to the cap (Remote Config)', () => {
  const DEMO = 'https://opportunity-cost-fe9d6.web.app/demo-store/checkout.html';
  let tab = 60;
  const fresh = async () => {
    tab += 1;
    const content = { id: ID, url: DEMO, tab: { id: tab, url: DEMO }, frameId: 0 };
    await send({ type: 'tradeoff:signal', signal: 'page', arrival: { ad: false, social: false } }, content);
    await send({ type: 'tradeoff:signal', signal: 'checkout', total: 249.99, item: 'Aurora Wireless Earbuds' }, content);
    return { id: ID, url: `${ORIGIN}/overlay.html?total=249.99`, tab: { id: tab, url: DEMO }, frameId: 3 };
  };
  const store = (o) => ({ id: 'r1', type: 'site_cooldown', enabled: true, seconds: 20, store: 'Northwind Supply (demo)', weekdaysOnly: false, ...o });
  const impulse = async (rules, boss = null) => {
    globalThis.__rulesReply = { ok: true, result: { rules, todayConfirmedTotal: 500 } };
    globalThis.__bossReply = { ok: true, result: boss };
    const { reply } = await send({ type: 'tradeoff:impulse' }, await fresh());
    return reply.result;
  };

  it('Low (score 10, no cooldown of its own) + a 20 s store rule: locked for 20 s', async () => {
    const r = await impulse([store()]);
    assert.equal(r.level, 'low');
    assert.equal(r.cooldownSeconds, 20);
    assert.ok(r.cooldownEndsAt > Date.now() + 18_000);
    assert.deepEqual(r.rules, [{ name: 'Your Northwind Supply (demo) pause', seconds: 20 }]);
  });

  it('several rules: added up to the 60 s cap', async () => {
    const rules = [store(), { id: 'r2', type: 'daily_cap', enabled: true, seconds: 30, amount: 100 }, store({ id: 'r3', seconds: 25 })];
    const r = await impulse(rules);
    assert.equal(r.cooldownSeconds, 60);
    assert.deepEqual(r.rules.map((x) => x.seconds), [20, 30, 10]);
  });

  it('boss_max_cooldown_seconds from Remote Config sets the cap; an invalid value falls back to 60', async () => {
    const rules = [store(), { id: 'r2', type: 'daily_cap', enabled: true, seconds: 30, amount: 100 }];
    assert.equal((await impulse(rules, { maxCooldownSeconds: 35 })).cooldownSeconds, 35);
    assert.equal((await impulse(rules, { maxCooldownSeconds: 'lots' })).cooldownSeconds, 50);
    globalThis.__rulesReply = undefined;
    globalThis.__bossReply = undefined;
  });
});

describe('the weekly check-in reminder (I5)', () => {
  const offscreen = { id: ID, url: `${ORIGIN}/offscreen.html` };
  const checkin = { day: 'sunday', time: '18:30', enabled: true };

  it('the offscreen document reports a check-in: a one-shot alarm at the next Sunday 18:30', async () => {
    const { reply } = await send({ type: 'tradeoff:checkin-settings', checkin }, offscreen);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    const alarm = globalThis.__alarms['tradeoff-checkin'];
    assert.equal(alarm.periodInMinutes, undefined, 'no weekly period: it would drift by an hour at a DST change');
    const when = new Date(alarm.when);
    assert.equal(when.getDay(), 0);
    assert.equal(`${when.getHours()}:${when.getMinutes()}`, '18:30');
    assert.ok(alarm.when > Date.now());
  });

  it('switched off or removed: the alarm is cleared', async () => {
    await send({ type: 'tradeoff:checkin-settings', checkin: { ...checkin, enabled: false } }, offscreen);
    assert.equal(globalThis.__alarms['tradeoff-checkin'], undefined);
    await send({ type: 'tradeoff:checkin-settings', checkin }, offscreen);
    await send({ type: 'tradeoff:checkin-settings', checkin: null }, offscreen);
    assert.equal(globalThis.__alarms['tradeoff-checkin'], undefined);
  });

  it('only the offscreen document can set it; a malformed check-in is refused', async () => {
    const page = await send({ type: 'tradeoff:checkin-settings', checkin }, contentSender);
    assert.match(page.reply.error.message, /expected the offscreen document/);
    const pop = await send({ type: 'tradeoff:checkin-settings', checkin }, popupSender);
    assert.match(pop.reply.error.message, /expected the offscreen document/);
    const bad = await send({ type: 'tradeoff:checkin-settings', checkin: { day: 'sunday', time: '7pm', enabled: true } }, offscreen);
    assert.match(bad.reply.error.message, /checkin: expected/);
    const extra = await send({ type: 'tradeoff:checkin-settings', checkin, url: 'https://evil.example' }, offscreen);
    assert.match(extra.reply.error.message, /url: not a field/);
    assert.equal(globalThis.__alarms['tradeoff-checkin'], undefined);
  });

  it('the alarm shows a notification; clicking it opens the dashboard’s agent', () => {
    globalThis.__onAlarm({ name: 'something-else' });
    assert.equal(globalThis.__notes.length, 0);
    globalThis.__onAlarm({ name: 'tradeoff-checkin' });
    assert.equal(globalThis.__notes.length, 1);
    assert.equal(globalThis.__notes[0][1].title, 'Your weekly TradeOff check-in');
    globalThis.__onNoteClick('tradeoff-checkin');
    assert.match(globalThis.__tabsCreated.at(-1).url, /#ask$/);
  });

  it('when it fires, the next one is scheduled a week on, at 18:30 local time (also across a DST change)', async () => {
    await send({ type: 'tradeoff:checkin-settings', checkin }, offscreen);
    const first = globalThis.__alarms['tradeoff-checkin'].when;
    globalThis.__onAlarm({ name: 'tradeoff-checkin', scheduledTime: first });
    await new Promise((r) => setTimeout(r, 20));
    const next = new Date(globalThis.__alarms['tradeoff-checkin'].when);
    assert.equal(next.getDay(), 0);
    assert.equal(`${next.getHours()}:${next.getMinutes()}`, '18:30', 'local wall-clock time, whatever the UTC offset');
    const days = Math.round((next.getTime() - first) / 86_400_000);
    assert.equal(days, 7);
  });

  it('switched off, a firing alarm schedules nothing more', async () => {
    await send({ type: 'tradeoff:checkin-settings', checkin: null }, offscreen);
    globalThis.__onAlarm({ name: 'tradeoff-checkin', scheduledTime: Date.now() });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(globalThis.__alarms['tradeoff-checkin'], undefined);
  });

  it('after an install or update, the setting is read again and the alarm set', async () => {
    assert.ok(globalThis.__onInstalled?.length >= 2, 'onInstalled also syncs the check-in');
    globalThis.__storedCheckin = checkin;
    for (const fn of globalThis.__onInstalled) fn({ reason: 'update' });
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(globalThis.__alarms['tradeoff-checkin']?.when > Date.now());
    globalThis.__storedCheckin = null;
    await send({ type: 'tradeoff:checkin-settings', checkin: null }, offscreen);
  });
});

describe('the popup: status cache (5 minutes) and pausing the active tab’s site', () => {
  const DEMO = 'http://localhost:5173/demo-store/checkout.html';
  const offscreen = { id: ID, url: `${ORIGIN}/offscreen.html` };
  const status = async () => (await send({ type: 'tradeoff:status' }, popupSender)).reply;
  const asks = () => globalThis.__statusAsks.splice(0);

  before(async () => {
    globalThis.__activeTab = { id: 9, url: DEMO, active: true };
    globalThis.__statusAsks = [];
    await chrome.storage.session.remove('popupAccount');
  });

  it('the first open reads the account in full; opening again within 5 minutes reads only the engine', async () => {
    const first = await status();
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.result.account.saves.total.count, 3);
    assert.deepEqual(asks(), ['tradeoff:status']);
    globalThis.__saves = 99; // Firestore changed, but the cache is fresh
    const second = await status();
    assert.deepEqual(asks(), ['tradeoff:engine-status'], 'no Firestore reads');
    assert.equal(second.result.account.saves.total.count, 3);
    assert.equal(second.result.account.displayName, 'Ana');
    assert.equal(second.result.engine.nano, 'ready', 'the engine part is always live');
  });

  it('after 5 minutes, the account is read in full again', async () => {
    const { popupAccount } = await chrome.storage.session.get('popupAccount');
    await chrome.storage.session.set({ popupAccount: { ...popupAccount, at: Date.now() - 5 * 60 * 1000 - 1 } });
    const reply = await status();
    assert.deepEqual(asks(), ['tradeoff:status']);
    assert.equal(reply.result.account.saves.total.count, 99);
  });

  it('a new decision, a tone change or a sign-in/out clears it', async () => {
    await status();
    asks();
    await send({ type: 'tradeoff:set-tone', tone: 'tough' }, popupSender);
    await status();
    assert.deepEqual(asks(), ['tradeoff:status'], 'after a tone change');
    await send({ type: 'tradeoff:auth-changed' }, offscreen);
    await status();
    assert.deepEqual(asks(), ['tradeoff:status'], 'after the sign-in broadcast');
    await send({ type: 'tradeoff:auth-changed' }, contentSender); // only the offscreen document's broadcast counts
    await status();
    assert.deepEqual(asks(), ['tradeoff:engine-status']);
  });

  it('signed out since it was cached: the popup shows signed out, and nothing is kept', async () => {
    await status();
    asks();
    globalThis.__signedIn = false;
    const reply = await status();
    assert.equal(reply.result.account.signedIn, false);
    assert.equal((await chrome.storage.session.get('popupAccount')).popupAccount, undefined);
    globalThis.__signedIn = true;
  });

  it('pause from the popup: stored by the active tab’s host, shown as paused, then resumed', async () => {
    const paused = await send({ type: 'tradeoff:pause-site', paused: true }, popupSender);
    assert.equal(paused.reply.ok, true, JSON.stringify(paused.reply));
    assert.deepEqual((await chrome.storage.local.get('pausedSites')).pausedSites, { 'localhost:5173': true });
    assert.equal((await status()).result.site.paused, true);
    const fromPage = await send({ type: 'tradeoff:pause-site', paused: false }, contentSender);
    assert.equal(fromPage.reply.ok, false, 'only the popup can pause');
    await send({ type: 'tradeoff:pause-site', paused: false }, popupSender);
    assert.deepEqual((await chrome.storage.local.get('pausedSites')).pausedSites, {});
    globalThis.__activeTab = { id: 9, url: 'https://news.example.com/', active: true };
    const unsupported = await send({ type: 'tradeoff:pause-site', paused: true }, popupSender);
    assert.equal(unsupported.reply.ok, false);
    globalThis.__activeTab = null;
  });
});

describe('the overlay from its per-session URL (use_dynamic_url)', () => {
  const SESSION = 'chrome-extension://8e70d0f0-2a83-460d-ae37-795f648f2811';
  const DEMO = 'https://opportunity-cost-fe9d6.web.app/demo-store/checkout.html';
  const tab = { id: 51, url: DEMO };

  it('is accepted as the overlay (its tab still has to be on an allowed site)', async () => {
    const { reply } = await send({ type: 'tradeoff:context' }, { id: ID, url: `${SESSION}/overlay.html?total=249.99`, tab, frameId: 4 });
    assert.equal(reply.ok, true, JSON.stringify(reply));
    const elsewhere = await send({ type: 'tradeoff:context' }, { id: ID, url: `${SESSION}/overlay.html?total=1`, tab: { id: 52, url: 'https://news.example.com/' }, frameId: 4 });
    assert.equal(elsewhere.reply.ok, false);
    assert.match(elsewhere.reply.error.message, /not on a built-in or enabled site/);
  });

  it('is never mistaken for a content script, and nothing else passes as the overlay', async () => {
    const asContent = await send({ type: 'tradeoff:signal', signal: 'tab-hidden' }, { id: ID, url: `${SESSION}/overlay.html?total=1`, tab, frameId: 4 });
    assert.equal(asContent.reply.ok, false, 'content-script messages from the overlay frame are refused');
    for (const url of [`${DEMO}?overlay.html`, `${SESSION}/popup.html`, 'chrome-extension://abcdefghijklmnop/overlay.html', `https://8e70d0f0-2a83-460d-ae37-795f648f2811/overlay.html`]) {
      const { reply } = await send({ type: 'tradeoff:context' }, { id: ID, url, tab, frameId: 4 });
      assert.equal(reply.ok, false, url);
    }
    const otherExtension = await send({ type: 'tradeoff:context' }, { id: 'someotherextensionid', url: `${SESSION}/overlay.html`, tab, frameId: 4 });
    assert.equal(otherExtension.reply, undefined, 'another extension is ignored outright');
  });
});

describe('the dashboard’s ping and the welcome page (onboarding)', () => {
  const dashboardTab = (origin) => ({ id: ID, origin, url: `${origin}/`, tab: { id: 77, url: `${origin}/` } });
  const ping = (message, sender) =>
    new Promise((resolve) => {
      const async = globalThis.__external(message, sender, resolve);
      if (async !== true) setTimeout(() => resolve('no reply'), 20);
    });

  it('the hosted dashboard (or the dev server) learns only installed, version and signed in', async () => {
    globalThis.__signedIn = true;
    for (const origin of ['https://test-project.web.app', 'http://localhost:5173']) {
      const reply = await ping({ type: 'tradeoff:ping' }, dashboardTab(origin));
      assert.deepEqual(reply, { ok: true, result: { installed: true, version: '0.1.0', signedIn: true } }, origin);
    }
    globalThis.__signedIn = false;
    assert.equal((await ping({ type: 'tradeoff:ping' }, dashboardTab('https://test-project.web.app'))).result.signedIn, false);
    globalThis.__signedIn = true;
  });

  it('a cold start answers "installed" at once; the sign-in state comes back as checking, then known', async () => {
    globalThis.__statusDelayMs = 2000; // the offscreen document takes 2 s to answer
    globalThis.__signedIn = true;
    const t0 = Date.now();
    const cold = await ping({ type: 'tradeoff:ping' }, dashboardTab('https://test-project.web.app'));
    const ms = Date.now() - t0;
    assert.deepEqual(cold, { ok: true, result: { installed: true, version: '0.1.0', signedIn: null } });
    assert.ok(ms < 1000, `answered in ${ms} ms, not after the offscreen document`);
    globalThis.__statusDelayMs = 0; // warm now
    const warm = await ping({ type: 'tradeoff:ping' }, dashboardTab('https://test-project.web.app'));
    assert.deepEqual(warm.result, { installed: true, version: '0.1.0', signedIn: true });
  });

  it('other sites, other messages and extra fields get nothing', async () => {
    assert.equal(await ping({ type: 'tradeoff:ping' }, dashboardTab('https://evil.example')), 'no reply');
    assert.equal(await ping({ type: 'tradeoff:ping' }, { ...dashboardTab('https://test-project.web.app'), tab: undefined }), 'no reply', 'not from a tab');
    const extra = await ping({ type: 'tradeoff:ping', uid: 'x' }, dashboardTab('https://test-project.web.app'));
    assert.equal(extra.ok, false);
    const other = await ping({ type: 'tradeoff:status' }, dashboardTab('https://test-project.web.app'));
    assert.equal(other?.ok ?? false, false, 'only the sign-in page may send anything else, and only a credential');
  });

  it('a first install opens the welcome page; an update or reload doesn’t', async () => {
    const before = globalThis.__tabsCreated.length;
    for (const fn of globalThis.__onInstalled) fn({ reason: 'update' });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(globalThis.__tabsCreated.filter((t) => /\/welcome$/.test(t.url)).length, 0);
    for (const fn of globalThis.__onInstalled) fn({ reason: 'install' });
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(globalThis.__tabsCreated.slice(before).filter((t) => /welcome/.test(t.url)), [{ url: 'https://test-project.web.app/welcome' }]);
  });
});

describe('light / dark', () => {
  const offscreen = { id: ID, url: `${ORIGIN}/offscreen.html` };

  it('the popup’s choice goes on to the offscreen document (users/{uid}.theme), checked', async () => {
    await send({ type: 'tradeoff:set-theme', theme: 'light' }, popupSender);
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:set-theme', theme: 'light', target: 'offscreen' });
    const bad = await send({ type: 'tradeoff:set-theme', theme: 'sepia' }, popupSender);
    assert.match(bad.reply.error.message, /theme: expected one of/);
    const extra = await send({ type: 'tradeoff:set-theme', theme: 'dark', css: 'body{}' }, popupSender);
    assert.match(extra.reply.error.message, /css: not a field/);
    const page = await send({ type: 'tradeoff:set-theme', theme: 'dark' }, contentSender);
    assert.match(page.reply.error.message, /expected the popup/);
  });

  it('the theme synced from Firestore is stored on this device; only the offscreen document can set it', async () => {
    const { reply } = await send({ type: 'tradeoff:theme-settings', theme: 'light' }, offscreen);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.equal((await chrome.storage.local.get('theme')).theme, 'light');
    const pop = await send({ type: 'tradeoff:theme-settings', theme: 'dark' }, popupSender);
    assert.match(pop.reply.error.message, /expected the offscreen document/);
    const page = await send({ type: 'tradeoff:theme-settings', theme: 'dark' }, contentSender);
    assert.match(page.reply.error.message, /expected the offscreen document/);
    const bad = await send({ type: 'tradeoff:theme-settings', theme: null }, offscreen);
    assert.match(bad.reply.error.message, /theme: expected one of/);
    assert.equal((await chrome.storage.local.get('theme')).theme, 'light');
  });
});

describe('lost decisions: the offscreen console hears about every one the background drops', () => {
  const decision = {
    decision: 'saved', amount: 249.99, goalId: 'g1', goalName: 'Trip', store: 'amazon.com', itemName: 'Earbuds',
    route: 'cloud', validated: true, daysDelayed: 16, percentOfRemaining: 16, intent: 'fomo', impulseLevel: 'high',
  };
  const notes = (start) => forwarded.slice(start).filter((m) => m.type === 'tradeoff:decision-lost');

  it('a good decision is passed on, with no lost note', async () => {
    const start = forwarded.length;
    const { reply } = await send({ type: 'tradeoff:decision', payload: decision }, overlaySender);
    assert.equal(reply.ok, true, JSON.stringify(reply));
    assert.deepEqual(forwarded.at(-1), { type: 'tradeoff:decision', payload: decision, target: 'offscreen' });
    assert.deepEqual(notes(start), []);
  });

  it('a decision that fails the checks: a note with the field and reason, never the values', async () => {
    const start = forwarded.length;
    const { reply } = await send({ type: 'tradeoff:decision', payload: { ...decision, impulseLevel: 'S3CRET', goalName: 'S3CRET trip' } }, overlaySender);
    assert.equal(reply.ok, false);
    await new Promise((r) => setTimeout(r, 0));
    const [note] = notes(start);
    assert.equal(note.target, 'offscreen');
    assert.match(note.reason, /^rejected by the background \(impulseLevel: expected one of low, medium, high, got another value\)$/);
    assert.doesNotMatch(JSON.stringify(notes(start)), /S3CRET|249/);
    assert.equal(forwarded.slice(start).some((m) => m.type === 'tradeoff:decision'), false, 'not saved');
  });

  it('from the wrong sender, or an overlay in a tab off the built-in and enabled sites: noted too', async () => {
    const start = forwarded.length;
    await send({ type: 'tradeoff:decision', payload: decision }, contentSender);
    const offSite = { ...overlaySender, tab: { id: 8, url: 'https://elsewhere.example.org/cart' } };
    await send({ type: 'tradeoff:decision', payload: decision }, offSite);
    await new Promise((r) => setTimeout(r, 0));
    const reasons = notes(start).map((n) => n.reason);
    assert.equal(reasons.length, 2, JSON.stringify(reasons));
    assert.match(reasons[0], /sender: expected the overlay, got a content script/);
    assert.match(reasons[1], /sender\.tab\.url: the tab is not on a built-in or enabled site/);
  });
});

describe('decision status on screen: the store-page toast and the popup log', () => {
  const decision = {
    decision: 'continued', amount: 249.99, goalId: 'g1', goalName: 'Trip', store: 'amazon.com', itemName: 'Earbuds',
    route: 'pending', validated: false, daysDelayed: 16, percentOfRemaining: 16, intent: 'planned', impulseLevel: 'high',
  };
  const offscreen = { id: ID, url: `${ORIGIN}/offscreen.html` };
  const tabStatuses = () => (globalThis.__tabMessages ?? []).filter((m) => m.message.type === 'tradeoff:decision-status');
  const popupLog = async () => (await send({ type: 'tradeoff:status' }, popupSender)).reply.result.decisions;

  it('saved: the tab hears "saved" (top frame only), and the popup lists it with no amounts or names', async () => {
    globalThis.__decisionReply = { ok: true, result: { saved: true, id: 'doc1' } };
    const before = tabStatuses().length;
    await send({ type: 'tradeoff:decision', payload: decision }, overlaySender);
    const [sent] = tabStatuses().slice(before);
    assert.equal(sent.tabId, 7);
    assert.deepEqual(sent.options, { frameId: 0 });
    assert.deepEqual(Object.keys(sent.message.entry).sort(), ['at', 'kind', 'reason', 'status']);
    assert.deepEqual([sent.message.entry.kind, sent.message.entry.status], ['continued', 'saved']);
    const [latest] = await popupLog();
    assert.deepEqual([latest.kind, latest.status, latest.reason], ['continued', 'saved', null]);
    assert.doesNotMatch(JSON.stringify(await popupLog()), /249|Earbuds|Trip|amazon|doc1/);
  });

  it('signed out, rules refused, rejected by checks: each shown with its reason', async () => {
    globalThis.__decisionReply = { ok: true, result: { saved: false, reason: 'signed-out' } };
    await send({ type: 'tradeoff:decision', payload: decision }, overlaySender);
    assert.equal(tabStatuses().at(-1).message.entry.reason, 'signed-out');
    globalThis.__decisionReply = { ok: true, result: { saved: false, reason: 'error', error: 'permission-denied' } };
    await send({ type: 'tradeoff:decision', payload: decision }, overlaySender);
    assert.equal(tabStatuses().at(-1).message.entry.reason, 'rules');
    await send({ type: 'tradeoff:decision', payload: { ...decision, impulseLevel: 'extreme' } }, overlaySender);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual([tabStatuses().at(-1).message.entry.status, tabStatuses().at(-1).message.entry.reason], ['not-saved', 'checks']);
    assert.deepEqual((await popupLog()).slice(0, 3).map((d) => d.reason), ['checks', 'rules', 'signed-out']);
  });

  it('a timeout shows "still trying", then the end of the write when the offscreen document reports it', async () => {
    globalThis.__decisionReply = { ok: true, result: { saved: false, reason: 'queued', id: 'late1' } };
    await send({ type: 'tradeoff:decision', payload: decision }, overlaySender);
    assert.deepEqual([tabStatuses().at(-1).message.entry.status, tabStatuses().at(-1).message.entry.reason], ['pending', 'timeout']);
    const { reply } = await send({ type: 'tradeoff:decision-settled', id: 'late1', saved: true, code: null }, offscreen);
    assert.deepEqual(reply.result, { updated: true });
    assert.equal(tabStatuses().at(-1).message.entry.status, 'saved');
    const page = await send({ type: 'tradeoff:decision-settled', id: 'late1', saved: true, code: null }, contentSender);
    assert.match(page.reply.error.message, /expected the offscreen document/);
  });

  it('a tab that was navigating gets the status from its next page, once', async () => {
    await send({ type: 'tradeoff:decision-status' }, contentSender); // earlier tests' Buy anyway, shown once more
    globalThis.__decisionReply = { ok: true, result: { saved: true, id: 'doc2' } };
    globalThis.__tabsFail = true;
    await send({ type: 'tradeoff:decision', payload: { ...decision, decision: 'saved' } }, overlaySender);
    globalThis.__tabsFail = false;
    const first = await send({ type: 'tradeoff:decision-status' }, contentSender);
    assert.deepEqual(first.reply.result.entries.map((e) => [e.kind, e.status]), [['saved', 'saved']]);
    const again = await send({ type: 'tradeoff:decision-status' }, contentSender);
    assert.deepEqual(again.reply.result.entries, []);
    const other = await send({ type: 'tradeoff:decision-status' }, { ...contentSender, tab: { id: 9, url: AMAZON_CART } });
    assert.deepEqual(other.reply.result.entries, []);
  });

  it('a skipped checkout is logged for the popup; unknown reasons are rejected', async () => {
    await send({ type: 'tradeoff:checkout-skipped', reason: 'no-total' }, contentSender);
    const [latest] = await popupLog();
    assert.deepEqual([latest.kind, latest.status, latest.reason], ['skipped', 'skipped', 'no-total']);
    const bad = await send({ type: 'tradeoff:checkout-skipped', reason: 'because' }, contentSender);
    assert.equal(bad.reply.ok, false);
    const fromOverlayFrame = await send({ type: 'tradeoff:checkout-skipped', reason: 'no-total' }, overlaySender);
    assert.match(fromOverlayFrame.reply.error.message, /expected a content script/);
    globalThis.__decisionReply = undefined;
  });
});
