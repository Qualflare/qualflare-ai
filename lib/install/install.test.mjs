import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync,
  realpathSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installPaths } from './paths.mjs';
import { RUNTIME_FILES, copyPackage } from './package.mjs';
import { codexHookGroups } from './codex.mjs';
import { InstallConflict, install, status, uninstall } from './index.mjs';
import { OPENCODE_NOTICE } from './opencode.mjs';
import { main } from '../../bin/qualflare-ai.mjs';

const SKILLS = ['qf-cover', 'qf-doctor', 'qf-fix', 'qf-hook', 'qf-init', 'qf-run', 'qf-state', 'qf-update'];
const EVENTS = ['SessionStart', 'PostToolUse', 'Stop', 'SessionEnd'];
const NOW = () => Date.parse('2026-12-02T10:00:00.000Z');

function put(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** A synthetic package source tree (no opencode/ yet, like the repo before Task 7). */
function makeSource(base, version) {
  const root = join(base, `src-${version}`);
  put(join(root, 'package.json'), JSON.stringify({ name: 'qualflare-ai', version, type: 'module' }));
  put(join(root, 'LICENSE'), 'license\n');
  put(join(root, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'qualflare', version }));
  put(join(root, '.claude-plugin', 'marketplace.json'), '{}');
  for (const s of SKILLS) put(join(root, 'skills', s, 'SKILL.md'), `---\nname: ${s}\n---\n${version}\n`);
  put(join(root, 'hooks', 'classify.mjs'), 'export {};\n');
  put(join(root, 'hooks', 'classify.test.mjs'), 'throw new Error("test copied");\n');
  put(join(root, 'lib', 'context.mjs'), 'export {};\n');
  put(join(root, 'lib', 'install', 'index.mjs'), 'export {};\n');
  put(join(root, 'lib', 'install', 'install.test.mjs'), 'throw new Error("test copied");\n');
  put(join(root, 'codex', 'hooks.mjs'), `// ${version}\n`);
  put(join(root, 'bin', 'qualflare-ai.mjs'), 'export {};\n');
  put(join(root, 'tests', 'fixtures', 'x.json'), '{}');
  put(join(root, 'README.md'), 'readme\n');
  return root;
}

function setup() {
  const base = mkdtempSync(join(realpathSync(tmpdir()), 'qf-install-'));
  const env = {
    HOME: join(base, 'home'),
    CODEX_HOME: join(base, 'codex-home'),
    XDG_DATA_HOME: join(base, 'xdg-data'),
    XDG_CONFIG_HOME: join(base, 'xdg-config'),
  };
  mkdirSync(env.HOME, { recursive: true });
  const paths = installPaths(env);
  const readHooks = () => JSON.parse(readFileSync(paths.codexHooks, 'utf8'));
  const snapshot = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).sort() : null);
  return { base, env, paths, readHooks, snapshot, src: (v) => makeSource(base, v) };
}

const commandFor = (root) => `node "${join(root, 'codex', 'hooks.mjs')}"`;
const codexNotices = (root) => [
  'Added or changed Codex hooks (not trusted yet):',
  `  SessionStart  ${commandFor(root)}`,
  `  PostToolUse   ${commandFor(root)}`,
  `  Stop          ${commandFor(root)}`,
  `  SessionEnd    ${commandFor(root)}`,
  'Open Codex and run /hooks to review and trust each Qualflare hook listed above.',
];

test('installPaths follows XDG, CODEX_HOME and HOME defaults', () => {
  assert.deepEqual(installPaths({ HOME: '/h' }), {
    data: '/h/.local/share/qualflare-ai',
    codexSkills: '/h/.agents/skills',
    codexHooks: '/h/.codex/hooks.json',
    opencodePlugin: '/h/.config/opencode/plugins/qualflare-ai',
  });
  assert.deepEqual(installPaths({ HOME: '/h', CODEX_HOME: '/c', XDG_DATA_HOME: '/d', XDG_CONFIG_HOME: '/x' }), {
    data: '/d/qualflare-ai',
    codexSkills: '/h/.agents/skills',
    codexHooks: '/c/hooks.json',
    opencodePlugin: '/x/opencode/plugins/qualflare-ai',
  });
});

