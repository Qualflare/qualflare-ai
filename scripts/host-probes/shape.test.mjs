import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapePaths, diffShapes } from './shape.mjs';

const diff = (fixture, capture) => diffShapes(shapePaths(fixture), shapePaths(capture));
const clean = { missing: [], extra: [], changed: [] };

test('shapePaths records key paths with value types', () => {
  const shape = shapePaths({ s: 'x', n: 1, b: false, z: null, a: [], o: { k: 'v' } });
  assert.deepEqual([...shape].sort(), ['a:array', 'b:boolean', 'n:number', 'o.k:string', 'o:object', 's:string', 'z:null']);
});

test('a changed value type is reported', () => {
  const result = diff({ seq: 42, data: { sessionID: 's' } }, { seq: '42', data: { sessionID: 's' } });
  assert.deepEqual(result, { missing: [], extra: [], changed: ['seq: number -> string'] });
  assert.deepEqual(diff({ result: { output: 'x' } }, { result: { output: {} } }).changed, ['result.output: string -> object']);
});

test('missing and extra key paths are reported', () => {
  assert.deepEqual(diff({ a: 1, b: 2 }, { a: 1, c: 3 }), { missing: ['b'], extra: ['c'], changed: [] });
});

test('a null in the capture matches any fixture type', () => {
  assert.deepEqual(diff({ last_assistant_message: 'done' }, { last_assistant_message: null }), clean);
  // Nothing is reported under a value the capture had as null.
  assert.deepEqual(diff({ location: { directory: '/p' } }, { location: null }), clean);
});

test('a null in the fixture matches any capture type', () => {
  assert.deepEqual(diff({ transcript_path: null }, { transcript_path: '/t.jsonl' }), clean);
  assert.deepEqual(diff({ location: null }, { location: { directory: '/p' } }), clean);
});

test('arrays are compared by element shape', () => {
  const fixture = { content: [{ type: 'text', text: 'a' }] };
  assert.deepEqual(diff(fixture, { content: [{ type: 'text', text: 'b' }, { type: 'text', text: 'c' }] }), clean);
  assert.deepEqual(diff(fixture, { content: [{ type: 'text', text: 1 }] }).changed, ['content[].text: string -> number']);
  assert.deepEqual(diff(fixture, { content: [{ type: 'text' }] }).missing, ['content[].text']);
  assert.deepEqual(diff({ ids: ['a'] }, { ids: [1] }).changed, ['ids[]: string -> number']);
});
