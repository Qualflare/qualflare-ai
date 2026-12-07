import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editsFromMessages, editsFromPatch, unreadableEditCalls, withContext } from './lib.mjs';
import { nudgeMessage } from '../hooks/classify.mjs';

// Edit tool calls rendered from the omp 19.4.8 bundle (see docs/host-contracts.md M5).
const fx = (file) => JSON.parse(readFileSync(new URL(`../tests/fixtures/hosts/omp/${file}`, import.meta.url), 'utf8'));

const L = 'Qualflare context: {"host":"omp"}';

test('withContext appends the line to a string prompt', () => {
  assert.equal(withContext('base', L), 'base\n\n' + L);
});

test('withContext appends the line as a new block to an array prompt', () => {
  assert.deepEqual(withContext(['a'], L), ['a', L]);
});

test('withContext leaves a prompt that already has a context line unchanged', () => {
  const arr = ['a', L];
  assert.equal(withContext(arr, L), arr);
  const str = 'base\n\n' + L;
  assert.equal(withContext(str, L), str);
});

test('withContext still adds the line when a block only mentions the marker in prose', () => {
  const prose = 'Skills read the line starting `Qualflare context:` that the integration provides.';
  assert.deepEqual(withContext(['a', prose], L), ['a', prose, L]);
  assert.equal(withContext(`base\n${prose}`, L), `base\n${prose}\n\n${L}`);
  // A real line anywhere in a multi-line block or string still counts.
  const block = `intro\n${L}\nmore`;
  assert.deepEqual(withContext([block], L), [block]);
  assert.equal(withContext(block, L), block);
});

test('editsFromPatch reads every [PATH#TAG] header', () => {
  const edits = editsFromPatch('[src/a.ts#A1B2]\nPUT 3.=3:\n+const x = 2;\n[src/b.ts#3C4D]\nPUT >2:\n+one\n+two');
  assert.deepEqual(edits, [
    { path: 'src/a.ts', trivial: true },
    { path: 'src/b.ts', trivial: false },
  ]);
  assert.deepEqual(editsFromPatch('[src/c.ts#ABCD]\nCUT 4.=9'), [{ path: 'src/c.ts', trivial: false }]);
  assert.deepEqual(editsFromPatch(undefined), []);
});

const call = (name, args) => ({ role: 'assistant', content: [{ type: 'toolCall', id: name, name, arguments: args }] });
const said = (part) => ({ role: 'assistant', content: [part] });

test('editsFromMessages finds write and edit calls', () => {
  const edits = editsFromMessages([
    call('read', { path: 'src/a.ts' }),
    call('write', { path: 'src/new.ts', content: 'x' }),
    said(fx('edit-hashline.json')),
  ], '/work/app');
  assert.deepEqual(edits, [
    { path: '/work/app/src/new.ts', trivial: false },
    { path: '/work/app/src/cart/total.ts', trivial: true },
  ]);
});

test('editsFromMessages reads apply_patch-mode input', () => {
  assert.deepEqual(editsFromMessages([said(fx('edit-apply-patch.json'))], '/work/app'), [
    { path: '/work/app/src/cart/total.ts', trivial: false },
  ]);
  const added = call('edit', { input: '*** Begin Patch\n*** Add File: src/cart/tax.ts\n+export const tax = 0;\n*** End Patch' });
  assert.deepEqual(editsFromMessages([added], '/work/app'), [{ path: '/work/app/src/cart/tax.ts', trivial: false }]);
});

test('editsFromMessages reads replace-mode path and old/new text', () => {
  assert.deepEqual(editsFromMessages([said(fx('edit-replace.json'))], '/work/app'), [
    { path: '/work/app/src/cart/total.ts', trivial: true },
  ]);
  // Every spelling of the old/new pair, and `file_path` for the path.
  for (const [o, n] of [['old_text', 'new_text'], ['oldText', 'newText'], ['oldString', 'newString']]) {
    assert.deepEqual(editsFromMessages([call('edit', { file_path: 'src/a.ts', [o]: 'a', [n]: 'b' })], '/work/app'),
      [{ path: '/work/app/src/a.ts', trivial: true }], o);
  }
  // A multi-line replacement and a replace-all are substantive.
  assert.deepEqual(editsFromMessages([call('edit', { path: 'src/a.ts', old_string: 'a', new_string: 'b\nc' })], '/work/app'),
    [{ path: '/work/app/src/a.ts', trivial: false }]);
  assert.deepEqual(editsFromMessages([call('edit', { path: 'src/a.ts', old_string: 'a', new_string: 'b', replace_all: true })], '/work/app'),
    [{ path: '/work/app/src/a.ts', trivial: false }]);
});

test('a replace-mode call without old/new text is non-trivial', () => {
  for (const args of [
    { path: 'src/a.ts' },
    { path: 'src/a.ts', old_string: 'a' },
    { path: 'src/a.ts', new_string: 'b' },
    { path: 'src/a.ts', old_string: null, new_string: 'b' },
  ]) {
    assert.deepEqual(editsFromMessages([call('edit', args)], '/work/app'), [{ path: '/work/app/src/a.ts', trivial: false }], JSON.stringify(args));
  }
});

