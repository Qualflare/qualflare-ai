import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './main.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** The repo reached through a symlink, as when <data>, $HOME or /tmp is a symlink. */
function linkedRepo() {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'qf-main-'));
  const link = join(base, 'linked-repo');
  symlinkSync(REPO, link);
  return { base, link };
}

test('isMain compares realpaths, so a symlinked argv[1] still counts', () => {
  const { link } = linkedRepo();
  const url = new URL('./main.mjs', import.meta.url).href;
  assert.equal(isMain(url, join(REPO, 'lib', 'main.mjs')), true);
  assert.equal(isMain(url, join(link, 'lib', 'main.mjs')), true);
  assert.equal(isMain(url, join(REPO, 'lib', 'config.mjs')), false);
  assert.equal(isMain(url, join(REPO, 'lib', 'missing.mjs')), false);
  assert.equal(isMain(url, undefined), false);
});

test('every CLI entry point runs when invoked through a symlinked path', () => {
  const { base, link } = linkedRepo();
  const run = (rel, args = [], input = '') => spawnSync(process.execPath, [join(link, rel), ...args], {
    input, encoding: 'utf8', env: { ...process.env, CODEX_HOME: join(base, 'codex-home') },
  });

  const project = join(base, 'project');
  mkdirSync(project);
  const hook = run('codex/hooks.mjs', [], JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's', cwd: project, source: 'startup' }));
  assert.equal(hook.status, 0);
  assert.match(JSON.parse(hook.stdout).hookSpecificOutput.additionalContext, /^Qualflare context: .*"host":"codex"/);

  const skills = run('scripts/check-skills.mjs', [REPO]);
  assert.equal(skills.status, 0, skills.stderr);
  assert.match(skills.stdout, /check-skills: \d+ checks passed/);

  const manifests = run('scripts/validate-manifests.mjs', [REPO]);
  assert.equal(manifests.status, 0, manifests.stderr);
  assert.match(manifests.stdout, /^OK: manifests valid/);

  const slugs = run('scripts/slugs.mjs');
  assert.equal(slugs.status, 2);
  assert.match(slugs.stderr, /^usage: slugs\.mjs/);

  const bin = run('bin/qualflare-ai.mjs');
  assert.equal(bin.status, 1);
  assert.match(bin.stderr, /^Usage: qualflare-ai/);
});
