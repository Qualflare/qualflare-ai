// Tests for scripts/release-guards.mjs. Run: node --test scripts/release-guards.test.mjs
// Nothing here runs git or scripts/release.sh: the entry gets its git facts as flags.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bumpReadmePins, checkRelease } from './release-guards.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'release-guards.mjs');
const REPO = join(dirname(SCRIPT), '..');

const OK = { version: '0.24.0', current: '0.23.0', branch: 'main', clean: true, upToDate: true, tagExists: false };

test('checkRelease accepts a clean main release', () => {
  assert.deepEqual(checkRelease(OK), []);
  // Numeric, not string, order: 0.10.0 follows 0.9.9.
  assert.deepEqual(checkRelease({ ...OK, version: '0.10.0', current: '0.9.9' }), []);
});

test('checkRelease rejects a non-main branch', () => {
  const errors = checkRelease({ ...OK, branch: 'fix/agents-review' });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /fix\/agents-review/);
  assert.match(errors[0], /main/);
});

test('checkRelease rejects a dirty tree', () => {
  const errors = checkRelease({ ...OK, clean: false });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /working tree/);
});

test('checkRelease rejects a version not greater than current', () => {
  for (const version of ['0.23.0', '0.22.9', '0.9.0']) {
    const errors = checkRelease({ ...OK, version });
    assert.equal(errors.length, 1, version);
    assert.match(errors[0], new RegExp(`${version.replace(/\./g, '\\.')} is not greater than .*0\\.23\\.0`));
  }
  assert.equal(checkRelease({ ...OK, version: '1.0' }).length, 1, 'a two-segment version is not semver');
});

test('checkRelease rejects an existing tag', () => {
  const errors = checkRelease({ ...OK, tagExists: true });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /v0\.24\.0 already exists/);
});

test('checkRelease rejects a branch behind origin', () => {
  const errors = checkRelease({ ...OK, upToDate: false });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /origin\/main/);
});

test('bumpReadmePins rewrites every install pin', () => {
  const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
  const pins = (text) => [...text.matchAll(/#v(\d+\.\d+\.\d+)/g)].map(([, v]) => v);
  assert.ok(pins(readme).length >= 6, `README has ${pins(readme).length} pins`);
  const bumped = bumpReadmePins(readme, '9.10.11');
  assert.equal(pins(bumped).length, pins(readme).length);
  for (const v of pins(bumped)) assert.equal(v, '9.10.11');
  assert.match(bumped, /npx --yes github:Qualflare\/qualflare-ai#v9\.10\.11 install --host codex/);
});

test('bumpReadmePins leaves other versions in the text alone', () => {
  const text = [
    'npx --yes github:Qualflare/qualflare-ai#v0.23.0 status',
    'Full detail is in the [v0.23.0 release notes](https://github.com/Qualflare/qualflare-ai/releases/tag/v0.23.0).',
    'OpenCode 2.4.3 or newer is required; see other/repo#v1.2.3.',
  ].join('\n');
  const bumped = bumpReadmePins(text, '0.24.0');
  assert.equal(bumped, text.replace('qualflare-ai#v0.23.0 status', 'qualflare-ai#v0.24.0 status'));
});

const entry = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

test('the check entry turns git facts into errors and an exit code', () => {
  const fine = entry('check', '--version=0.24.0', '--current=0.23.0', '--branch=main', '--status=', '--head=abc', '--origin-main=abc', '--tag=');
  assert.equal(fine.status, 0, fine.stderr);
  const bad = entry('check', '--version=0.23.0', '--current=0.23.0', '--branch=dev', '--status= M README.md', '--head=abc', '--origin-main=def', '--tag=0123abcd');
  assert.equal(bad.status, 1);
  const lines = bad.stderr.trim().split('\n');
  assert.equal(lines.length, 5, bad.stderr);
  for (const l of lines) assert.match(l, /^Error: /);
});

test('the bump-pins entry rewrites the files it is given', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qf-release-guards-'));
  try {
    const file = join(dir, 'README.md');
    writeFileSync(file, 'npx github:Qualflare/qualflare-ai#v0.23.0 install\n');
    const r = entry('bump-pins', '0.24.0', file);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(file, 'utf8'), 'npx github:Qualflare/qualflare-ai#v0.24.0 install\n');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