test('edits[] entries each count', () => {
  const edits = editsFromMessages([call('edit', {
    edits: [
      { path: 'src/a.ts', old_text: 'a', new_text: 'b' },
      { path: 'src/b.ts', old_text: 'a', new_text: 'b\nc' },
      { path: 'src/c.ts' },
      { old_text: 'no path', new_text: 'x' },
    ],
  })], '/work/app');
  assert.deepEqual(edits, [
    { path: '/work/app/src/a.ts', trivial: true },
    { path: '/work/app/src/b.ts', trivial: false },
    { path: '/work/app/src/c.ts', trivial: false },
  ]);
  // omp's patch mode: one top-level path, entries with op/rename/diff.
  const patchMode = editsFromMessages([call('edit', {
    path: 'src/app.py',
    edits: [{ op: 'update', rename: 'src/main.py', diff: "@@\n-print('Hi')\n+print('Hello')" }],
  })], '/work/app');
  assert.deepEqual(patchMode, [
    { path: '/work/app/src/app.py', trivial: false },
    { path: '/work/app/src/main.py', trivial: false },
  ]);
});

test('an edit call with no readable path is reported by unreadableEditCalls', () => {
  const messages = [
    call('edit', { input: '*** Edit File: src/a.ts\nsomething omp-specific' }),
    call('edit', {}),
    call('edit', { path: 42 }),
    said(fx('edit-replace.json')),
    call('write', { path: 'src/new.ts', content: 'x' }),
  ];
  assert.deepEqual(editsFromMessages(messages, '/work/app'), [
    { path: '/work/app/src/cart/total.ts', trivial: true },
    { path: '/work/app/src/new.ts', trivial: false },
  ]);
  assert.equal(unreadableEditCalls(messages), 3);
  assert.equal(unreadableEditCalls([said(fx('edit-apply-patch.json')), said(fx('edit-hashline.json'))]), 0);
  assert.equal(unreadableEditCalls(undefined), 0);
});

test('ast_edit paths and path are counted', () => {
  const edits = editsFromMessages([
    call('ast_edit', { ops: [{ pat: 'old($$$A)', out: 'new($$$A)' }], paths: ['src/a.ts', 'src/b.ts'] }),
    call('ast_edit', { ops: [{ pat: 'x', out: 'y' }], path: 'src/c.ts' }),
  ], '/work/app');
  assert.deepEqual(edits, [
    { path: '/work/app/src/a.ts', trivial: false },
    { path: '/work/app/src/b.ts', trivial: false },
    { path: '/work/app/src/c.ts', trivial: false },
  ]);
});

test('write still counts', () => {
  assert.deepEqual(editsFromMessages([call('write', { path: '/abs/src/a.ts', content: 'x' })], '/work/app'),
    [{ path: '/abs/src/a.ts', trivial: false }]);
  assert.deepEqual(editsFromMessages([call('write', { content: 'x' })], '/work/app'), []);
});

test('task calls are ignored', () => {
  const messages = [call('task', { agent: 'task', name: 'CartTotal', task: 'Change src/cart/total.ts to multiply by quantity.' })];
  assert.deepEqual(editsFromMessages(messages, '/work/app'), []);
  assert.equal(unreadableEditCalls(messages), 0);
});

test('HEADER accepts a tag longer than four hex digits', () => {
  assert.deepEqual(editsFromPatch('[src/a.ts#A1B2C3]\nPUT 1.=1:\n+y'), [{ path: 'src/a.ts', trivial: true }]);
  assert.deepEqual(editsFromPatch('[src/a.ts#A1B]\nPUT 1.=1:\n+y'), []);
});

test('a tagless [PATH] hashline header counts', () => {
  const tagless = editsFromMessages([call('edit', { input: '[src/a.ts]\n+const x = computeSomething();' })], '/work/app');
  assert.deepEqual(tagless.map(e => e.path), ['/work/app/src/a.ts']);
  const mixed = editsFromMessages([call('edit', { input: '[src/a.ts#ABCD]\nPUT 1.=1:\n+y\n[src/b.ts]\n+const x = computeSomething();' })], '/work/app');
  assert.deepEqual(mixed.map(e => e.path), ['/work/app/src/a.ts', '/work/app/src/b.ts']);
});

test('omp session edits drive the same nudge rules', () => {
  const sourceOnly = editsFromMessages([call('write', { path: '/work/app/src/pay.ts', content: 'x' })]);
  assert.match(nudgeMessage(sourceOnly, '/skill:qf-cover'), /1 source file\(s\).*\/skill:qf-cover/);
  const withTest = editsFromMessages([
    call('write', { path: '/work/app/src/pay.ts', content: 'x' }),
    call('write', { path: '/work/app/src/pay.test.ts', content: 'x' }),
  ]);
  assert.equal(nudgeMessage(withTest), null);
});
