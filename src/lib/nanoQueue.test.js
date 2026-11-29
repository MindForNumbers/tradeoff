import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { NANO_PRIORITY, createNanoQueue } from './nanoQueue.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('one Gemini Nano queue with priorities (dashboard)', () => {
  it('the order is the user’s question, the check-in, Wrapped, then the Coach', () => {
    assert.deepEqual(Object.keys(NANO_PRIORITY).sort((a, b) => NANO_PRIORITY[a] - NANO_PRIORITY[b]), ['question', 'checkin', 'wrapped', 'coach']);
  });

  it('one job at a time; when it releases, the highest-priority waiting job goes next (oldest first)', async () => {
    const q = createNanoQueue();
    const order = [];
    const first = await q.acquire('coach'); // running when the others arrive
    const waits = ['coach', 'wrapped', 'checkin', 'question', 'wrapped'].map((kind, i) =>
      q.acquire(kind).then(async (release) => {
        order.push(`${kind}${i}`);
        await tick(1);
        release();
      })
    );
    assert.deepEqual(q.snapshot().waiting, ['question', 'checkin', 'wrapped', 'wrapped', 'coach']);
    assert.equal(q.snapshot().holder, 'coach', 'a running prompt is never cut off');
    first();
    await Promise.all(waits);
    assert.deepEqual(order, ['question3', 'checkin2', 'wrapped1', 'wrapped4', 'coach0']);
    assert.equal(q.snapshot().holder, null);
  });

  it('a user question that arrives while Wrapped and the Coach wait goes before them', async () => {
    const q = createNanoQueue();
    const order = [];
    const run = (kind) => q.acquire(kind).then(async (release) => { order.push(kind); await tick(2); release(); });
    const jobs = [run('wrapped'), run('coach'), run('coach')];
    await tick(1); // Wrapped is running
    jobs.push(run('question'));
    await Promise.all(jobs);
    assert.deepEqual(order, ['wrapped', 'question', 'coach', 'coach']);
  });

  it('waiting too long resolves null (the caller uses its cloud or code fallback) and leaves the queue', async () => {
    const q = createNanoQueue();
    const release = await q.acquire('question');
    assert.equal(await q.acquire('coach', { timeoutMs: 20 }), null);
    assert.deepEqual(q.snapshot().waiting, []);
    release();
    release(); // twice is harmless
    const again = await q.acquire('coach', { timeoutMs: 20 });
    assert.equal(typeof again, 'function');
    again();
  });

  it('the check-in starts only after Wrapped and the Coach have settled', async () => {
    const q = createNanoQueue();
    const events = [];
    const doneWrapped = q.track('wrapped');
    const doneCoach = q.track('coach');
    const settled = q.settled(['wrapped', 'coach'], { timeoutMs: 500 }).then((ok) => events.push(`check-in may start (${ok})`));
    await tick(5);
    events.push('wrapped done');
    doneWrapped();
    await tick(5);
    assert.deepEqual(events, ['wrapped done'], 'still waiting for the Coach');
    doneCoach();
    doneCoach(); // done twice counts once
    await settled;
    assert.deepEqual(events, ['wrapped done', 'check-in may start (true)']);
  });

  it('the grace period lets jobs rendered at the same time register first; nothing to wait for: at once', async () => {
    const q = createNanoQueue();
    const waiting = q.settled(['wrapped'], { graceMs: 20, timeoutMs: 200 });
    const done = q.track('wrapped'); // registers during the grace period
    let resolved = false;
    waiting.then(() => { resolved = true; });
    await tick(40);
    assert.equal(resolved, false);
    done();
    assert.equal(await waiting, true);
    assert.equal(await createNanoQueue().settled(['coach']), true);
    assert.equal(await createNanoQueue().settled(['coach'], { timeoutMs: 10 }), true);
  });

  it('a job that never finishes doesn’t hold the check-in forever', async () => {
    const q = createNanoQueue();
    q.track('coach');
    assert.equal(await q.settled(['coach'], { timeoutMs: 20 }), false);
  });
});

describe('the engine uses the queue, and the kill switch covers every on-device prompt', () => {
  const engine = readFileSync(new URL('./opportunityCostEngine.js', import.meta.url), 'utf8');
  const body = (start) => {
    const from = engine.indexOf(start);
    assert.ok(from >= 0, start);
    return engine.slice(from, engine.indexOf('\n  }\n', from));
  };

  it('Wrapped, the Coach and the agent hold the queue as their kind; the agent passes question or checkin', () => {
    assert.match(body('export async function runWrappedSummary'), /withNano\('wrapped'/);
    assert.match(body('export async function runCoachReason'), /withNano\('coach'/);
    assert.match(body('export async function runAgent'), /nanoQueue\.acquire\(kind/);
    assert.match(engine, /runAgent\(question, data, \{ showStores = false, kind = 'question' \} = \{\}\)/);
    const panel = readFileSync(new URL('../components/AgentPanel.jsx', import.meta.url), 'utf8');
    assert.match(panel, /kind: checkin \? 'checkin' : 'question'/);
    assert.match(panel, /nanoQueue\.settled\(\['wrapped', 'coach'\]/);
    assert.doesNotMatch(engine, /agentActive|waitForAgentIdle/, 'the old busy-wait is gone');
  });

  it('the agent releases Nano before it falls back to the cloud', () => {
    const agent = body('export async function runAgent');
    assert.equal((agent.match(/finally \{\n\s+releaseNano\(\);/g) ?? []).length, 2, 'compose and the tool loop');
  });

  it('engine_on_device_enabled switched off: every on-device prompt is skipped, the devil’s advocate rephrasing too', () => {
    for (const fn of ['export async function pickTotalOnDevice', 'export async function describeUrgencyOnDevice', 'export async function runCoachReason', 'export async function rephraseOnDevice']) {
      assert.match(body(fn), /config\.onDeviceEnabled/, fn);
    }
    assert.match(body('export async function rephraseOnDevice'), /if \(!config\.onDeviceEnabled\) return \{ text: fact\.text, source: 'code' \}/);
    assert.match(body('export async function runWrappedSummary'), /config\.onDeviceEnabled \?/);
    assert.match(body('export async function runAgent'), /if \(!config\.onDeviceEnabled\) return 'disabled'/);
  });
});
