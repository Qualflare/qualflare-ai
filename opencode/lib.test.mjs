import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SessionEdits, editsFromToolEvent, loadSkills, registerSkills } from './lib.mjs';
import { OPENCODE_REMINDER_INVOKE } from '../lib/context.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (n) => JSON.parse(readFileSync(join(repoRoot, 'tests/fixtures/hosts/opencode', `${n}.json`), 'utf8'));
const DIR = '/home/dev/shop';

test('write', () => {
  assert.deepEqual(editsFromToolEvent(fixture('execute-after-write-ok'), DIR), [{ path: '/home/dev/shop/src/discount.js', trivial: false }]);
});

test('edit with one-line replace is trivial', () => {
  assert.deepEqual(editsFromToolEvent(fixture('execute-after-edit-ok'), DIR), [{ path: '/home/dev/shop/src/cart.js', trivial: true }]);
});

test('patch (GPT family)', () => {
  assert.deepEqual(editsFromToolEvent(fixture('execute-after-patch-ok'), DIR), [
    { path: '/home/dev/shop/src/tax.js', trivial: false },
    { path: '/home/dev/shop/src/cart.js', trivial: true },
  ]);
});

test('failed calls record nothing', () => {
  for (const n of ['write', 'edit', 'patch']) assert.deepEqual(editsFromToolEvent(fixture(`execute-after-${n}-failed`), DIR), []);
});

test('other tools and malformed events yield []', () => {
  assert.deepEqual(editsFromToolEvent({ tool: 'shell', status: 'completed', input: { command: 'ls' } }, DIR), []);
  assert.deepEqual(editsFromToolEvent(undefined, DIR), []);
  assert.deepEqual(editsFromToolEvent({}, DIR), []);
  assert.deepEqual(editsFromToolEvent({ tool: 'edit', status: 'completed' }, DIR), []);
  assert.deepEqual(editsFromToolEvent({ tool: 'edit', status: 'completed', input: { path: 5 } }, DIR), []);
});

test('two-line replace is non-trivial', () => {
  const e = { tool: 'edit', status: 'completed', input: { path: 'a.js', oldString: 'a\nb', newString: 'c' } };
  assert.deepEqual(editsFromToolEvent(e, DIR), [{ path: '/home/dev/shop/a.js', trivial: false }]);
});

const big = (p) => [{ path: p, trivial: false }];

test('SessionEdits: sessions isolated, reminder deduplicated, empty when nothing recorded', () => {
  const s = new SessionEdits();
  assert.equal(s.reminder('a', OPENCODE_REMINDER_INVOKE), '');
  s.record('a', big('/p/src/x.js'));
  assert.equal(s.reminder('b', OPENCODE_REMINDER_INVOKE), '');
  const m = s.reminder('a', OPENCODE_REMINDER_INVOKE);
  assert.match(m, /@qf-cover \(pick it from the @ list\)/);
  assert.equal(s.reminder('a', OPENCODE_REMINDER_INVOKE), '');
  s.record('a', big('/p/src/y.js'));
  assert.notEqual(s.reminder('a', OPENCODE_REMINDER_INVOKE), '');
  s.forget('a');
  assert.equal(s.reminder('a', OPENCODE_REMINDER_INVOKE), '');
});

test('SessionEdits evicts the least recently used session', () => {
  const s = new SessionEdits({ maxSessions: 2 });
  s.record('a', big('/p/src/a.js'));
  s.record('b', big('/p/src/b.js'));
  s.record('a', big('/p/src/a2.js'));
  s.record('c', big('/p/src/c.js'));
  assert.equal(s.reminder('b', OPENCODE_REMINDER_INVOKE), '');
  assert.notEqual(s.reminder('a', OPENCODE_REMINDER_INVOKE), '');
  assert.notEqual(s.reminder('c', OPENCODE_REMINDER_INVOKE), '');
});

test('loadSkills reads the eight skills', () => {
  const skills = loadSkills(repoRoot);
  assert.deepEqual(skills.map((s) => s.id), ['qf-cover', 'qf-doctor', 'qf-fix', 'qf-hook', 'qf-init', 'qf-run', 'qf-state', 'qf-update']);
  for (const s of skills) {
    assert.equal(s.path, join(repoRoot, 'skills', s.id, 'SKILL.md'));
    assert.equal(s.name, s.id);
    assert.ok(s.description);
    assert.ok(s.content.startsWith('## Paths and arguments'), s.id);
  }
});

test('registerSkills adds each skill unchanged', () => {
  const added = [];
  const skills = loadSkills(repoRoot);
  registerSkills({ add: (s) => added.push(s) }, skills);
  assert.equal(added.length, 8);
  added.forEach((s, i) => assert.equal(s, skills[i]));
});
