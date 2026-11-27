import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// TradeOff must never place an order or submit a form for the shopper.
const files = ['content.js', 'detect.js', 'adapters.js', 'shopifyCheckout.js', 'orderPage.js', 'overlay.js', 'toast.js', 'stale.js', 'goalBar.js', 'productPage.js', 'urgency.js', 'urgencyPill.js'].map((f) => [
  f,
  readFileSync(new URL(`./${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''),
]);

describe('safety: the content script never acts for the shopper', () => {
  it('never clicks, submits or dispatches events', () => {
    for (const [name, code] of files) {
      assert.ok(!/\.click\(\)/.test(code), `${name}: .click()`);
      assert.ok(!/\.submit\(\)|requestSubmit\(/.test(code), `${name}: submit`);
      assert.ok(!/dispatchEvent\(/.test(code), `${name}: dispatchEvent`);
    }
  });

  it('only reads the store (GET /cart.js and the product JSON), never posts to it', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    const fetches = [...content.matchAll(/fetch\(([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(fetches, [
      "'/cart.js', { credentials: 'same-origin', headers: { Accept: 'application/json' } }",
      "jsonUrl, { credentials: 'same-origin', headers: { Accept: 'application/json' } }",
    ]);
    assert.match(content, /const jsonUrl = shopifyProductJsonUrl\(pageUrl\);/, 'a same-origin /products/<handle>.js path');
    assert.match(content, /productUrl\.origin !== location\.origin/, 'a grid card’s product JSON only from this store');
    assert.match(content, /\.load\(shopifyProductJsonUrl\(productUrl\)\)/, 'as a /products/<handle>.js path');
    for (const [name, code] of files.filter(([n]) => n !== 'content.js')) assert.ok(!/\bfetch\(/.test(code), `${name}: fetch`);
  });

  it('blocks a click only after the overlay really opened', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    const intercept = content.slice(content.indexOf('function intercept('), content.indexOf('const onClick'));
    assert.ok(intercept.indexOf('if (!opened) return;') < intercept.lastIndexOf('block(event)'), 'block() comes after the overlay opened');
    assert.match(intercept, /if \(!result\.total\) \{[\s\S]*?return;/, 'no total: let it through');
  });

  it('on the checkout (payment) page, every input listener returns before looking at the event', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    for (const name of ['onPointerDown', 'onClick', 'onKeyDown', 'onSubmit', 'onApproach', 'onCartChange', 'onBarEnter', 'onBarLeave', 'onBarDismiss', 'onBoxChange']) {
      const start = content.indexOf(`const ${name} = safe((event) => {`);
      assert.ok(start >= 0, `${name} found`);
      const body = content.slice(start, content.indexOf('});', start));
      const guard = body.indexOf('onPaymentPage()');
      assert.ok(guard > 0, `${name} checks onPaymentPage()`);
      const afterBrace = body.indexOf('{') + 1;
      const firstUse = body.slice(afterBrace).search(/\bevent\b/) + afterBrace;
      assert.ok(firstUse > afterBrace && guard < firstUse, `${name}: the payment-page check comes before the event is used`);
      assert.match(body.slice(0, body.indexOf('\n', body.indexOf('onPaymentPage()'))), /return;/, `${name} returns there`);
    }
  });

  it('the last-chance code never reads form fields or listens to the page', () => {
    const code = files.find(([n]) => n === 'shopifyCheckout.js')[1];
    assert.ok(!/\.value\b/.test(code), 'no .value');
    assert.ok(!/addEventListener|querySelector[^(]*\(\s*['"`][^'"`]*(input|select|textarea)/.test(code), 'no listeners, no field selectors');
  });

  it('the only navigation is back to the cart, after Save on the checkout page', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    const navigations = [...content.matchAll(/location\.(assign|replace|href\s*=)\(?([^);]*)/g)].map((m) => `${m[1]}(${m[2]})`);
    assert.deepEqual(navigations, ['assign(cartUrl)']);
    assert.match(content, /const cartUrl = new URL\('\/cart', location\.origin\)\.href;/);
  });

  it('"shown" is recorded only from the overlay’s onShown, never when a cart or checkout is detected', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    const lastChance = content.slice(content.indexOf('async function openLastChance('), content.indexOf('function watchCarts('));
    const onShownAt = lastChance.indexOf('const onShown = async () => {');
    const writeAt = lastChance.indexOf('withLastChance(');
    assert.ok(onShownAt > 0 && writeAt > onShownAt && writeAt < lastChance.indexOf('showOverlay(summary'), 'withLastChance only inside onShown');
    assert.equal(content.split('withLastChance(').length - 1, 1, 'written in one place');
    const calls = [...content.matchAll(/rememberCartOverlay\(/g)].map((m) => m.index);
    const definition = content.indexOf('function rememberCartOverlay(');
    const uses = calls.filter((i) => i !== definition + 'function '.length);
    assert.equal(uses.length, 1, 'one call');
    assert.match(content.slice(uses[0] - 200, uses[0]), /showOverlay\(result\.total, result\.item, \(\) => \{/, 'inside the onShown callback');
  });

  it('on an order confirmation page nothing is intercepted, and only the order total is sent', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    assert.match(content, /const onPaymentPage = \(\) => pageType === 'payment' \|\| pageType === 'confirmation';/);
    assert.match(content, /pageType !== 'payment' && pageType !== 'confirmation'/, 'active() is false there');
    const sends = [...content.matchAll(/send\(\{ type: MSG_ORDER_CONFIRMED([^}]*)\}\)/g)].map((m) => m[1].trim());
    assert.deepEqual(sends, [', total: orderTotal']);
    const orderPage = files.find(([n]) => n === 'orderPage.js')[1];
    assert.ok(!/\.value\b|addEventListener|innerText/.test(orderPage), 'orderPage.js reads no fields and no page text');
  });

  it('with the amount from the checkout button label, the items still come from /cart.js', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    assert.match(content, /source: 'checkout button label', item: store\.kind === 'shopify' \? shopifyCart\.read\(\)\?\.item/);
  });

  it('the product-page layer sends no page data: the goal request has no fields; urgency sends only kind and snippet', () => {
    const content = files.find(([n]) => n === 'content.js')[1];
    assert.deepEqual([...content.matchAll(/send\(\{ type: MSG_GOAL_PREVIEW([^}]*)\}\)/g)].map((m) => m[1].trim()), ['']);
    const urgencySends = [...content.matchAll(/send\(\{ type: MSG_DESCRIBE_URGENCY, ([^\n]*)\)\n/g)].map((m) => m[1]);
    assert.deepEqual(urgencySends, ['candidates: batch.map((c) => ({ kind: c.kind, text: c.text })) }']);
  });

  it('the goal bar, the urgency pill and the pattern checks only read text, never take focus by themselves, and use textContent', () => {
    for (const name of ['goalBar.js', 'urgency.js', 'urgencyPill.js']) {
      const code = files.find(([n]) => n === name)[1];
      assert.ok(!/\.value\b/.test(code), `${name}: no .value`);
      assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(code), `${name}: no HTML strings`);
      assert.ok(!/chrome\.|sendMessage/.test(code), `${name}: no messaging`);
    }
    assert.ok(!/\.focus\(/.test(files.find(([n]) => n === 'goalBar.js')[1]), 'the bar never focuses anything');
    // The pill only moves focus back to itself when its own list is closed with Escape.
    const pill = files.find(([n]) => n === 'urgencyPill.js')[1];
    assert.deepEqual([...pill.matchAll(/(\S+)\.focus\(/g)].map((m) => m[1]), ['parts?.pill']);
    assert.match(files.find(([n]) => n === 'goalBar.js')[1], /pointer-events: none/);
  });
});

describe('safety: urgency and the goal preview never reach the cloud or Firestore', () => {
  const engine = readFileSync(new URL('../../src/lib/opportunityCostEngine.js', import.meta.url), 'utf8');
  const offscreen = readFileSync(new URL('../offscreen/main.js', import.meta.url), 'utf8');
  const body = (code, start) => {
    const from = code.indexOf(start);
    assert.ok(from >= 0, start);
    let depth = 0;
    for (let i = code.indexOf('{', from); i < code.length; i += 1) {
      if (code[i] === '{') depth += 1;
      else if (code[i] === '}' && --depth === 0) return code.slice(from, i + 1);
    }
    return code.slice(from);
  };

  it('Gemini Nano on this device only: no cloud route, template or fetch', () => {
    const fn = body(engine, 'export async function describeUrgencyOnDevice(');
    assert.match(fn, /generateOnDevice\(buildUrgencyPrompt\(candidates\)\)/);
    assert.ok(!/runInCloud|getTemplateGenerativeModel|runEngine|runOpportunityCostEngine|fetch\(|PREFER_IN_CLOUD|ONLY_IN_CLOUD/.test(fn));
  });

  it('the offscreen handlers only read: no Firestore write, nothing logged but the reason', () => {
    const preview = body(offscreen, 'async function goalPreview(');
    assert.ok(!/setDoc|addDoc|updateDoc|deleteDoc|writeBatch|recordDecision/.test(preview));
    const route = offscreen.slice(offscreen.indexOf('message.type === MSG_DESCRIBE_URGENCY'), offscreen.indexOf('message.type === MSG_BOSS_CONFIG'));
    assert.match(route, /work = describeUrgencyOnDevice\(request\.candidates\)/);
    assert.ok(!/setDoc|addDoc|updateDoc|recordDecision|candidates\)\s*;?\s*console/.test(route));
    assert.match(route, /urgency messages described on this device: \$\{result\.reason\}/);
  });
});

describe('safety (I4b): the devil’s advocate line stays on the device; rules only add friction', () => {
  const engine = readFileSync(new URL('../../src/lib/opportunityCostEngine.js', import.meta.url), 'utf8');
  const offscreen = readFileSync(new URL('../offscreen/main.js', import.meta.url), 'utf8');
  const overlay = readFileSync(new URL('../overlay/Overlay.jsx', import.meta.url), 'utf8');
  const background = readFileSync(new URL('./background.js', import.meta.url), 'utf8');
  const fn = (code, start) => {
    const from = code.indexOf(start);
    assert.ok(from >= 0, start);
    let depth = 0;
    for (let i = code.indexOf('{', from); i < code.length; i += 1) {
      if (code[i] === '{') depth += 1;
      else if (code[i] === '}' && --depth === 0) return code.slice(from, i + 1);
    }
    return code.slice(from);
  };

  it('the rephrasing has no cloud route', () => {
    const body = fn(engine, 'export async function rephraseOnDevice(');
    assert.match(body, /generateOnDevice\(buildRephrasePrompt\(fact\)\)/);
    assert.ok(!/getTemplateGenerativeModel|runInCloud|templateId|fetch\(/.test(body));
  });

  it('the offscreen handlers only read; the overlay sends no fields (the store comes from the tab)', () => {
    for (const name of ['async function rules(', 'async function devilsAdvocate(']) {
      assert.ok(!/setDoc|addDoc|updateDoc|deleteDoc|writeBatch|recordDecision/.test(fn(offscreen, name)), name);
    }
    assert.match(overlay, /chrome\.runtime\.sendMessage\(\{ type: MSG_DEVILS_ADVOCATE \}\)/);
  });

  it('Boss Mechanics: rules go through applyRules (which only adds) on top of the score’s cooldown', () => {
    assert.match(background, /applyRules\(cooldownSeconds\(level, config\), matched \?\? \[\], config\.maxCooldownSeconds\)/);
    const apply = fn(readFileSync(new URL('../../src/lib/coachRules.js', import.meta.url), 'utf8'), 'export function applyRules(');
    assert.ok(!/seconds\s*-=|seconds = Math\.min\(seconds,|seconds = 0/.test(apply), 'never lowers the cooldown');
  });
});

describe('bug fixes: order confirmations', () => {
  it('the offscreen document counts a just-made decision (server time estimated), and the content script remembers pages by hash', () => {
    const offscreen = readFileSync(new URL('../offscreen/userData.js', import.meta.url), 'utf8');
    assert.match(offscreen, /createdAt: d\.get\('createdAt', \{ serverTimestamps: 'estimate' \}\)/);
    const content = files.find(([n]) => n === 'content.js')[1];
    assert.match(content, /const key = await confirmationPageKey\(location\.href\);/);
    assert.ok(!/\$\{location\.host\}\|\$\{orderTotal/.test(content), 'no store|total memory');
  });
});

describe('safety (I5): the agent proposes; only Apply writes; the cloud gets reduced results', () => {
  const engine = readFileSync(new URL('../../src/lib/opportunityCostEngine.js', import.meta.url), 'utf8');
  const panel = readFileSync(new URL('../../src/components/AgentPanel.jsx', import.meta.url), 'utf8');

  it('the cloud route sends the question and the reduced tool results, never the full ones', () => {
    const start = engine.indexOf('export async function runAgent(');
    const body = engine.slice(start, engine.indexOf('/* ---------- helpers ---------- */', start));
    assert.match(body, /functionResponse: \{ name: f\.name, response: f\.result \}/);
    assert.match(body, /runAgentLoop\(\{ step, data, route: 'cloud', showStores, log, question, \.\.\.loopRoute \}\)/);
    assert.match(body, /runAgentLoop\(\{ step, data, route: 'on-device', log, question, \.\.\.loopRoute \}\)/);
    assert.ok(!/getTemplateGenerativeModel/.test(body.slice(0, body.indexOf("route: 'on-device'"))), 'the on-device part never calls the cloud');
    // A premise sentence that names a store goes to the cloud only with the store-names setting on.
    assert.match(body, /const premiseForCloud = routed\.premise && \(showStores \|\| !\[\.\.\.stores\]\.some\(\(st\) => routed\.premise\.includes\(st\)\)\) \? routed\.premise : null;/);
  });

  it('the dashboard writes only from Apply (applyProposal) or the cloud-store-names switch', () => {
    const writes = [...panel.matchAll(/\b(saveRules|saveMonthlySavings|createGoal|saveCheckin|saveAgentCloudStores)\(/g)].map((m) => m[1]);
    assert.deepEqual(writes, ['saveAgentCloudStores']);
    assert.match(panel, /await applyProposal\(proposal, \{ uid, rules, writers: WRITERS \}\);/);
    const apply = panel.slice(panel.indexOf('function ActionCard('));
    assert.ok(apply.indexOf('applyProposal(') > apply.indexOf('const apply = async () => {'), 'only inside the Apply handler');
  });

  it('the agent modules have no writer', () => {
    for (const f of ['agent.js', 'agentTools.js']) {
      const code = readFileSync(new URL(`../../src/lib/${f}`, import.meta.url), 'utf8');
      assert.ok(!/firebase\/firestore|setDoc|addDoc|updateDoc|deleteDoc/.test(code), f);
    }
  });
});
