import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sessionStartOutput } from '../lib/context.mjs';

const HOOK = new URL('./session-start.mjs', import.meta.url).pathname;
const run = (input, args = ['--host', 'claude']) =>
  spawnSync('node', [HOOK, ...args], { input, encoding: 'utf8' });

test('emits SessionStart additionalContext for the claude host', () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'qf-ss-')));
  try {
    const r = run(JSON.stringify({ cwd: tmp }));
    assert.equal(r.status, 0);
    assert.deepEqual(JSON.parse(r.stdout), sessionStartOutput('claude', tmp));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('malformed stdin exits 0 with empty stdout', () => {
  const r = run('not json');
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('unknown host exits 0 with empty stdout', () => {
  const r = run(JSON.stringify({ cwd: '/tmp' }), ['--host', 'nope']);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});
