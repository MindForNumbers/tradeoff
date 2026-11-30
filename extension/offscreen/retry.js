/*
 * One retry for a Firestore write, without creating duplicates.
 *
 * A Firestore write promise rejects only when the server refuses it (rules, bad
 * data, auth). While offline it doesn't reject: the SDK keeps the write queued and
 * sends it when the connection returns. So:
 *   - rejected  -> wait, then try once more; if that fails too, report the error
 *   - too slow  -> don't retry (the first write is still queued); report it as queued
 */

export class WriteTimeoutError extends Error {
  constructor(ms) {
    super(`No answer from Firestore after ${ms} ms`);
    this.name = 'WriteTimeoutError';
  }
}

function withTimeout(promise, ms) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new WriteTimeoutError(ms)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs write() and retries it once if it's rejected.
 * Returns { ok: true, attempts } | { ok: false, queued: true, attempts, pending } | { ok: false, error, attempts }.
 * pending (queued only): the write still waiting for Firestore, so the caller can log how it ends.
 * Never throws.
 */
export async function writeWithOneRetry(write, { timeoutMs = 15_000, retryDelayMs = 1_000 } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const pending = Promise.resolve().then(write);
    try {
      await withTimeout(pending, timeoutMs);
      return { ok: true, attempts: attempt };
    } catch (error) {
      if (error instanceof WriteTimeoutError) return { ok: false, queued: true, attempts: attempt, error, pending };
      if (attempt >= 2) return { ok: false, attempts: attempt, error };
      await wait(retryDelayMs);
    }
  }
}