test('copyPackage copies the whitelist without tests and skips absent entries', () => {
  const { base, src } = setup();
  const root = src('0.23.0');
  const dest = join(base, 'out', '0.23.0');
  assert.deepEqual(RUNTIME_FILES, ['package.json', 'LICENSE', '.claude-plugin/plugin.json', 'skills', 'hooks', 'lib', 'codex', 'opencode', 'bin']);
  copyPackage(root, dest);
  const files = readdirSync(dest, { recursive: true }).sort();
  assert.ok(files.includes(join('codex', 'hooks.mjs')));
  assert.ok(existsSync(join(dest, '.claude-plugin', 'plugin.json')));
  assert.ok(!existsSync(join(dest, '.claude-plugin', 'marketplace.json')));
  assert.ok(!existsSync(join(dest, 'hooks', 'classify.test.mjs')));
  assert.ok(!existsSync(join(dest, 'lib', 'install', 'install.test.mjs')));
  assert.ok(existsSync(join(dest, 'lib', 'install', 'index.mjs')));
  assert.ok(!existsSync(join(dest, 'tests')));
  assert.ok(!existsSync(join(dest, 'README.md')));
  assert.ok(!existsSync(join(dest, 'opencode')));
  assert.deepEqual(readdirSync(join(base, 'out')), ['0.23.0']);
});

test('codexHookGroups defines one group per event with matchers and timeouts', () => {
  const groups = codexHookGroups('/d/qualflare-ai/0.23.0');
  const command = 'node "/d/qualflare-ai/0.23.0/codex/hooks.mjs"';
  assert.deepEqual(groups, {
    SessionStart: [{ matcher: 'startup|clear|compact', hooks: [{ type: 'command', command, timeout: 10 }] }],
    PostToolUse: [{ matcher: '^apply_patch$', hooks: [{ type: 'command', command, timeout: 10 }] }],
    Stop: [{ hooks: [{ type: 'command', command, timeout: 10 }] }],
    SessionEnd: [{ hooks: [{ type: 'command', command, timeout: 3 }] }],
  });
});

test('fresh codex install links eight skills and adds four hook groups', async () => {
  const { env, paths, readHooks, src } = setup();
  const result = await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const root = join(paths.data, '0.23.0');
  assert.equal(result.version, '0.23.0');
  for (const s of SKILLS) {
    const link = join(paths.codexSkills, s);
    assert.ok(lstatSync(link).isSymbolicLink(), `${s} is a symlink`);
    assert.equal(readlinkSync(link), join(root, 'skills', s));
    assert.match(readFileSync(join(link, 'SKILL.md'), 'utf8'), /0\.23\.0/);
  }
  assert.deepEqual(readdirSync(paths.codexSkills).sort(), SKILLS);
  assert.deepEqual(readHooks(), { hooks: codexHookGroups(root) });
  assert.equal(readHooks().hooks.SessionStart[0].matcher, 'startup|clear|compact');
  assert.equal(readHooks().hooks.PostToolUse[0].matcher, '^apply_patch$');
  assert.deepEqual(result.notices, codexNotices(root));
  assert.ok(result.changes.length > 0);
  assert.ok(!existsSync(join(env.CODEX_HOME, 'config.toml')));
  const record = JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8'));
  assert.deepEqual(record, {
    version: 1,
    hosts: { codex: { version: '0.23.0', skills: SKILLS.map((s) => join(paths.codexSkills, s)), hooksFile: paths.codexHooks } },
  });
});

test('codex install leaves an existing config.toml byte-identical', async () => {
  const { env, src } = setup();
  const toml = '[features]\nhooks = true\n\n[hooks.state]\n"x" = { trusted_hash = "abc" }\n';
  put(join(env.CODEX_HOME, 'config.toml'), toml);
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await uninstall({ host: 'codex', env });
  assert.equal(readFileSync(join(env.CODEX_HOME, 'config.toml'), 'utf8'), toml);
});

test('existing user hooks survive install and uninstall', async () => {
  const { env, paths, readHooks, src } = setup();
  const pre = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre', timeout: 5 }] };
  const userStop = { hooks: [{ type: 'command', command: 'say done' }] };
  const original = { hooks: { PreToolUse: [pre], Stop: [userStop] }, extra: { keep: true } };
  put(paths.codexHooks, JSON.stringify(original));

  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const after = readHooks();
  const root = join(paths.data, '0.23.0');
  assert.deepEqual(after.hooks.PreToolUse, [pre]);
  assert.deepEqual(after.hooks.Stop[0], userStop);
  assert.deepEqual(after.hooks.Stop[1], codexHookGroups(root).Stop[0]);
  assert.equal(after.hooks.Stop.length, 2);
  assert.deepEqual(after.extra, { keep: true });
  const backups = readdirSync(env.CODEX_HOME).filter((n) => n.startsWith('hooks.json.qualflare-backup-'));
  assert.deepEqual(backups, ['hooks.json.qualflare-backup-2026-12-02T10:00:00.000Z']);
  assert.deepEqual(JSON.parse(readFileSync(join(env.CODEX_HOME, backups[0]), 'utf8')), original);

  await uninstall({ host: 'codex', env });
  assert.deepEqual(readHooks(), original);
});

