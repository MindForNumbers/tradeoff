import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { installBrowser, until } from '../../test/browserGlobals.mjs';

/*
 * The toolbar popup, rendered for real (React in jsdom), talking to the real background
 * service worker listener. chrome.tabs.query stands in for the activeTab grant: it reports
 * the tab the popup was opened on (a toolbar click in Chrome). Replaces the end-to-end popup
 * checks, which couldn't grant activeTab without a real toolbar click.
 */

const ID = 'kcegoipihmgmfdcpflnlbafjcbgbkgnm';
const ORIGIN = `chrome-extension://${ID}`;
const DEMO_CHECKOUT = 'http://localhost:5173/demo-store/checkout.html';
const popupSender = { id: ID, url: `${ORIGIN}/popup.html` };

let activeTabUrl = DEMO_CHECKOUT;
const created = [];
const local = {};
const listeners = [];
let window;
let root;
let act;

function chromeStub() {
  const area = (data) => ({
    get: async (k) => (typeof k === 'string' ? { [k]: data[k] } : { ...data }),
    set: async (o) => Object.assign(data, structuredClone(o)),
    remove: async (k) => { delete data[k]; },
  });
  return {
    runtime: {
      id: ID,
      getURL: (p) => `${ORIGIN}/${p}`,
      getContexts: async () => [{ documentUrl: `${ORIGIN}/offscreen.html` }],
      onMessage: { addListener: (fn) => listeners.push(fn), removeListener: (fn) => listeners.splice(listeners.indexOf(fn), 1) },
      onMessageExternal: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
      // The popup's messages go to the background's listener (the first one registered) as if
      // sent from popup.html; the background's own messages to the offscreen document get a
      // "not answering" reply, so the popup shows no account and says the engine isn't responding.
      sendMessage: (message) => {
        if (message?.target === 'offscreen') return Promise.resolve({ ok: false, error: { name: 'Test', message: 'no offscreen document in this test' } });
        return new Promise((resolve) => {
          const async = listeners[0](message, popupSender, resolve);
          if (async !== true) resolve(undefined);
        });
      },
    },
    offscreen: { createDocument: async () => {} },
    storage: { session: area({}), local: area(local), onChanged: { addListener: () => {} } },
    tabs: {
      query: async ({ active }) => (active ? [{ id: 7, url: activeTabUrl, active: true }] : []),
      create: async (o) => created.push(o),
      sendMessage: async () => {},
      onRemoved: { addListener: () => {} },
    },
    permissions: { getAll: async () => ({ origins: [] }), onAdded: { addListener: () => {} }, onRemoved: { addListener: () => {} }, request: async () => false },
    scripting: { getRegisteredContentScripts: async () => [], registerContentScripts: async () => {}, unregisterContentScripts: async () => {}, executeScript: async () => {} },
    alarms: { create: async () => {}, clear: async () => true, onAlarm: { addListener: () => {} } },
    notifications: { create: () => {}, clear: () => {}, onClicked: { addListener: () => {} } },
    management: { getSelf: async () => ({ installType: 'normal' }) },
  };
}

// The background's logs are expected here; React's act() notice for a reply that lands between
// two polls is too (everything is still checked after it).
const quiet = (fn) => async (...args) => {
  const { info, warn, error } = console;
  console.info = () => {};
  console.warn = () => {};
  console.error = (...a) => (/not wrapped in act/.test(String(a[0])) ? undefined : error(...a));
  try {
    return await fn(...args);
  } finally {
    Object.assign(console, { info, warn, error });
  }
};

const text = () => window.document.body.textContent;
const pauseSwitch = () => window.document.querySelector('[role="switch"]');

async function renderPopup() {
  if (root) await act(async () => root.unmount());
  const container = window.document.getElementById('root');
  const { createRoot } = await import('react-dom/client');
  const { createElement } = await import('react');
  const { default: Popup } = await import('./Popup.jsx');
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(Popup));
  });
  await settle(() => window.document.querySelector('main[aria-busy="false"]'), 'the status');
}

// Polls inside act(), so React's async state updates (replies from the background) are flushed.
const settle = (check, what) => until(async () => {
  await act(() => new Promise((r) => setTimeout(r, 10)));
  return check();
}, 2000, what);

const click = async (el) => {
  await act(async () => el.dispatchEvent(new window.MouseEvent('click', { bubbles: true })));
  await act(() => new Promise((r) => setTimeout(r, 20))); // the background's reply
};

before(
  quiet(async () => {
    window = installBrowser('<!doctype html><html><body><div id="root"></div></body></html>', 'https://popup.test/popup.html');
    window.close = () => created.push({ closed: true });
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const error = console.error;
    console.error = (...a) => (/not wrapped in act/.test(String(a[0])) ? undefined : error(...a));
    globalThis.chrome = chromeStub();
    await import('../src/background.js'); // registers the real listener first
    ({ act } = await import('react'));
  })
);

after(() => root?.unmount());

describe('the toolbar popup (rendered) with the real background', () => {
  it('on a built-in store: the pause switch for that site, off, and Open dashboard', quiet(async () => {
    await renderPopup();
    assert.match(text(), /Pause TradeOff on this site/);
    assert.match(text(), /On for localhost:5173\./);
    assert.equal(pauseSwitch().getAttribute('aria-checked'), 'false');
    assert.ok([...window.document.querySelectorAll('button')].some((b) => /Open dashboard/.test(b.textContent)));
  }));

  it('the switch pauses the site the tab is on (stored by host), and the popup shows it', quiet(async () => {
    await click(pauseSwitch());
    await settle(() => pauseSwitch().getAttribute('aria-checked') === 'true' && local.pausedSites?.['localhost:5173'] === true, 'the pause');
    assert.deepEqual(local.pausedSites, { 'localhost:5173': true });
    assert.match(text(), /Off on localhost:5173\. Checkouts go straight through\./);
    await renderPopup(); // opening the popup again: still paused (read back from the background)
    assert.equal(pauseSwitch().getAttribute('aria-checked'), 'true');
  }));

  it('turning it back on removes the site from the paused list', quiet(async () => {
    await click(pauseSwitch());
    await settle(() => pauseSwitch().getAttribute('aria-checked') === 'false', 'the resume');
    assert.deepEqual(local.pausedSites, {});
  }));

  it('Open dashboard opens the dashboard in a new tab and closes the popup', quiet(async () => {
    const button = [...window.document.querySelectorAll('button')].find((b) => /Open dashboard/.test(b.textContent));
    await click(button);
    assert.match(created.at(-2)?.url ?? '', /^https:\/\/test-project\.web\.app\/$/);
    assert.deepEqual(created.at(-1), { closed: true });
  }));

  it('on a page TradeOff can’t run on: no pause switch, and a plain explanation', quiet(async () => {
    activeTabUrl = 'chrome://newtab/';
    await renderPopup();
    assert.equal(pauseSwitch(), null);
    assert.match(text(), /TradeOff can't run on this page/);
    activeTabUrl = DEMO_CHECKOUT;
  }));

  it('the background refuses to pause a page TradeOff doesn’t run on', quiet(async () => {
    activeTabUrl = 'https://news.example.com/';
    const reply = await chrome.runtime.sendMessage({ type: 'tradeoff:pause-site', paused: true });
    assert.equal(reply.ok, false);
    assert.equal(reply.error.name, 'UnsupportedSite');
    assert.equal(local.pausedSites?.['news.example.com'], undefined);
    activeTabUrl = DEMO_CHECKOUT;
  }));
});
