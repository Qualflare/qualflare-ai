import { test } from 'node:test';
import assert from 'node:assert/strict';
import { body, frontmatter } from './frontmatter.mjs';

test('body strips the leading frontmatter and blank lines, keeping later rules', () => {
  assert.equal(body('---\nname: x\n---\n\n# T\n---\nrule\n'), '# T\n---\nrule\n');
});

test('body returns text without frontmatter unchanged', () => {
  assert.equal(body('# T\n---\nrule\n'), '# T\n---\nrule\n');
});

test('frontmatter parses name and description', () => {
  assert.deepEqual(frontmatter('---\nname: x\ndescription: "hello"\n---\nbody'), { name: 'x', description: 'hello' });
  assert.deepEqual(frontmatter('no fm'), {});
});
