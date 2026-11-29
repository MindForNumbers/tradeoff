/*
 * One queue for Gemini Nano on the dashboard, with priorities:
 *   question (the user's own question) > checkin (the daily check-in) > wrapped > coach
 * Only one job holds Nano at a time. When it releases, the waiting job with the highest
 * priority goes next (oldest first within a priority). A running prompt is never cut off:
 * Chrome's Prompt API can't be cancelled through the SDK, so a higher-priority job waits for it.
 *
 * track(kind) marks a job as started before it even reaches the queue (the Wrapped card and
 * the Coach call it before loading the engine), so settled() can wait for them: the daily
 * check-in starts only after Wrapped and the Coach reasons are done.
 *
 * Pure: no Firebase, no Chrome APIs (unit-tested in nanoQueue.test.js).
 */

export const NANO_PRIORITY = Object.freeze({ question: 0, checkin: 1, wrapped: 2, coach: 3 });

export function createNanoQueue() {
  let holder = null; // { kind }
  let seq = 0;
  const waiting = []; // { kind, priority, seq, resolve, timer }
  const tracked = new Map(); // kind -> number of jobs started and not done
  const settleWaiters = new Set(); // { kinds, resolve, timer }

  const priorityOf = (kind) => NANO_PRIORITY[kind] ?? Number.MAX_SAFE_INTEGER;

  function grant(entry) {
    holder = { kind: entry.kind };
    let released = false;
    entry.resolve(() => {
      if (released) return; // releasing twice is harmless
      released = true;
      holder = null;
      next();
    });
  }

  function next() {
    if (holder || waiting.length === 0) return;
    waiting.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
    const entry = waiting.shift();
    clearTimeout(entry.timer);
    grant(entry);
  }

  /**
   * Waits for Nano. Resolves with a release() function once this job holds it, or with null if
   * `timeoutMs` passes first (the caller then uses its cloud or code fallback).
   */
  function acquire(kind, { timeoutMs = 60_000 } = {}) {
    return new Promise((resolve) => {
      const entry = { kind, priority: priorityOf(kind), seq: (seq += 1), resolve, timer: null };
      if (!holder && waiting.length === 0) {
        grant(entry);
        return;
      }
      entry.timer = setTimeout(() => {
        const i = waiting.indexOf(entry);
        if (i >= 0) waiting.splice(i, 1);
        resolve(null);
      }, timeoutMs);
      waiting.push(entry);
      next();
    });
  }

  const pendingOf = (kinds) => kinds.reduce((n, k) => n + (tracked.get(k) ?? 0), 0);

  function checkSettled() {
    for (const w of [...settleWaiters]) {
      if (pendingOf(w.kinds) > 0) continue;
      clearTimeout(w.timer);
      settleWaiters.delete(w);
      w.resolve(true);
    }
  }

  /** Marks a job of `kind` as started; call the returned done() when it has finished (once). */
  function track(kind) {
    tracked.set(kind, (tracked.get(kind) ?? 0) + 1);
    let finished = false;
    return () => {
      if (finished) return;
      finished = true;
      tracked.set(kind, Math.max(0, (tracked.get(kind) ?? 1) - 1));
      checkSettled();
    };
  }

  /**
   * Resolves true once no tracked job of `kinds` is running, or false after `timeoutMs`.
   * `graceMs` first gives jobs rendered at the same time a moment to call track().
   */
  function settled(kinds, { timeoutMs = 60_000, graceMs = 0 } = {}) {
    return new Promise((resolve) => {
      const start = () => {
        if (pendingOf(kinds) === 0) return resolve(true);
        const w = { kinds, resolve, timer: null };
        w.timer = setTimeout(() => {
          settleWaiters.delete(w);
          resolve(false);
        }, timeoutMs);
        settleWaiters.add(w);
      };
      if (graceMs > 0) setTimeout(start, graceMs);
      else start();
    });
  }

  /** For logs and tests: who holds Nano and who is waiting, in order. */
  function snapshot() {
    return {
      holder: holder?.kind ?? null,
      waiting: [...waiting].sort((a, b) => a.priority - b.priority || a.seq - b.seq).map((w) => w.kind),
      tracked: Object.fromEntries([...tracked].filter(([, n]) => n > 0)),
    };
  }

  return { acquire, track, settled, snapshot };
}

/** The dashboard's one queue (the engine, the Wrapped card, the Coach and the agent share it). */
export const nanoQueue = createNanoQueue();
