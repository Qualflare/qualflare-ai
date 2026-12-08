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

test('frontmatter folds `>` block scalars like YAML (clip keeps one newline)', () => {
  const text = '---\nname: x\ndescription: >\n  First line\n  continues here.\n\n  New paragraph.\nnext: y\n---\nbody';
  assert.deepEqual(frontmatter(text), { name: 'x', description: 'First line continues here.\nNew paragraph.\n', next: 'y' });
});

test('frontmatter keeps `|` block scalar line breaks and applies -/+ chomping', () => {
  assert.equal(frontmatter('---\nd: |\n  a\n    b\n  c\n---\n').d, 'a\n  b\nc\n');
  assert.equal(frontmatter('---\nd: |-\n  a\n  b\n\n---\n').d, 'a\nb');
  assert.equal(frontmatter('---\nd: |+\n  a\n\n\n---\n').d, 'a\n\n\n');
  assert.equal(frontmatter('---\nd: >-\n  a\n  b\n---\n').d, 'a b');
  assert.equal(frontmatter('---\nd: >+\n  a\n\n---\n').d, 'a\n\n');
  // More-indented lines are not folded.
  assert.equal(frontmatter('---\nd: >\n  a\n    code\n  b\n---\n').d, 'a\n  code\nb\n');
  // An empty block is the empty string.
  assert.deepEqual(frontmatter('---\nd: >\ne: 1\n---\n'), { d: '', e: '1' });
});

test('frontmatter: an indicator with a comment or explicit indent still parses', () => {
  assert.equal(frontmatter('---\nd: > # note\n  a\n  b\n---\n').d, 'a b\n');
  assert.equal(frontmatter('---\nd: >2-\n   a\n  b\n---\n').d, ' a\nb');
});

test('frontmatter strips matching quotes only', () => {
  assert.equal(frontmatter(`---\nd: "Pass 'on' or 'off'."\n---\n`).d, "Pass 'on' or 'off'.");
  assert.equal(frontmatter(`---\nd: 'it''s'\n---\n`).d, "it's");
  assert.equal(frontmatter('---\nd: "[--all] [path]"\n---\n').d, '[--all] [path]');
});

test('frontmatter parses CRLF text', () => {
  const text = '---\r\nname: qf-run\r\ndescription: >\r\n  a\r\n  b\r\n---\r\nbody\r\n';
  assert.deepEqual(frontmatter(text), { name: 'qf-run', description: 'a b\n' });
  assert.deepEqual(frontmatter(text), frontmatter(text.replaceAll('\r\n', '\n')));
});

test('body strips CRLF frontmatter and leading blank lines', () => {
  const lf = '---\nname: x\n---\n\n# T\n---\nrule\n';
  assert.equal(body(lf.replaceAll('\n', '\r\n')), '# T\n---\nrule\n');
  assert.equal(body(lf.replaceAll('\n', '\r\n')), body(lf));
});