test('foreign skill aborts without writes', async () => {
  const { env, paths, snapshot, src } = setup();
  const foreign = join(paths.codexSkills, 'qf-run');
  put(join(foreign, 'SKILL.md'), 'mine\n');
  const foreignLink = join(paths.codexSkills, 'qf-fix');
  mkdirSync(join(env.HOME, 'elsewhere'), { recursive: true });
  const { symlinkSync } = await import('node:fs');
  symlinkSync(join(env.HOME, 'elsewhere'), foreignLink);
  put(paths.codexHooks, '{"hooks":{}}');
  const before = snapshot(env.HOME);

  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW }), (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.deepEqual(err.paths.sort(), [foreignLink, foreign].sort());
    assert.match(err.message, /qf-run/);
    return true;
  });
  assert.ok(!existsSync(paths.data));
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), '{"hooks":{}}');
  assert.deepEqual(snapshot(env.HOME), before);
  assert.deepEqual(readdirSync(env.CODEX_HOME), ['hooks.json']);
});

test('foreign opencode plugin aborts without writes', async () => {
  const { env, paths, src } = setup();
  put(join(paths.opencodePlugin, 'package.json'), '{}');
  await assert.rejects(install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW }), (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.deepEqual(err.paths, [paths.opencodePlugin]);
    return true;
  });
  assert.ok(!existsSync(paths.data));
  assert.ok(!lstatSync(paths.opencodePlugin).isSymbolicLink());
});

test('invalid hooks.json aborts without writes', async () => {
  const { env, paths, src } = setup();
  for (const bad of ['{ not json', '[]', '{"hooks":[]}', '{"hooks":{"Stop":{}}}']) {
    put(paths.codexHooks, bad);
    await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW }), (err) => {
      assert.ok(err instanceof InstallConflict, bad);
      assert.deepEqual(err.paths, [paths.codexHooks]);
      return true;
    });
    assert.equal(readFileSync(paths.codexHooks, 'utf8'), bad);
    assert.ok(!existsSync(paths.data));
    assert.ok(!existsSync(paths.codexSkills));
    assert.deepEqual(readdirSync(env.CODEX_HOME), ['hooks.json']);
  }
});

test('reinstall is idempotent', async () => {
  const { env, paths, readHooks, src } = setup();
  const source = src('0.23.0');
  await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  const hooks = readHooks();
  const again = await install({ host: 'codex', sourceRoot: source, env, now: () => NOW() + 60_000 });
  assert.deepEqual(again, { version: '0.23.0', changes: [], notices: [] });
  assert.deepEqual(readHooks(), hooks);
  assert.deepEqual(readdirSync(env.CODEX_HOME).filter((n) => n.includes('backup')), []);

  const first = await install({ host: 'opencode', sourceRoot: source, env, now: NOW });
  assert.deepEqual(first.notices, [OPENCODE_NOTICE]);
  const second = await install({ host: 'opencode', sourceRoot: source, env, now: NOW });
  assert.deepEqual(second, { version: '0.23.0', changes: [], notices: [] });
  assert.ok(existsSync(join(paths.data, '0.23.0')));
});

test('opencode notice text is exact', () => {
  assert.equal(OPENCODE_NOTICE, 'Restart OpenCode to load the plugin: quit OpenCode and stop its background service (`opencode serve --service`), which keeps running after the TUI exits.');
});

test('a re-added missing hook group is reported and appended', async () => {
  const { env, paths, readHooks, src } = setup();
  const source = src('0.23.0');
  await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  const doc = readHooks();
  delete doc.hooks.SessionEnd;
  put(paths.codexHooks, JSON.stringify(doc));
  const r = await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  const root = join(paths.data, '0.23.0');
  assert.deepEqual(r.notices, [codexNotices(root)[0], codexNotices(root)[4], codexNotices(root)[5]]);
  assert.deepEqual(readHooks(), { hooks: codexHookGroups(root) });
});

