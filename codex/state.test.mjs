import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readdirSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultStateDir, openStore } from './state.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'qf-state-'));
const fileFor = (dir, id) => join(dir, `${createHash('sha256').update(id).digest('hex')}.json`);

test('defaultStateDir honours CODEX_HOME then HOME', () => {
  assert.equal(defaultStateDir({ CODEX_HOME: '/c' }), '/c/qualflare/sessions');
  assert.equal(defaultStateDir({ HOME: '/h' }), '/h/.codex/qualflare/sessions');
});

test('sessions never share edits; dedupe keeps trivial only if all trivial', () => {
  const s = openStore(tmp());
  s.record('a', [{ path: '/x', trivial: true }]);
  s.record('a', [{ path: '/x', trivial: false }]);
  s.record('b', [{ path: '/y', trivial: true }]);
  assert.deepEqual(s.read('a').edits, [{ path: '/x', trivial: false }]);
  assert.deepEqual(s.read('b').edits, [{ path: '/y', trivial: true }]);
  assert.deepEqual(s.read('none'), { edits: [], lastNudge: null });
});

test('lastNudge persists; remove deletes the file', () => {
  const dir = tmp();
  const s = openStore(dir);
  s.record('a', [{ path: '/x', trivial: true }]);
  s.setLastNudge('a', 'm');
  assert.equal(s.read('a').lastNudge, 'm');
  assert.ok(existsSync(fileFor(dir, 'a')));
  s.remove('a');
  assert.ok(!existsSync(fileFor(dir, 'a')));
});

test('record at capacity evicts the oldest path so a late edit survives', () => {
  const s = openStore(tmp());
  s.record('a', Array.from({ length: 500 }, (_, i) => ({ path: `/p${i}`, trivial: false })));
  s.record('a', [{ path: '/p0', trivial: false }]);
  s.record('a', [{ path: '/late.test.js', trivial: false }]);
  const { edits } = s.read('a');
  assert.equal(edits.length, 500);
  assert.ok(!edits.some((e) => e.path === '/p1'), 'the least recently edited path is evicted');
  assert.equal(edits.at(-2).path, '/p0', 'a re-edited path counts as recent');
  assert.deepEqual(edits.at(-1), { path: '/late.test.js', trivial: false });
});

test('a fresh lock held by another process makes record give up', () => {
  const dir = tmp();
  const s = openStore(dir);
  writeFileSync(`${fileFor(dir, 'a')}.lock`, '');
  s.record('a', [{ path: '/x', trivial: false }]);
  assert.deepEqual(s.read('a').edits, []);
  assert.ok(existsSync(`${fileFor(dir, 'a')}.lock`), 'a live lock is never taken over');
});

test('a lock older than five seconds is reclaimed', () => {
  const dir = tmp();
  const s = openStore(dir);
  const lock = `${fileFor(dir, 'a')}.lock`;
  writeFileSync(lock, '');
  const tenSecondsAgo = new Date(Date.now() - 10_000);
  utimesSync(lock, tenSecondsAgo, tenSecondsAgo);
  s.record('a', [{ path: '/x', trivial: false }]);
  assert.deepEqual(s.read('a').edits, [{ path: '/x', trivial: false }]);
  assert.ok(!existsSync(lock), 'the lock is released after the write');
});

test('the state directory is created with mode 0700', { skip: process.platform === 'win32' }, () => {
  const dir = join(tmp(), 'qualflare', 'sessions');
  openStore(dir).record('a', [{ path: '/x', trivial: false }]);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
});

test('corrupt, empty and array-valued state files read as empty state', () => {
  const dir = tmp();
  const s = openStore(dir);
  mkdirSync(dir, { recursive: true });
  for (const text of ['{"edits": [{"path": "/x"', '', '[{"path": "/x", "trivial": false}]']) {
    writeFileSync(fileFor(dir, 'a'), text);
    assert.deepEqual(s.read('a'), { edits: [], lastNudge: null }, JSON.stringify(text));
    s.record('a', [{ path: '/y', trivial: false }]);
    assert.deepEqual(s.read('a').edits, [{ path: '/y', trivial: false }], `record recovers from ${JSON.stringify(text)}`);
  }
});

test('prune removes only stale files', () => {
  const dir = tmp();
  const s = openStore(dir, { now: () => Date.now() });
  s.record('old', [{ path: '/x', trivial: false }]);
  s.record('new', [{ path: '/y', trivial: false }]);
  const old = new Date(Date.now() - 8 * 86_400_000);
  utimesSync(fileFor(dir, 'old'), old, old);
  s.prune();
  assert.deepEqual(readdirSync(dir), [`${createHash('sha256').update('new').digest('hex')}.json`]);
});

test('prune removes lock and tmp files older than seven days', () => {
  const dir = tmp();
  const s = openStore(dir);
  s.record('crashed', [{ path: '/x', trivial: false }]);
  s.record('live', [{ path: '/y', trivial: false }]);
  const lock = `${fileFor(dir, 'crashed')}.lock`;
  const tmpFile = `${fileFor(dir, 'crashed')}.12345.tmp`;
  const freshLock = `${fileFor(dir, 'live')}.lock`;
  const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000);
  for (const f of [lock, tmpFile]) {
    writeFileSync(f, '');
    utimesSync(f, eightDaysAgo, eightDaysAgo);
  }
  writeFileSync(freshLock, '');
  s.prune();
  assert.ok(!existsSync(lock), 'old lock pruned');
  assert.ok(!existsSync(tmpFile), 'old tmp file pruned');
  assert.ok(existsSync(freshLock), 'fresh lock kept');
  assert.ok(existsSync(fileFor(dir, 'crashed')) && existsSync(fileFor(dir, 'live')), 'fresh state kept');
});
