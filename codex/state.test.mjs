import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, utimesSync, readdirSync, existsSync } from 'node:fs';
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

test('record beyond maxEdits keeps the first distinct paths', () => {
  const s = openStore(tmp());
  s.record('a', Array.from({ length: 510 }, (_, i) => ({ path: `/p${i}`, trivial: false })));
  const { edits } = s.read('a');
  assert.equal(edits.length, 500);
  assert.equal(edits[0].path, '/p0');
  assert.equal(edits[499].path, '/p499');
});

test('a held lock makes record return without throwing', () => {
  const dir = tmp();
  const s = openStore(dir);
  writeFileSync(`${fileFor(dir, 'a')}.lock`, '');
  s.record('a', [{ path: '/x', trivial: false }]);
  assert.deepEqual(s.read('a').edits, []);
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
