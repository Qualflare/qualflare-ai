import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTrivialChange } from './trivial.mjs';

test('isTrivialChange: a one-line swap is trivial', () => {
  assert.equal(isTrivialChange({ oldText: 'a', newText: 'b' }), true);
});

test('isTrivialChange: trailing newlines are ignored', () => {
  assert.equal(isTrivialChange({ oldText: 'x\n', newText: 'y\n' }), true);
});

test('isTrivialChange: two lines is not trivial', () => {
  assert.equal(isTrivialChange({ oldText: 'a', newText: 'b\nc' }), false);
  assert.equal(isTrivialChange({ oldText: 'a\nb', newText: 'c' }), false);
});

test('isTrivialChange: a 41-character delta is not trivial and 40 is', () => {
  assert.equal(isTrivialChange({ oldText: '', newText: 'x'.repeat(41) }), false);
  assert.equal(isTrivialChange({ oldText: '', newText: 'x'.repeat(40) }), true);
  assert.equal(isTrivialChange({ oldText: 'y'.repeat(41), newText: '' }), false);
});

test('isTrivialChange: replaceAll is never trivial', () => {
  assert.equal(isTrivialChange({ oldText: 'a', newText: 'b', replaceAll: true }), false);
  assert.equal(isTrivialChange({ oldText: 'a', newText: 'b', replaceAll: false }), true);
});

test('isTrivialChange: non-string text is not trivial', () => {
  assert.equal(isTrivialChange({ oldText: undefined, newText: 'b' }), false);
  assert.equal(isTrivialChange({ oldText: 'a', newText: undefined }), false);
  assert.equal(isTrivialChange({ oldText: 1, newText: 'b' }), false);
  assert.equal(isTrivialChange({ oldText: 'a', newText: 2 }), false);
});

test('isTrivialChange: null oldText means unknown and only the new text is checked', () => {
  assert.equal(isTrivialChange({ oldText: null, newText: 'one line' }), true);
  assert.equal(isTrivialChange({ oldText: null, newText: 'x'.repeat(200) }), true);
  assert.equal(isTrivialChange({ oldText: null, newText: 'one\ntwo' }), false);
  assert.equal(isTrivialChange({ oldText: null, newText: null }), false);
});
