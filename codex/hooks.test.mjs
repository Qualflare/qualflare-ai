import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { invocation } from '../lib/context.mjs';
import { defaultStateDir, openStore } from './state.mjs';

const HOOK = new URL('./hooks.mjs', import.meta.url).pathname;
const fx = (file) => JSON.parse(readFileSync(new URL(`../tests/fixtures/hosts/codex/${file}`, import.meta.url), 'utf8'));

function setup({ config = { version: 1, stopHookEnabled: true }, home: homeOf = (base) => join(base, 'codex-home') } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'qf-codex-'));
  const project = join(base, 'project');
  mkdirSync(join(project, '.qualflare'), { recursive: true });
  if (config) writeFileSync(join(project, '.qualflare', 'config.json'), JSON.stringify(config));
  const home = homeOf(base);
  const env = { ...process.env, CODEX_HOME: home };
  const stateDir = defaultStateDir(env);
  const run = (input) => {
    const r = spawnSync(process.execPath, [HOOK], {
      input: typeof input === 'string' ? input : JSON.stringify({ ...input, cwd: project }),
      env, encoding: 'utf8',
    });
    return { status: r.status, out: r.stdout.trim() ? JSON.parse(r.stdout) : null, raw: r.stdout };
  };
  return { project, home, env, stateDir, run, stateFiles: () => { try { return readdirSync(stateDir); } catch { return []; } } };
}

const stateName = (sid) => `${createHash('sha256').update(sid).digest('hex')}.json`;

// SYNTHETIC: the live fixture is a one-line (trivial) change; this adds a new file.
const syntheticAdd = (sid, path = 'src/tax.js') => ({
  ...fx('post-tool-use-ok.json'), session_id: sid,
  tool_input: { command: `*** Begin Patch\n*** Add File: ${path}\n+export const rate = 0.2;\n*** End Patch` },
});
const msg = (n) => `🔍 Qualflare: ${n} source file(s) changed without test updates. Run ${invocation('codex', 'qf-cover')} to add coverage.`;

test('SessionStart returns codex context', () => {
  const { run, project } = setup();
  const { out } = run({ ...fx('session-start.json'), cwd: project });
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /"host":"codex"/);
});

test('SessionStart context carries the payload cwd as project_root', () => {
  const { run, project } = setup();
  const { out } = run({ ...fx('session-start.json'), cwd: project });
  const line = out.hookSpecificOutput.additionalContext;
  assert.ok(line.startsWith('Qualflare context: '));
  assert.equal(JSON.parse(line.slice('Qualflare context: '.length)).project_root, project);
});

test('SessionStart prunes state older than seven days and keeps fresh state', () => {
  const { run, stateDir, stateFiles } = setup();
  const store = openStore(stateDir);
  store.record('old', [{ path: '/x', trivial: false }]);
  store.record('fresh', [{ path: '/y', trivial: false }]);
  const eightDaysAgo = new Date(Date.now() - 8 * 86_400_000);
  utimesSync(join(stateDir, stateName('old')), eightDaysAgo, eightDaysAgo);
  const r = run(fx('session-start.json'));
  assert.equal(r.status, 0);
  assert.deepEqual(stateFiles(), [stateName('fresh')]);
});

test('trivial live fixture then Stop is silent', () => {
  const { run, project } = setup();
  const r = run({ ...fx('post-tool-use-ok.json'), session_id: 'A', cwd: project });
  assert.equal(r.status, 0); assert.equal(r.raw, '');
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'A' }).out, {});
});

test('synthetic non-trivial edit nudges once, then again when a new file is added', () => {
  const { run } = setup();
  assert.equal(run(syntheticAdd('B')).raw, '');
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'B' }).out, { systemMessage: msg(1) });
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'B' }).out, {});
  run({ ...fx('post-tool-use-ok.json'), session_id: 'B' });
  const r = run({ ...fx('stop.json'), session_id: 'B' });
  assert.deepEqual(r.out, { systemMessage: msg(2) });
  assert.ok(!r.raw.includes('decision'));
});

test('Bash PostToolUse is ignored', () => {
  const { run } = setup();
  run({ ...syntheticAdd('C'), tool_name: 'Bash' });
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'C' }).out, {});
});

test('config off, missing or malformed gives {}', () => {
  for (const config of [{ version: 1, stopHookEnabled: false }, null]) {
    const { run } = setup({ config });
    run(syntheticAdd('D'));
    assert.deepEqual(run({ ...fx('stop.json'), session_id: 'D' }).out, {});
  }
  const s = setup({ config: null });
  writeFileSync(join(s.project, '.qualflare', 'config.json'), '{nope');
  s.run(syntheticAdd('D'));
  assert.deepEqual(s.run({ ...fx('stop.json'), session_id: 'D' }).out, {});
});

