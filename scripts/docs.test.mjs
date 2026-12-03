// Guards for docs that drifted from the code before (final review I4, M5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(REPO, rel), 'utf8');

test('the CLAUDE.md plugin tree names every runtime module', () => {
  const tree = read('CLAUDE.md');
  for (const dir of ['hooks', 'lib', 'codex', 'opencode', 'omp', 'bin']) {
    for (const f of readdirSync(join(REPO, dir))) {
      if (!f.endsWith('.mjs') || f.endsWith('.test.mjs')) continue;
      assert.ok(tree.includes(f), `CLAUDE.md does not mention ${dir}/${f}`);
    }
  }
});

const section = (readme, heading) => {
  const at = readme.indexOf(heading);
  const end = readme.indexOf('\n## ', at + 1);
  return readme.slice(at, end === -1 ? undefined : end);
};

test('README tested-hosts table: dated rows, hosts in order, something not verified', () => {
  const rows = section(read('README.md'), '## Tested hosts')
    .split('\n').filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const [header, , ...body] = rows;
  assert.deepEqual(header, ['Host', 'Version tested', 'Date', 'Not verified yet']);
  assert.deepEqual(body.map((r) => r[0]), ['Claude Code', 'Codex CLI', 'OpenCode', 'omp']);
  for (const row of body) {
    // Every live claim carries the date it was observed.
    assert.match(row[2], /^\d{4}-\d{2}-\d{2}/, row[0]);
    assert.ok(row[3], `${row[0]}: nothing listed as not verified yet`);
  }
});

test('README install sections exist for every host in order', () => {
  const readme = read('README.md');
  // Match whole heading lines, so "### Installing X" is not "## Install".
  const line = (h, from = 0) => readme.indexOf(`\n${h}\n`, from);
  const install = line('## Install');
  const skills = line('## Skills');
  assert.ok(install !== -1, 'no ## Install heading');
  assert.ok(skills !== -1, 'no ## Skills heading');
  let prev = install;
  for (const h of ['### Claude Code', '### Codex CLI', '### OpenCode', '### omp']) {
    const at = line(h, install);
    assert.ok(at > prev, `${h} missing or out of order`);
    assert.ok(at < skills, `${h} is not before ## Skills`);
    prev = at;
  }
});

test('README in-page anchors resolve', () => {
  const readme = read('README.md').replace(/```[\s\S]*?```/g, '');
  const slugs = new Set(
    [...readme.matchAll(/^#{1,6} (.+)$/gm)].map(([, h]) =>
      h.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-'),
    ),
  );
  const links = [...readme.matchAll(/\]\(#([^)]+)\)/g)].map(([, a]) => a);
  for (const a of links) assert.ok(slugs.has(a), `#${a} has no matching heading`);
});
