import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { editsFromApplyPatch } from './edits.mjs';

const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/hosts/codex/post-tool-use-ok.json', import.meta.url), 'utf8'));

test('live fixture: one-line update is trivial, path resolved against cwd', () => {
  assert.deepEqual(editsFromApplyPatch(fixture.tool_input.command, fixture.cwd), [
    { path: '/home/dev/shop/src/cart.js', trivial: true },
  ]);
});

test('update with two added lines is not trivial', () => {
  const p = '*** Begin Patch\n*** Update File: a.js\n@@ ctx\n+one\n+two\n*** End Patch';
  assert.deepEqual(editsFromApplyPatch(p, '/w'), [{ path: '/w/a.js', trivial: false }]);
});

test('update with one added line is trivial', () => {
  const p = '*** Begin Patch\n*** Update File: a.js\n@@\n+one\n*** End Patch';
  assert.equal(editsFromApplyPatch(p, '/w')[0].trivial, true);
});

test('update with two removed lines is not trivial', () => {
  const p = '*** Update File: a.js\n@@\n-one\n-two\n+x';
  assert.equal(editsFromApplyPatch(p, '/w')[0].trivial, false);
});

test('add and delete are non-trivial', () => {
  const p = '*** Begin Patch\n*** Add File: src/new.js\n+x\n*** Delete File: old.js\n*** End Patch';
  assert.deepEqual(editsFromApplyPatch(p, '/w'), [
    { path: '/w/src/new.js', trivial: false },
    { path: '/w/old.js', trivial: false },
  ]);
});

test('move adds the destination as non-trivial and the source is non-trivial', () => {
  const p = '*** Update File: a.js\n*** Move to: b/c.js\n@@\n-x\n+y';
  assert.deepEqual(editsFromApplyPatch(p, '/w'), [
    { path: '/w/a.js', trivial: false },
    { path: '/w/b/c.js', trivial: false },
  ]);
});

test('Environment ID and End of File lines are ignored', () => {
  const p = '*** Begin Patch\n*** Environment ID: abc\n*** Update File: a.js\n@@\n-x\n+y\n*** End of File\n*** End Patch';
  assert.deepEqual(editsFromApplyPatch(p, '/w'), [{ path: '/w/a.js', trivial: true }]);
});

test('absolute paths are kept; non-patch text gives []', () => {
  assert.deepEqual(editsFromApplyPatch('*** Add File: /abs/x.js\n+a', '/w'), [{ path: '/abs/x.js', trivial: false }]);
  assert.deepEqual(editsFromApplyPatch('hello world', '/w'), []);
  assert.deepEqual(editsFromApplyPatch(undefined, '/w'), []);
});

test('CRLF patches are parsed like LF patches', () => {
  const p = '*** Begin Patch\r\n*** Add File: src/new.js\r\n+x\r\n*** Update File: a.js\r\n@@\r\n-x\r\n+y\r\n*** End Patch\r\n';
  assert.deepEqual(editsFromApplyPatch(p, '/w'), [
    { path: '/w/src/new.js', trivial: false },
    { path: '/w/a.js', trivial: true },
  ]);
});