test('upgrade swaps versions', async () => {
  const { env, paths, readHooks, src } = setup();
  const pre = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre' }] };
  const userStop = { hooks: [{ type: 'command', command: 'say done' }] };
  put(paths.codexHooks, JSON.stringify({ hooks: { PreToolUse: [pre], Stop: [userStop] } }));
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  // A user group added after ours must also keep its index.
  const doc = readHooks();
  const later = { hooks: [{ type: 'command', command: 'echo later' }] };
  doc.hooks.Stop.push(later);
  put(paths.codexHooks, JSON.stringify(doc));
  const indexOf = (d) => Object.fromEntries(Object.entries(d.hooks).map(([e, gs]) => [e, gs.findIndex((g) => JSON.stringify(g).includes('qualflare-ai'))]));
  const before = indexOf(readHooks());

  const oldRoot = join(paths.data, '0.23.0');
  const newRoot = join(paths.data, '0.23.1');
  const r = await install({ host: 'codex', sourceRoot: src('0.23.1'), env, now: () => NOW() + 1000 });
  assert.equal(r.version, '0.23.1');
  assert.deepEqual(r.notices, codexNotices(newRoot));
  const after = readHooks();
  assert.deepEqual(indexOf(after), before);
  assert.deepEqual(after.hooks.PreToolUse, [pre]);
  assert.deepEqual(after.hooks.Stop, [userStop, codexHookGroups(newRoot).Stop[0], later]);
  for (const e of EVENTS) assert.deepEqual(after.hooks[e][before[e]], codexHookGroups(newRoot)[e][0]);
  for (const s of SKILLS) assert.equal(readlinkSync(join(paths.codexSkills, s)), join(newRoot, 'skills', s));
  assert.ok(!existsSync(oldRoot));
  assert.ok(existsSync(newRoot));
  assert.equal(JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8')).hosts.codex.version, '0.23.1');
});

test('upgrade swaps versions: a failed copy leaves the old version working', { skip: process.getuid?.() === 0 }, async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const hooks = readHooks();
  const broken = src('0.23.1');
  const unreadable = join(broken, 'skills', 'qf-run', 'SKILL.md');
  chmodSync(unreadable, 0o000);
  try {
    await assert.rejects(install({ host: 'codex', sourceRoot: broken, env, now: NOW }));
  } finally {
    chmodSync(unreadable, 0o644);
  }
  const oldRoot = join(paths.data, '0.23.0');
  for (const s of SKILLS) {
    const link = join(paths.codexSkills, s);
    assert.equal(readlinkSync(link), join(oldRoot, 'skills', s));
    assert.match(readFileSync(join(link, 'SKILL.md'), 'utf8'), /0\.23\.0/);
  }
  assert.deepEqual(readHooks(), hooks);
  assert.deepEqual(readdirSync(paths.data).sort(), ['0.23.0', 'install.json']);
});

test('opencode install links the package and keeps codex version alive', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const r = await install({ host: 'opencode', sourceRoot: src('0.23.1'), env, now: NOW });
  const a = join(paths.data, '0.23.0');
  const b = join(paths.data, '0.23.1');
  assert.deepEqual(r.notices, [OPENCODE_NOTICE]);
  assert.ok(lstatSync(paths.opencodePlugin).isSymbolicLink());
  assert.equal(readlinkSync(paths.opencodePlugin), b);
  assert.ok(existsSync(a) && existsSync(b));
  assert.deepEqual(JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8')).hosts.opencode, { version: '0.23.1', link: paths.opencodePlugin });

  const st = await status({ env });
  assert.equal(st.hosts.codex.version, '0.23.0');
  assert.equal(st.hosts.opencode.version, '0.23.1');
  assert.equal(st.hosts.opencode.ok, true);
  assert.equal(st.hosts.codex.ok, true);

  const u = await uninstall({ host: 'codex', env });
  assert.ok(u.changes.length > 0);
  assert.ok(!existsSync(a));
  assert.ok(existsSync(b));
  assert.equal(readlinkSync(paths.opencodePlugin), b);
  assert.deepEqual(readdirSync(paths.codexSkills), []);

  await uninstall({ host: 'opencode', env });
  assert.ok(!existsSync(paths.opencodePlugin));
  assert.ok(!existsSync(b));
  assert.ok(!existsSync(join(paths.data, 'install.json')));
});

