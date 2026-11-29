import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { friendlyAuthError, friendlyEngineError, friendlyFirestoreError, logRawError } from './friendlyErrors.js';

const raw = Object.assign(new Error('FirebaseError: Missing or insufficient permissions. (internal 0x8badf00d)'), { code: 'weird/unknown' });

describe('friendly error lines (no raw error reaches the screen)', () => {
  it('unknown errors get a plain sentence, never the raw message', () => {
    for (const fn of [friendlyAuthError, friendlyFirestoreError, friendlyEngineError]) {
      const line = fn(raw);
      assert.ok(line.length > 10);
      assert.doesNotMatch(line, /FirebaseError|insufficient|0x8badf00d|weird/);
    }
    assert.ok(friendlyFirestoreError(undefined));
    assert.ok(friendlyEngineError(new Error('kaboom')).length > 10);
    assert.doesNotMatch(friendlyEngineError(new Error('kaboom')), /kaboom/);
  });

  it('known codes get specific, actionable lines without console jargon', () => {
    assert.match(friendlyAuthError({ code: 'auth/popup-blocked' }), /popup/);
    assert.match(friendlyAuthError({ code: 'auth/network-request-failed' }), /connection/);
    assert.match(friendlyFirestoreError({ code: 'permission-denied' }), /Sign out and back in/);
    assert.match(friendlyFirestoreError({ code: 'unavailable' }), /connection/);
    for (const line of [friendlyFirestoreError({ code: 'permission-denied' }), friendlyAuthError({ code: 'auth/unauthorized-domain' })]) {
      assert.doesNotMatch(line, /Firebase console|debug token|Firestore rules/, 'no developer instructions on screen');
    }
    assert.match(friendlyEngineError({ name: 'TimeoutError' }), /too long/);
  });

  it('raw errors are logged only in development builds (tests run as production)', () => {
    const { warn } = console;
    const logged = [];
    console.warn = (...a) => logged.push(a);
    try {
      logRawError('test', raw);
    } finally {
      console.warn = warn;
    }
    assert.deepEqual(logged, []);
  });

  it('the dashboard and the Engine Lab use them (no err.message on screen)', () => {
    for (const f of ['../components/Dashboard.jsx', '../components/EngineLab.jsx']) {
      const code = readFileSync(new URL(f, import.meta.url), 'utf8');
      assert.doesNotMatch(code, /err\?\.message \|\||err\.message \|\|/, f);
    }
  });
});
