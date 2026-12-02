import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editsFromMessages, editsFromPatch, withContext } from './lib.mjs';
import { nudgeMessage } from '../hooks/classify.mjs';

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

test('editsFromMessages finds write and edit calls', () => {
  const edits = editsFromMessages([
    call('read', { path: 'src/a.ts' }),
    call('write', { path: 'src/new.ts', content: 'x' }),
    call('edit', { input: '[src/a.ts#A1B2]\nPUT 1.=1:\n+y' }),
  ]);
  assert.deepEqual(edits, [
    { path: 'src/new.ts', trivial: false },
    { path: 'src/a.ts', trivial: true },
  ]);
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
