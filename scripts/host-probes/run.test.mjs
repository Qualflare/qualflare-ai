import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RUN = fileURLToPath(new URL('./run.sh', import.meta.url));
const OPENCODE = fileURLToPath(new URL('../../tests/fixtures/hosts/opencode/', import.meta.url));

test('run.sh parses with bash -n', () => {
  const r = spawnSync('bash', ['-n', RUN], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('run.sh diff reports a changed type', (t) => {
  const profile = mkdtempSync(join(tmpdir(), 'qf-probe-diff-'));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const captured = join(profile, 'captured');
  mkdirSync(captured);
  // Every opencode fixture is "captured" as <base>-1.json; only execution-succeeded's seq changes type.
  for (const name of readdirSync(OPENCODE).filter((file) => file.endsWith('.json'))) {
    const value = JSON.parse(readFileSync(join(OPENCODE, name), 'utf8'));
    if (name === 'execution-succeeded.json') value.durable.seq = String(value.durable.seq);
    writeFileSync(join(captured, name.replace(/\.json$/, '-1.json')), JSON.stringify(value));
  }
  const r = spawnSync('bash', [RUN, 'diff', 'opencode', profile], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /DIFFERENT {3}opencode\/execution-succeeded\.json <- execution-succeeded-1\.json/);
  assert.match(r.stdout, /changed type: +durable\.seq: number -> string/);
  assert.equal(r.stdout.match(/^DIFFERENT/gm).length, 1, r.stdout);
  assert.doesNotMatch(r.stdout, /NO CAPTURE|missing in capture|extra in capture/);
});
