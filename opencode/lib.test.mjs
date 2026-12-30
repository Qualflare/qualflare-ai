import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SessionEdits, editsFromToolEvent, loadSkills, registerSkills } from './lib.mjs';
import { OPENCODE_REMINDER_INVOKE } from '../lib/context.mjs';
import { QualflareRpc } from './rpc.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (file) => JSON.parse(readFileSync(join(repoRoot, 'tests/fixtures/hosts/opencode', file), 'utf8'));
const DIR = '/home/dev/shop';

test('write', () => {
  assert.deepEqual(editsFromToolEvent(fixture('execute-after-write-ok.json'), DIR), [{ path: '/home/dev/shop/src/discount.js', trivial: false }]);
});

test('edit with one-line replace is trivial', () => {
  assert.deepEqual(editsFromToolEvent(fixture('execute-after-edit-ok.json'), DIR), [{ path: '/home/dev/shop/src/cart.js', trivial: true }]);
});

test('patch (GPT family)', () => {
  assert.deepEqual(editsFromToolEvent(fixture('execute-after-patch-ok.json'), DIR), [
    { path: '/home/dev/shop/src/tax.js', trivial: false },
    { path: '/home/dev/shop/src/cart.js', trivial: true },
  ]);
});

test('failed calls record nothing', () => {
  for (const n of ['execute-after-write-failed.json', 'execute-after-edit-failed.json', 'execute-after-patch-failed.json']) {
    assert.deepEqual(editsFromToolEvent(fixture(n), DIR), [], n);
  }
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
    assert.ok(s.content.startsWith('## Paths and arguments'), s.id);
    // A block-scalar header (`>`, `|-`) must never leak through as the description.
    assert.doesNotMatch(s.description, /^[>|][1-9]?[-+]?[1-9]?$/, s.id);
    assert.ok(s.description.length > 40, `${s.id}: ${s.description}`);
    assert.equal(s.description, s.description.trim(), s.id);
    assert.ok(!s.description.includes('\n'), `${s.id}: folded to one line`);
  }
  const cover = skills.find((s) => s.id === 'qf-cover');
  assert.equal(cover.description, 'Propose and write new tests for changed source files, or for requirements the user gives. '
    + 'Reads what the existing tests check and only proposes tests for gaps. '
    + 'Use when the user runs /qf-cover, asks to "add test coverage", asks to "write tests", '
    + 'asks which requirements or acceptance criteria have a test, '
    + 'reacts to the Qualflare hook suggestion, or explicitly invokes this skill. '
    + 'Pass --all to cover an entire file/directory regardless of what changed.');
  assert.equal(skills.find((s) => s.id === 'qf-hook').description,
    "Toggle the Qualflare Stop hook on or off. The Stop hook is a passive nudge that suggests /qf-cover after sessions where source files changed without test updates. Pass 'on' or 'off'.");
});

test('loadSkills registers a CRLF skill with its description', () => {
  const root = mkdtempSync(join(tmpdir(), 'qf-crlf-'));
  try {
    mkdirSync(join(root, 'skills', 'qf-run'), { recursive: true });
    writeFileSync(join(root, 'skills', 'qf-run', 'SKILL.md'),
      '---\r\nname: qf-run\r\ndescription: >\r\n  Run the tests\r\n  and upload.\r\n---\r\n\r\n# Run\r\n');
    const [skill, ...rest] = loadSkills(root);
    assert.equal(rest.length, 0);
    assert.equal(skill.name, 'qf-run');
    assert.equal(skill.description, 'Run the tests and upload.');
    assert.equal(skill.content, '# Run\n');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('registerSkills adds each skill unchanged', () => {
  const added = [];
  const skills = loadSkills(repoRoot);
  registerSkills({ add: (s) => added.push(s) }, skills);
  assert.equal(added.length, 8);
  added.forEach((s, i) => assert.equal(s, skills[i]));
});

test('SessionEdits drops the oldest edits beyond maxEdits', () => {
  const s = new SessionEdits({ maxEdits: 2 });
  // The oldest edit is a test file, which alone would suppress the reminder.
  s.record('a', big('/p/src/cart.test.js'));
  s.record('a', big('/p/src/a.js'));
  s.record('a', [...big('/p/src/b.js'), ...big('/p/src/c.js')]);
  assert.match(s.reminder('a', OPENCODE_REMINDER_INVOKE), /: 2 source file\(s\)/);
});

test('the reminder RPC input schema requires exactly sessionID', () => {
  const input = QualflareRpc.methods.reminder.input;
  assert.equal(input.type, 'object');
  assert.deepEqual(input.required, ['sessionID']);
  assert.deepEqual(input.properties, { sessionID: { type: 'string' } });
  assert.equal(input.additionalProperties, false);
  // The TUI sends { sessionID } taken from the live event (O5).
  assert.deepEqual(Object.keys(fixture('execution-succeeded.json').data), ['sessionID']);
});