test('source plus test edit gives {}', () => {
  const { run } = setup();
  run(syntheticAdd('E'));
  run(syntheticAdd('E', 'src/tax.test.js'));
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'E' }).out, {});
});

test('SessionEnd keeps the state file', () => {
  const s = setup();
  s.run(syntheticAdd('F'));
  assert.deepEqual(s.stateFiles(), [stateName('F')]);
  const r = s.run({ ...fx('session-end.json'), session_id: 'F' });
  assert.equal(r.status, 0);
  assert.equal(r.raw, '');
  assert.deepEqual(s.stateFiles(), [stateName('F')]);
  assert.deepEqual(s.run({ ...fx('stop.json'), session_id: 'F' }).out, { systemMessage: msg(1) });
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
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'N' }), { systemMessage: msg(1) });
});

test('eight concurrent PostToolUse processes record all eight paths', async () => {
  const { project, env, stateDir } = setup();
  const paths = Array.from({ length: 8 }, (_, i) => `src/f${i}.js`);
  await Promise.all(paths.map((path) => new Promise((done, fail) => {
    const child = spawn(process.execPath, [HOOK], { env, stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', fail);
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`exit ${code}`))));
    child.stdin.end(JSON.stringify({ ...syntheticAdd('C', path), cwd: project }));
  })));
  const recorded = openStore(stateDir).read('C').edits.map((e) => e.path).sort();
  assert.deepEqual(recorded, paths.map((p) => resolve(project, p)).sort());
});

test('malformed payloads exit 0 with empty stdout', () => {
  const { run, project, stateFiles } = setup();
  const post = { ...syntheticAdd('M'), cwd: project };
  const { cwd: _cwd, ...noCwd } = post;
  const { tool_input: _input, ...noToolInput } = post;
  const start = { ...fx('session-start.json'), cwd: project };
  const { cwd: _startCwd, ...startNoCwd } = start;
  const rows = [
    ['missing cwd', noCwd],
    ['numeric cwd', { ...post, cwd: 42 }],
    ['SessionStart missing cwd', startNoCwd],
    ['SessionStart numeric cwd', { ...start, cwd: 42 }],
    ['numeric session_id', { ...post, session_id: 42 }],
    ['numeric tool_input.command', { ...post, tool_input: { command: 42 } }],
    ['missing tool_input', noToolInput],
  ];
  for (const [name, payload] of rows) {
    const r = run(JSON.stringify(payload));
    assert.equal(r.status, 0, name);
    assert.equal(r.raw, '', name);
    assert.deepEqual(stateFiles(), [], `${name} writes no state`);
  }
});

test('an unwritable state dir exits 0 with empty stdout', () => {
  const s = setup({
    home: (base) => {
      writeFileSync(join(base, 'blocker'), '');
      return join(base, 'blocker', 'codex-home');
    },
  });
  const r = s.run(syntheticAdd('U'));
  assert.equal(r.status, 0);
  assert.equal(r.raw, '');
  const start = s.run(fx('session-start.json'));
  assert.equal(start.status, 0);
  assert.match(start.out.hookSpecificOutput.additionalContext, /"host":"codex"/, 'a failed prune still gives the context');
  assert.deepEqual(s.run({ ...fx('stop.json'), session_id: 'U' }).out, {});
});

test('a PostToolUse with agent_id is recorded under the payload session_id', () => {
  const { run, stateFiles } = setup();
  run({ ...syntheticAdd('P'), agent_id: 'sub-1', agent_type: 'worker' });
  assert.deepEqual(stateFiles(), [stateName('P')]);
  assert.deepEqual(run({ ...fx('stop.json'), session_id: 'P' }).out, { systemMessage: msg(1) });
});

test('remove deletes the state, lock and tmp files of a session', () => {
  const { run, stateDir, stateFiles } = setup();
  run(syntheticAdd('R'));
  run(syntheticAdd('K'));
  const file = join(stateDir, stateName('R'));
  writeFileSync(`${file}.lock`, '');
  writeFileSync(`${file}.4242.tmp`, '{}');
  writeFileSync(join(stateDir, `${stateName('K')}.4242.tmp`), '{}');
  openStore(stateDir).remove('R');
  assert.ok(!existsSync(file));
  assert.deepEqual(stateFiles().sort(), [stateName('K'), `${stateName('K')}.4242.tmp`].sort());
});

test('stop_hook_active true still exits 0', () => {
  const { run } = setup();
  run(syntheticAdd('S'));
  const r = run({ ...fx('stop.json'), session_id: 'S', stop_hook_active: true });
  assert.equal(r.status, 0);
  assert.deepEqual(r.out, { systemMessage: msg(1) });
});
