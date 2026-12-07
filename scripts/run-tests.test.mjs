// Tests for scripts/run-tests.mjs. Run: node --test scripts/run-tests.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testFiles } from './run-tests.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

test('testFiles finds every test file outside the excluded directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'qf-run-tests-'));
  try {
    const files = [
      'b.test.mjs',
      'a/deep/c.test.mjs',
      'tests/unit.test.mjs',
      // Not tests.
      'a/helper.mjs',
      'a/old.test.js',
      // Excluded directories.
      'node_modules/pkg/x.test.mjs',
      'a/node_modules/pkg/y.test.mjs',
      '.git/hooks/z.test.mjs',
      '.worktrees/other/scripts/w.test.mjs',
      '.superpowers/sdd/scratch.test.mjs',
      'tests/fixtures/reports/f.test.mjs',
    ];
    for (const rel of files) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), '');
    }
    assert.deepEqual(testFiles(root), ['a/deep/c.test.mjs', 'b.test.mjs', 'tests/unit.test.mjs']);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("testFiles includes this repo's host-probes tests", () => {
  const found = testFiles(REPO);
  for (const f of ['scripts/host-probes/run.test.mjs', 'scripts/host-probes/shape.test.mjs', 'lib/install/install.test.mjs', 'scripts/run-tests.test.mjs']) {
    assert.ok(found.includes(f), `${f} not found`);
  }
  assert.deepEqual(found, [...found].sort());
});
