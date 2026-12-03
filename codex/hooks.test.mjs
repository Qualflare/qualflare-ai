import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { invocation } from '../lib/context.mjs';

const HOOK = new URL('./hooks.mjs', import.meta.url).pathname;
const fx = (n) => JSON.parse(readFileSync(new URL(`../tests/fixtures/hosts/codex/${n}.json`, import.meta.url), 'utf8'));

function setup({ config = { version: 1, stopHookEnabled: true } } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'qf-codex-'));
  const project = join(base, 'project');
  mkdirSync(join(project, '.qualflare'), { recursive: true });
  if (config) writeFileSync(join(project, '.qualflare', 'config.json'), JSON.stringify(config));
  const home = join(base, 'codex-home');
  const run = (input) => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: typeof input === 'string' ? input : JSON.stringify({ ...input, cwd: project }),
      env: { ...process.env, CODEX_HOME: home }, encoding: 'utf8',
    });
    return { status: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout) : null, raw: r.stdout };
  };
  return { project, home, run, stateFiles: () => { try { return readdirSync(join(home, 'qualflare', 'sessions')); } catch { return []; } } };
}

// SYNTHETIC: the live fixture is a one-line (trivial) change; this adds a new file.
const syntheticAdd = (sid, path = 'src/tax.js') => ({
  ...fx('post-tool-use-ok'), session_id: sid,
  tool_input: { command: `*** Begin Patch\n*** Add File: ${path}\n+export const rate = 0.2;\n*** End Patch` },
});
const msg = (n) => `🔍 Qualflare: ${n} source file(s) changed without test updates. Run ${invocation('codex', 'qf-cover')} to add coverage.`;

test('SessionStart returns codex context', () => {
  const { run, project } = setup();
  const { out } = run({ ...fx('session-start'), cwd: project });
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /"host":"codex"/);
});

test('trivial live fixture then Stop is silent', () => {
  const { run, project } = setup();
  const r = run({ ...fx('post-tool-use-ok'), session_id: 'A', cwd: project });
  assert.equal(r.status, 0); assert.equal(r.raw, '');
  assert.deepEqual(run({ ...fx('stop'), session_id: 'A' }).out, {});
});

test('synthetic non-trivial edit nudges once, then again when a new file is added', () => {
  const { run } = setup();
  assert.equal(run(syntheticAdd('B')).raw, '');
  assert.deepEqual(run({ ...fx('stop'), session_id: 'B' }).out, { systemMessage: msg(1) });
  assert.deepEqual(run({ ...fx('stop'), session_id: 'B' }).out, {});
  run({ ...fx('post-tool-use-ok'), session_id: 'B' });
  const r = run({ ...fx('stop'), session_id: 'B' });
  assert.deepEqual(r.out, { systemMessage: msg(2) });
  assert.ok(!r.raw.includes('decision'));
});

test('Bash PostToolUse is ignored', () => {
  const { run } = setup();
  run({ ...syntheticAdd('C'), tool_name: 'Bash' });
  assert.deepEqual(run({ ...fx('stop'), session_id: 'C' }).out, {});
});

test('config off, missing or malformed gives {}', () => {
  for (const config of [{ version: 1, stopHookEnabled: false }, null]) {
    const { run } = setup({ config });
    run(syntheticAdd('D'));
    assert.deepEqual(run({ ...fx('stop'), session_id: 'D' }).out, {});
  }
  const s = setup({ config: null });
  writeFileSync(join(s.project, '.qualflare', 'config.json'), '{nope');
  s.run(syntheticAdd('D'));
  assert.deepEqual(s.run({ ...fx('stop'), session_id: 'D' }).out, {});
});

test('source plus test edit gives {}', () => {
  const { run } = setup();
  run(syntheticAdd('E'));
  run(syntheticAdd('E', 'src/tax.test.js'));
  assert.deepEqual(run({ ...fx('stop'), session_id: 'E' }).out, {});
});

test('SessionEnd removes the state file', () => {
  const s = setup();
  s.run(syntheticAdd('F'));
  assert.equal(s.stateFiles().length, 1);
  const r = s.run({ ...fx('session-end'), session_id: 'F' });
  assert.equal(r.raw, '');
  assert.equal(s.stateFiles().length, 0);
});

test('garbage stdin and unknown events exit 0 silently', () => {
  const { run } = setup();
  for (const input of ['not json', '', '{}', JSON.stringify({ hook_event_name: 'Weird' })]) {
    const r = run(input);
    assert.equal(r.status, 0); assert.equal(r.raw, '');
  }
});

test('config is read from the project root when cwd is a nested package', () => {
  const base = mkdtempSync(join(tmpdir(), 'qf-codex-nested-'));
  const repo = join(base, 'repo');
  const web = join(repo, 'packages', 'web');
  mkdirSync(join(repo, '.git'), { recursive: true });
  mkdirSync(join(repo, '.qualflare'), { recursive: true });
  mkdirSync(web, { recursive: true });
  writeFileSync(join(repo, '.qualflare', 'test-state.md'), '# state');
  writeFileSync(join(repo, '.qualflare', 'config.json'), JSON.stringify({ version: 1, stopHookEnabled: true }));
  const run = (input) => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: JSON.stringify({ ...input, cwd: web }),
      env: { ...process.env, CODEX_HOME: join(base, 'codex-home') }, encoding: 'utf8',
    });
    return r.stdout.trim() ? JSON.parse(r.stdout) : null;
  };
  run(syntheticAdd('N'));
  assert.deepEqual(run({ ...fx('stop'), session_id: 'N' }), { systemMessage: msg(1) });
});
