import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const HOSTS = join(REPO, 'tests', 'fixtures', 'hosts');
const SELF = fileURLToPath(import.meta.url);
const SKIP_DIRS = new Set(['.git', 'node_modules', '.worktrees', '.superpowers']);

function walk(dir, keep, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full, keep, out);
    } else if (keep(entry.name)) out.push(full);
  }
  return out;
}

// Host fixtures as <host>/<name>.json; only JSON files count (not README.md).
const fixtures = () => walk(HOSTS, (name) => name.endsWith('.json')).map((file) => relative(HOSTS, file).split('\\').join('/')).sort();
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('every file in tests/fixtures/hosts is referenced by a test', () => {
  // This file names no fixture, so it is excluded: it would otherwise pass by self-reference.
  const sources = walk(REPO, (name) => name.endsWith('.test.mjs')).filter((file) => file !== SELF).map((file) => readFileSync(file, 'utf8'));
  const list = fixtures();
  assert.ok(list.length > 0, 'no host fixtures found');
  const unreferenced = list.filter((fixture) => {
    const name = fixture.split('/').pop();
    // hosts/<host>/<name>, or the bare file name not preceded by another name character (stop.json vs session-stop.json).
    const pattern = new RegExp(`hosts/${escape(fixture)}|(^|[^\\w.-])${escape(name)}`);
    return !sources.some((text) => pattern.test(text));
  });
  assert.deepEqual(unreferenced, []);
});

test('tests/fixtures/hosts/README.md lists every fixture with provenance', () => {
  const rows = readFileSync(join(HOSTS, 'README.md'), 'utf8').split('\n').filter((line) => line.trimStart().startsWith('|'));
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => cell.trim());
  const header = rows.map(cells).find((row) => row.some((cell) => /^provenance$/i.test(cell)));
  assert.ok(header, 'no table with a Provenance column');
  const column = header.findIndex((cell) => /^provenance$/i.test(cell));
  const problems = [];
  for (const fixture of fixtures()) {
    const row = rows.map(cells).find((r) => r[0].includes(fixture));
    if (!row) problems.push(`${fixture}: no table row`);
    else if (!row[column]) problems.push(`${fixture}: empty provenance`);
  }
  assert.deepEqual(problems, []);
});
