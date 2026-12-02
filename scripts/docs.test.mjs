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

test('README tested-hosts rows show dated evidence and what is pending', () => {
  const readme = read('README.md');
  const section = readme.slice(readme.indexOf('## Tested hosts'), readme.indexOf('\n## ', readme.indexOf('## Tested hosts') + 1));
  const rows = section.split('\n').filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const [header, , ...body] = rows;
  assert.deepEqual(header, ['Host', 'Version', 'OS', 'Verified (date)', 'Pending Task 9']);
  assert.deepEqual(body.map((r) => r[0]), ['Claude Code', 'Codex CLI', 'OpenCode', 'omp']);
  for (const [host, , , verified, pending] of body) {
    assert.ok(pending, `${host}: nothing marked pending Task 9`);
    // Any live claim carries the date it was observed; CI-only rows say CI.
    assert.match(verified, /\d{4}-\d{2}-\d{2}|in CI/, host);
  }
});