test('uninstall removes only owned paths', async () => {
  const { env, paths, readHooks, src } = setup();
  const project = join(env.HOME, 'project');
  put(join(project, '.qualflare', 'test-state.md'), '# state\n');
  put(join(project, '.qualflare', 'config.json'), '{"version":1,"stopHookEnabled":true}');
  put(join(paths.codexSkills, 'my-skill', 'SKILL.md'), 'mine\n');
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW });
  // The user replaces one recorded link with their own skill: no longer ours.
  const { rmSync } = await import('node:fs');
  rmSync(join(paths.codexSkills, 'qf-state'));
  put(join(paths.codexSkills, 'qf-state', 'SKILL.md'), 'user copy\n');

  const r = await uninstall({ host: 'codex', env });
  assert.ok(r.changes.length > 0);
  assert.deepEqual(readdirSync(paths.codexSkills).sort(), ['my-skill', 'qf-state']);
  assert.equal(readFileSync(join(paths.codexSkills, 'qf-state', 'SKILL.md'), 'utf8'), 'user copy\n');
  assert.equal(readFileSync(join(project, '.qualflare', 'test-state.md'), 'utf8'), '# state\n');
  assert.equal(readFileSync(join(project, '.qualflare', 'config.json'), 'utf8'), '{"version":1,"stopHookEnabled":true}');
  assert.deepEqual(readHooks(), { hooks: {} });
  assert.ok(existsSync(join(paths.data, '0.23.0')), 'opencode still uses 0.23.0');

  assert.deepEqual(await uninstall({ host: 'codex', env }), { changes: [] });
  await uninstall({ host: 'opencode', env });
  assert.ok(!existsSync(join(paths.data, '0.23.0')));
});

test('install refuses win32 and unknown hosts', async () => {
  const { env, src } = setup();
  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, platform: 'win32' }), /Windows is not supported yet/);
  await assert.rejects(install({ host: 'claude', sourceRoot: src('0.23.0'), env }), /host/);
});

test('CLI prints notices, conflicts and exits 1 on win32', async () => {
  const { env, paths, src } = setup();
  const io = () => {
    const out = [];
    const err = [];
    return { out, err, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } };
  };
  let o = io();
  assert.equal(await main(['install', '--host', 'codex'], { ...o, env, platform: 'win32', sourceRoot: src('0.23.0') }), 1);
  assert.match(o.err.join(''), /Windows is not supported yet/);
  assert.ok(!existsSync(paths.data));

  o = io();
  assert.equal(await main(['install', '--host', 'codex'], { ...o, env, platform: 'darwin', sourceRoot: src('0.23.0'), now: NOW }), 0);
  const printed = o.out.join('');
  for (const line of codexNotices(join(paths.data, '0.23.0'))) assert.ok(printed.includes(`${line}\n`), line);

  put(join(paths.opencodePlugin, 'x'), '');
  o = io();
  assert.equal(await main(['install', '--host', 'opencode'], { ...o, env, platform: 'darwin', sourceRoot: src('0.23.0'), now: NOW }), 1);
  assert.ok(o.err.join('').includes(paths.opencodePlugin));

  o = io();
  assert.equal(await main(['status'], { ...o, env, platform: 'darwin' }), 0);
  assert.equal(JSON.parse(o.out.join('')).hosts.codex.version, '0.23.0');

  o = io();
  assert.equal(await main(['install'], { ...o, env, platform: 'darwin' }), 1);
  assert.match(o.err.join(''), /Usage/);
});

test('the installed hooks.json command runs through a symlinked data dir', async () => {
  const { spawnSync } = await import('node:child_process');
  const { symlinkSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { base, env } = setup();
  // XDG_DATA_HOME behind a symlink (stow-managed ~/.local, symlinked /home, macOS /tmp).
  mkdirSync(join(base, 'real-data'));
  symlinkSync(join(base, 'real-data'), join(base, 'linked-data'));
  env.XDG_DATA_HOME = join(base, 'linked-data');
  const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  await install({ host: 'codex', sourceRoot: repo, env, now: NOW });

  const doc = JSON.parse(readFileSync(installPaths(env).codexHooks, 'utf8'));
  const command = doc.hooks.SessionStart[0].hooks[0].command;
  assert.ok(command.includes(join(base, 'linked-data')), command);
  const project = join(base, 'project');
  mkdirSync(project);
  const r = spawnSync('sh', ['-c', command], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', session_id: 's1', cwd: project, source: 'startup' }),
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: env.HOME, CODEX_HOME: env.CODEX_HOME },
  });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(out.hookSpecificOutput.additionalContext, /^Qualflare context: \{"host":"codex","project_root":/);
});
