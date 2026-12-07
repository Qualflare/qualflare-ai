import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync,
  realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { installPaths, lstatOrNull } from './paths.mjs';
import { RUNTIME_FILES, copyPackage } from './package.mjs';
import {
  CODEX_MIXED_NOTICE, CODEX_RESTART_NOTICE, CODEX_UNINSTALL_NOTICE, codexHookGroups, codexLeftoverNotice, isQualflareHandler,
} from './codex.mjs';
import { InstallConflict, install, status, uninstall } from './index.mjs';
import {
  MIN_OPENCODE, OPENCODE_NOTICE, OPENCODE_V2_NOTICE, atLeast, findOpencode, parseOpencodeVersion,
} from './opencode.mjs';
import { MARKETPLACE_HELP, main } from '../../bin/qualflare-ai.mjs';

const SKILLS = ['qf-cover', 'qf-doctor', 'qf-fix', 'qf-hook', 'qf-init', 'qf-run', 'qf-state', 'qf-update'];
const EVENTS = ['SessionStart', 'PostToolUse', 'Stop'];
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
  });
});

test('fresh codex install links eight skills and adds three hook groups', async () => {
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
  assert.deepEqual(Object.keys(record), ['version', 'hosts', 'packages']);
  assert.equal(record.version, 1);
  assert.deepEqual(record.hosts, { codex: { version: '0.23.0', skills: SKILLS.map((s) => join(paths.codexSkills, s)), hooksFile: paths.codexHooks } });
  assert.deepEqual(Object.keys(record.packages), ['0.23.0']);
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
  assert.deepEqual(first.notices, [OPENCODE_NOTICE, OPENCODE_V2_NOTICE]);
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
  delete doc.hooks.Stop;
  put(paths.codexHooks, JSON.stringify(doc));
  const r = await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  const root = join(paths.data, '0.23.0');
  assert.deepEqual(r.notices, [codexNotices(root)[0], codexNotices(root)[3], codexNotices(root)[4]]);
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
  assert.deepEqual(r.notices, [...codexNotices(newRoot), CODEX_RESTART_NOTICE]);
  const after = readHooks();
  assert.deepEqual(indexOf(after), before);
  assert.deepEqual(after.hooks.PreToolUse, [pre]);
  assert.deepEqual(after.hooks.Stop, [userStop, codexHookGroups(newRoot).Stop[0], later]);
  for (const e of EVENTS) assert.deepEqual(after.hooks[e][before[e]], codexHookGroups(newRoot)[e][0]);
  for (const s of SKILLS) assert.equal(readlinkSync(join(paths.codexSkills, s)), join(newRoot, 'skills', s));
  assert.ok(existsSync(oldRoot), 'the previous version stays until the next install');
  assert.ok(existsSync(newRoot));
  assert.equal(JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8')).hosts.codex.version, '0.23.1');
});

test('upgrade removes the SessionEnd group an older install added', async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const oldRoot = join(paths.data, '0.23.0');
  const userEnd = { hooks: [{ type: 'command', command: 'echo bye' }] };
  // What 0.23.0 and earlier wrote: a fourth group, SessionEnd, with a 3 s timeout.
  const doc = readHooks();
  doc.hooks.SessionEnd = [{ hooks: [{ type: 'command', command: commandFor(oldRoot), timeout: 3 }] }, userEnd];
  put(paths.codexHooks, JSON.stringify(doc));

  const newRoot = join(paths.data, '0.23.1');
  const r = await install({ host: 'codex', sourceRoot: src('0.23.1'), env, now: () => NOW() + 1000 });
  const after = readHooks();
  assert.deepEqual(after.hooks.SessionEnd, [userEnd], 'only the Qualflare SessionEnd group is removed');
  assert.deepEqual(Object.keys(after.hooks).sort(), [...EVENTS, 'SessionEnd'].sort());
  for (const e of EVENTS) assert.deepEqual(after.hooks[e], codexHookGroups(newRoot)[e]);
  // userEnd moved from index 1 to 0, so its positional trust key changed (C7): point to /hooks.
  assert.deepEqual(r.notices, [...codexNotices(newRoot), CODEX_UNINSTALL_NOTICE, CODEX_RESTART_NOTICE]);

  // A user group before the removed one keeps its index: no /hooks notice for it.
  const before = readHooks();
  before.hooks.SessionEnd = [userEnd, { hooks: [{ type: 'command', command: commandFor(newRoot), timeout: 3 }] }];
  put(paths.codexHooks, JSON.stringify(before));
  const kept = await install({ host: 'codex', sourceRoot: src('0.23.1'), env, now: () => NOW() + 2000 });
  assert.deepEqual(readHooks().hooks.SessionEnd, [userEnd]);
  assert.deepEqual(kept.notices, []);

  // Without a user group the SessionEnd event disappears, and nothing shifts.
  const again = readHooks();
  again.hooks.SessionEnd = [{ hooks: [{ type: 'command', command: commandFor(newRoot), timeout: 3 }] }];
  put(paths.codexHooks, JSON.stringify(again));
  const gone = await install({ host: 'codex', sourceRoot: src('0.23.1'), env, now: () => NOW() + 3000 });
  assert.deepEqual(readHooks(), { hooks: codexHookGroups(newRoot) });
  assert.deepEqual(gone.notices, []);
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
  assert.deepEqual(r.notices, [OPENCODE_NOTICE, OPENCODE_V2_NOTICE]);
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

  assert.deepEqual(await uninstall({ host: 'codex', env }), { changes: [], notices: [] });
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

/** Runs the CLI with captured stdout/stderr; returns { code, out, err }. */
async function runCli(argv, env) {
  const out = [];
  const err = [];
  const code = await main(argv, {
    env, platform: 'darwin', now: NOW, stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) },
  });
  return { code, out: out.join(''), err: err.join('') };
}

for (const host of ['omp', 'claude']) {
  test(`CLI: install --host ${host} prints the marketplace commands and exits 1`, async () => {
    const { env, paths } = setup();
    const r = await runCli(['install', '--host', host], env);
    assert.equal(r.code, 1);
    assert.equal(r.out, '');
    assert.ok(r.err.startsWith(`qualflare-ai does not install for ${host}; use its plugin marketplace:\n`), r.err);
    for (const line of MARKETPLACE_HELP[host]) assert.ok(r.err.includes(`${line}\n`), line);
    assert.doesNotMatch(r.err, /Usage/);
    assert.ok(!existsSync(paths.data));
  });
}

test('CLI: the marketplace commands are the documented ones', () => {
  assert.deepEqual(MARKETPLACE_HELP, {
    claude: ['/plugin marketplace add Qualflare/qualflare-ai', '/plugin install qualflare@qualflare'],
    omp: ['omp plugin marketplace add Qualflare/qualflare-ai', 'omp plugin install qualflare@qualflare'],
  });
});

test('CLI: usage mentions omp and claude', async () => {
  const { env } = setup();
  const r = await runCli([], env);
  assert.equal(r.code, 1);
  assert.match(r.err, /^Usage: /);
  assert.match(r.err, /\bomp\b/);
  assert.match(r.err, /\bclaude\b/);
});

test('CLI: an unknown host still prints the usage and exits 1', async () => {
  const { env, paths } = setup();
  for (const argv of [['install', '--host', 'cursor'], ['install', '--host=cursor'], ['uninstall', '--host', 'vim']]) {
    const r = await runCli(argv, env);
    assert.equal(r.code, 1, argv.join(' '));
    assert.equal(r.out, '');
    assert.match(r.err, /^Usage: /);
    assert.doesNotMatch(r.err, /marketplace add/);
  }
  assert.ok(!existsSync(paths.data));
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

test('changing CODEX_HOME strips Qualflare groups from the previously recorded hooks.json', async () => {
  const { base, env, paths, src } = setup();
  const userStop = { hooks: [{ type: 'command', command: 'say done' }] };
  put(paths.codexHooks, JSON.stringify({ hooks: { Stop: [userStop] } }));
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const oldHooks = paths.codexHooks;

  const envB = { ...env, CODEX_HOME: join(base, 'codex-home-b') };
  const r = await install({ host: 'codex', sourceRoot: src('0.23.1'), env: envB, now: () => NOW() + 1000 });
  assert.deepEqual(JSON.parse(readFileSync(oldHooks, 'utf8')), { hooks: { Stop: [userStop] } }, 'old file: user groups only');
  assert.ok(readdirSync(env.CODEX_HOME).some((n) => n.startsWith('hooks.json.qualflare-backup-')), 'old file backed up');
  assert.ok(r.changes.includes(`updated ${oldHooks}`), r.changes.join('\n'));
  const newHooks = installPaths(envB).codexHooks;
  assert.deepEqual(JSON.parse(readFileSync(newHooks, 'utf8')), { hooks: codexHookGroups(join(paths.data, '0.23.1')) });
  assert.equal(JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8')).hosts.codex.hooksFile, newHooks);

  await uninstall({ host: 'codex', env: envB });
  assert.deepEqual(JSON.parse(readFileSync(newHooks, 'utf8')), { hooks: {} });
  assert.deepEqual(JSON.parse(readFileSync(oldHooks, 'utf8')), { hooks: { Stop: [userStop] } });
});

test('a vanished or unreadable old hooks.json does not block a CODEX_HOME change', async () => {
  const { base, env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  put(paths.codexHooks, '{ broken');
  const envB = { ...env, CODEX_HOME: join(base, 'codex-home-b') };
  const r = await install({ host: 'codex', sourceRoot: src('0.23.0'), env: envB, now: NOW });
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), '{ broken', 'never rewrite a file that does not parse');
  assert.ok(r.notices.some((n) => n.includes(paths.codexHooks)), r.notices.join('\n'));
});

test('upgrade aborts before any write when an installed file was edited', async () => {
  const { env, paths, readHooks, snapshot, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  // 0.23.0 becomes the previous version: the next upgrade (to 0.23.2) deletes it.
  await install({ host: 'codex', sourceRoot: src('0.23.1'), env, now: NOW });
  const edited = join(paths.data, '0.23.0', 'skills', 'qf-run', 'SKILL.md');
  writeFileSync(edited, 'my local tweak\n');
  // Deleting an installed file is fine: it is not user content.
  const { rmSync } = await import('node:fs');
  rmSync(join(paths.data, '0.23.0', 'LICENSE'));
  const hooks = readHooks();
  const record = readFileSync(join(paths.data, 'install.json'), 'utf8');
  const before = { home: snapshot(env.HOME), data: snapshot(paths.data) };

  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.2'), env, now: NOW }), (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.deepEqual(err.paths, [edited]);
    assert.match(err.message, /Nothing was changed/);
    assert.match(err.message, /edited after install/);
    assert.match(err.message, /restore|remove/);
    return true;
  });
  assert.deepEqual(readHooks(), hooks);
  assert.equal(readFileSync(join(paths.data, 'install.json'), 'utf8'), record);
  assert.deepEqual({ home: snapshot(env.HOME), data: snapshot(paths.data) }, before);
  assert.equal(readFileSync(edited, 'utf8'), 'my local tweak\n');

  // Same for uninstall, which would delete the version directory.
  await assert.rejects(uninstall({ host: 'codex', env }), (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.deepEqual(err.paths, [edited]);
    return true;
  });
  assert.deepEqual(readHooks(), hooks);
  assert.equal(readFileSync(edited, 'utf8'), 'my local tweak\n');

  // Removing the edited file resolves it.
  rmSync(edited);
  const r = await install({ host: 'codex', sourceRoot: src('0.23.2'), env, now: NOW });
  assert.equal(r.version, '0.23.2');
  assert.ok(!existsSync(join(paths.data, '0.23.0')));
});

test('install.json records a sha256 for every installed file', async () => {
  const { createHash } = await import('node:crypto');
  const { env, paths, src } = setup();
  await install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW });
  const root = join(paths.data, '0.23.0');
  const files = readdirSync(root, { recursive: true }).filter((f) => lstatSync(join(root, f)).isFile()).sort();
  const record = JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8'));
  assert.deepEqual(Object.keys(record.packages['0.23.0']).sort(), files);
  for (const f of files) {
    assert.equal(record.packages['0.23.0'][f], createHash('sha256').update(readFileSync(join(root, f))).digest('hex'), f);
  }
});

test('reinstalling the same version refuses edited files and restores deleted ones', async () => {
  const { env, paths, src } = setup();
  const source = src('0.23.0');
  await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  const root = join(paths.data, '0.23.0');
  const skill = join(root, 'skills', 'qf-cover', 'SKILL.md');
  const original = readFileSync(skill, 'utf8');
  writeFileSync(skill, 'edited\n');
  await assert.rejects(install({ host: 'opencode', sourceRoot: source, env, now: NOW }), (err) => {
    assert.deepEqual(err.paths, [skill]);
    return true;
  });
  assert.ok(!existsSync(paths.opencodePlugin));
  const { rmSync } = await import('node:fs');
  rmSync(skill);
  const r = await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  assert.equal(readFileSync(skill, 'utf8'), original);
  assert.ok(r.changes.includes(`restored ${skill}`), r.changes.join('\n'));
});

test('a modified file in a version another host still uses does not block uninstall', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW });
  writeFileSync(join(paths.data, '0.23.0', 'skills', 'qf-run', 'SKILL.md'), 'edited\n');
  await uninstall({ host: 'codex', env });
  assert.ok(existsSync(join(paths.data, '0.23.0')));
});

/** A fake `opencode` executable printing `version`, alone on a fresh PATH dir. */
function fakeOpencode(base, version) {
  const bin = join(base, `bin-${version}`);
  put(join(bin, 'opencode'), `#!/bin/sh\necho "${version}"\n`);
  chmodSync(join(bin, 'opencode'), 0o755);
  return bin;
}

test('opencode install aborts on an OpenCode v1 binary on PATH', async () => {
  const { base, env, paths, src } = setup();
  const bin = fakeOpencode(base, '1.19.6');
  await assert.rejects(install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: bin }, now: NOW }), (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.deepEqual(err.paths, [join(bin, 'opencode')]);
    assert.match(err.message, /2\.4\.3/);
    assert.match(err.message, /1\.19\.6/);
    return true;
  });
  assert.ok(!existsSync(paths.data));
  assert.ok(!existsSync(paths.opencodePlugin));
});

test('opencode install accepts v2 on PATH and notes the v2 requirement when no binary is found', async () => {
  const { base, env, paths, src } = setup();
  const v2 = await install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: fakeOpencode(base, '2.4.3') }, now: NOW });
  assert.deepEqual(v2.notices, [OPENCODE_NOTICE]);
  await uninstall({ host: 'opencode', env });
  const none = await install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: join(base, 'empty') }, now: NOW });
  assert.deepEqual(none.notices, [OPENCODE_NOTICE, OPENCODE_V2_NOTICE]);
  assert.ok(lstatSync(paths.opencodePlugin).isSymbolicLink());
});

test('uninstall warns about re-review when user hook groups follow Qualflare groups', async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const plain = await uninstall({ host: 'codex', env });
  assert.deepEqual(plain.notices, []);

  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const doc = readHooks();
  doc.hooks.Stop.push({ hooks: [{ type: 'command', command: 'echo later' }] });
  put(paths.codexHooks, JSON.stringify(doc));
  const r = await uninstall({ host: 'codex', env });
  assert.deepEqual(r.notices, [CODEX_UNINSTALL_NOTICE]);
  assert.match(CODEX_UNINSTALL_NOTICE, /\/hooks/);
});

test('hooks.json rewrites keep the file indentation and trailing newline', async () => {
  const { env, paths, readHooks, src } = setup();
  const userStop = { hooks: [{ type: 'command', command: 'say done' }] };
  for (const [text, indent, newline] of [
    [`${JSON.stringify({ hooks: { Stop: [userStop] } }, null, 4)}\n`, '    ', true],
    [JSON.stringify({ hooks: { Stop: [userStop] } }, null, '\t'), '\t', false],
    [JSON.stringify({ hooks: { Stop: [userStop] } }), '', false],
  ]) {
    put(paths.codexHooks, text);
    await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
    const written = readFileSync(paths.codexHooks, 'utf8');
    assert.equal(written, JSON.stringify(readHooks(), null, indent) + (newline ? '\n' : ''), JSON.stringify(text.slice(0, 20)));
    await uninstall({ host: 'codex', env });
    assert.equal(readFileSync(paths.codexHooks, 'utf8'), text);
  }
  // A new file is 2-space JSON with a trailing newline.
  const { rmSync } = await import('node:fs');
  rmSync(paths.codexHooks);
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), `${JSON.stringify(readHooks(), null, 2)}\n`);
});

test('CLI uninstall prints notices', async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const doc = readHooks();
  doc.hooks.Stop.push({ hooks: [{ type: 'command', command: 'echo later' }] });
  put(paths.codexHooks, JSON.stringify(doc));
  const out = [];
  assert.equal(await main(['uninstall', '--host', 'codex'], { env, platform: 'darwin', now: NOW, stdout: { write: (s) => out.push(s) }, stderr: { write: () => {} } }), 0);
  assert.ok(out.join('').includes(`${CODEX_UNINSTALL_NOTICE}\n`));
});

test('a new CODEX_HOME that is a symlink to the old one keeps the Qualflare groups', async () => {
  const { symlinkSync } = await import('node:fs');
  const { base, env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  symlinkSync(env.CODEX_HOME, join(base, 'codex-link'));
  await install({ host: 'codex', sourceRoot: src('0.23.1'), env: { ...env, CODEX_HOME: join(base, 'codex-link') }, now: NOW });
  assert.deepEqual(readHooks(), { hooks: codexHookGroups(join(paths.data, '0.23.1')) });
});

test('parseOpencodeVersion reads versions with or without a v prefix', () => {
  assert.equal(parseOpencodeVersion('opencode v2.4.3'), '2.4.3');
  assert.equal(parseOpencodeVersion('v1.19.6'), '1.19.6');
  assert.equal(parseOpencodeVersion('1.19.6'), '1.19.6');
  assert.equal(parseOpencodeVersion('opencode 2.4.3\n'), '2.4.3');
  assert.equal(parseOpencodeVersion('nothing here'), null);
  assert.equal(parseOpencodeVersion('x1.2.3.4'), null);
});

test('opencode install aborts on a v-prefixed OpenCode v1 binary on PATH', async () => {
  const { base, env, paths, src } = setup();
  const bin = fakeOpencode(base, 'opencode v1.19.6');
  await assert.rejects(install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: bin }, now: NOW }), (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.match(err.message, /2\.4\.3/);
    return true;
  });
  assert.ok(!existsSync(paths.opencodePlugin));
});

test('installPaths rejects a relative HOME', () => {
  assert.throws(() => installPaths({ HOME: 'rel/home' }), /must be an absolute path/);
  assert.throws(() => installPaths({ HOME: 'rel/home', CODEX_HOME: '/c' }), { message: 'HOME must be an absolute path (got "rel/home")' });
});

test('installPaths rejects a relative CODEX_HOME', () => {
  assert.throws(() => installPaths({ HOME: '/h', CODEX_HOME: '.codex' }), /must be an absolute path/);
  assert.throws(() => installPaths({ HOME: '/h', CODEX_HOME: '.codex' }), { message: 'CODEX_HOME must be an absolute path (got ".codex")' });
});

test('installPaths still ignores a relative XDG_DATA_HOME', () => {
  assert.equal(installPaths({ HOME: '/h', XDG_DATA_HOME: 'rel/data' }).data, '/h/.local/share/qualflare-ai');
  assert.equal(installPaths({ HOME: '/h', XDG_CONFIG_HOME: 'rel/config' }).opencodePlugin, '/h/.config/opencode/plugins/qualflare-ai');
});

test('atLeast compares numerically', () => {
  assert.equal(MIN_OPENCODE, '2.4.3');
  assert.equal(atLeast('2.10.0', '2.4.3'), true);
  assert.equal(atLeast('2.4.2', '2.4.3'), false);
  assert.equal(atLeast('2.4.3', '2.4.3'), true);
  assert.equal(atLeast('10.0.0', '9.9.9'), true);
  assert.equal(atLeast('1.19.6', '2.4.3'), false);
});

test('opencode install aborts on OpenCode 2.0.0 and 2.4.2', async () => {
  for (const version of ['2.0.0', '2.4.2']) {
    const { base, env, paths, src } = setup();
    const bin = fakeOpencode(base, version);
    await assert.rejects(install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: bin }, now: NOW }), (err) => {
      assert.ok(err instanceof InstallConflict, version);
      assert.deepEqual(err.paths, [join(bin, 'opencode')]);
      assert.match(err.message, /2\.4\.3/);
      assert.ok(err.message.includes(`is OpenCode ${version};`), err.message);
      return true;
    });
    assert.ok(!existsSync(paths.data));
    assert.ok(!existsSync(paths.opencodePlugin));
  }
});

test('opencode install accepts 2.4.3 and 2.10.0', async () => {
  for (const version of ['2.4.3', '2.10.0']) {
    const { base, env, paths, src } = setup();
    const result = await install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: fakeOpencode(base, version) }, now: NOW });
    assert.deepEqual(result.notices, [OPENCODE_NOTICE], version);
    assert.ok(lstatSync(paths.opencodePlugin).isSymbolicLink(), version);
  }
});

test('opencode install aborts before copying when ~/.config/opencode is a file', async () => {
  const { env, paths, src } = setup();
  const file = join(env.XDG_CONFIG_HOME, 'opencode');
  put(file, 'not a directory\n');
  await assert.rejects(install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW }), (err) => {
    assert.ok(err instanceof InstallConflict, String(err));
    assert.deepEqual(err.paths, [file]);
    return true;
  });
  assert.ok(!existsSync(join(paths.data, '0.23.0')));
  assert.equal(readFileSync(file, 'utf8'), 'not a directory\n');
});

test('install.json with malformed fields is a conflict', async () => {
  const cases = [
    ['codex', { skills: 5 }],
    ['codex', { skills: ['rel/x'] }],
    ['codex', { hooksFile: {} }],
    ['codex', { hooksFile: 'rel.json' }],
    ['opencode', { link: 'rel' }],
  ];
  for (const [host, fields] of cases) {
    const label = `${host} ${JSON.stringify(fields)}`;
    const { env, paths, src } = setup();
    const file = join(paths.data, 'install.json');
    const text = `${JSON.stringify({ version: 1, hosts: { [host]: { version: '0.23.0', ...fields } } })}\n`;
    put(file, text);
    const conflict = (err) => {
      assert.ok(err instanceof InstallConflict, `${label}: ${err}`);
      assert.deepEqual(err.paths, [file], label);
      return true;
    };
    await assert.rejects(install({ host, sourceRoot: src('0.23.0'), env, now: NOW }), conflict);
    await assert.rejects(uninstall({ host, env, now: NOW }), conflict);
    assert.equal(readFileSync(file, 'utf8'), text, label);
    assert.deepEqual(readdirSync(paths.data), ['install.json'], label);
  }
});

test('a well-formed record is still accepted', async () => {
  const { base, env, paths, src } = setup();
  const source = src('0.23.0');
  await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  await install({ host: 'opencode', sourceRoot: source, env, now: NOW });
  const file = join(paths.data, 'install.json');
  const record = JSON.parse(readFileSync(file, 'utf8'));
  // Absolute paths that differ from installPaths() are valid (a changed CODEX_HOME, R7).
  record.hosts.codex.hooksFile = join(base, 'old-codex-home', 'hooks.json');
  writeFileSync(file, JSON.stringify(record));
  const s = await status({ env });
  assert.equal(s.errors, undefined);
  assert.deepEqual(Object.keys(s.hosts).sort(), ['codex', 'opencode']);
  await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).hosts.codex.hooksFile, paths.codexHooks);
  await uninstall({ host: 'codex', env, now: NOW });
  await uninstall({ host: 'opencode', env, now: NOW });
  assert.ok(!existsSync(paths.opencodePlugin));
  assert.ok(!existsSync(paths.data));
});

test('isQualflareHandler matches only the exact command under the data dir', () => {
  const data = '/d/qualflare-ai';
  const ours = { type: 'command', command: 'node "/d/qualflare-ai/0.23.0/codex/hooks.mjs"' };
  assert.equal(isQualflareHandler(ours, data), true);
  assert.equal(isQualflareHandler({ ...ours, timeout: 10 }, data), true);
  assert.equal(isQualflareHandler({ type: 'command', command: 'node "/d/qualflare-ai/0.24.0-rc.1/codex/hooks.mjs"' }, data), true);
  assert.equal(isQualflareHandler({ type: 'command', command: 'node "/home/me/src/qualflare-ai/codex/hooks.mjs"' }, data), false);
  assert.equal(isQualflareHandler({ type: 'command', command: 'node "/home/me/src/qualflare-ai/codex/hooks.mjs" --x' }, data), false);
  assert.equal(isQualflareHandler({ type: 'command', command: 'node "/d/qualflare-ai/0.23.0/codex/hooks.mjs" --x' }, data), false);
  assert.equal(isQualflareHandler(ours, '/e/qualflare-ai'), false);
  assert.equal(isQualflareHandler({ type: 'command', command: 'node "/d/qualflare-ai/latest/codex/hooks.mjs"' }, data), false);
  assert.equal(isQualflareHandler({ type: 'command', command: 'node "/d/qualflare-ai/x/0.23.0/codex/hooks.mjs"' }, data), false);
  assert.equal(isQualflareHandler({ type: 'prompt', command: ours.command }, data), false);
  assert.equal(isQualflareHandler(undefined, data), false);
});

test('upgrade keeps a user handler added to a Qualflare group', async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const doc = readHooks();
  doc.hooks.Stop[0].hooks.push({ type: 'command', command: 'echo mine' });
  put(paths.codexHooks, JSON.stringify(doc));

  const r = await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: () => NOW() + 1000 });
  const text = readFileSync(paths.codexHooks, 'utf8');
  assert.equal(text.split('echo mine').length - 1, 1);
  assert.ok(!text.includes('0.23.0'), text);
  const newRoot = join(paths.data, '0.24.0');
  const after = readHooks();
  const ours = after.hooks.Stop.filter((g) => g.hooks.some((h) => isQualflareHandler(h, paths.data)));
  assert.deepEqual(ours, codexHookGroups(newRoot).Stop);
  assert.deepEqual(after.hooks.Stop, [{ hooks: [{ type: 'command', command: 'echo mine' }] }, codexHookGroups(newRoot).Stop[0]]);
  assert.ok(r.notices.includes(CODEX_MIXED_NOTICE), r.notices.join('\n'));
});

test('uninstall strips only Qualflare handlers from a mixed group', async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const doc = readHooks();
  doc.hooks.Stop[0].hooks.unshift({ type: 'command', command: 'echo mine' });
  put(paths.codexHooks, JSON.stringify(doc));

  const r = await uninstall({ host: 'codex', env, now: NOW });
  const text = readFileSync(paths.codexHooks, 'utf8');
  assert.ok(!text.includes('codex/hooks.mjs'), text);
  assert.deepEqual(readHooks(), { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }] }] } });
  assert.ok(r.notices.includes(CODEX_MIXED_NOTICE), r.notices.join('\n'));
  assert.ok(CODEX_MIXED_NOTICE.includes('/hooks'), CODEX_MIXED_NOTICE);
});

test('a lookalike user hook in a checkout path survives install and uninstall', async () => {
  const { env, paths, readHooks, src } = setup();
  const mine = { hooks: [{ type: 'command', command: 'node "/home/me/src/qualflare-ai/codex/hooks.mjs"' }] };
  const original = { hooks: { Stop: [mine] } };
  put(paths.codexHooks, JSON.stringify(original));

  const first = await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.deepEqual(readHooks().hooks.Stop, [mine, codexHookGroups(join(paths.data, '0.23.0')).Stop[0]]);
  const second = await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: () => NOW() + 1000 });
  assert.deepEqual(readHooks().hooks.Stop, [mine, codexHookGroups(join(paths.data, '0.24.0')).Stop[0]]);
  const removed = await uninstall({ host: 'codex', env, now: NOW });
  assert.deepEqual(readHooks(), original);
  for (const r of [first, second, removed]) {
    assert.ok(!r.notices.some((n) => n.startsWith('Could not remove these Qualflare hook commands')), r.notices.join('\n'));
  }
});

test('a Qualflare command from another data dir is named in a notice and left in place', async () => {
  const { env, paths, readHooks, src } = setup();
  const other = 'node "/elsewhere/qualflare-ai/0.22.0/codex/hooks.mjs"';
  const stale = { hooks: [{ type: 'command', command: other, timeout: 10 }] };
  put(paths.codexHooks, JSON.stringify({ hooks: { Stop: [stale] } }));

  const r = await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.deepEqual(readHooks().hooks.Stop, [stale, codexHookGroups(join(paths.data, '0.23.0')).Stop[0]]);
  assert.ok(r.notices.includes(codexLeftoverNotice([other])), r.notices.join('\n'));
  assert.equal(codexLeftoverNotice([other]), `Could not remove these Qualflare hook commands (they point at a different install location); delete them by hand:\n  ${other}`);

  const u = await uninstall({ host: 'codex', env, now: NOW });
  assert.deepEqual(readHooks(), { hooks: { Stop: [stale] } });
  assert.ok(u.notices.includes(codexLeftoverNotice([other])), u.notices.join('\n'));
});

test('mixed and pure groups on one event keep user group order', async () => {
  const { env, paths, readHooks, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const doc = readHooks();
  const oldCommand = commandFor(join(paths.data, '0.23.0'));
  const userA = { hooks: [{ type: 'command', command: 'echo a' }] };
  const userB = { hooks: [{ type: 'command', command: 'echo b' }] };
  const mixed = { matcher: 'x', hooks: [{ type: 'command', command: oldCommand }, { type: 'command', command: 'echo mixed' }] };
  doc.hooks.Stop = [userA, mixed, userB, doc.hooks.Stop[0]];
  put(paths.codexHooks, JSON.stringify(doc));

  const r = await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: () => NOW() + 1000 });
  const newStop = codexHookGroups(join(paths.data, '0.24.0')).Stop[0];
  const stripped = { matcher: 'x', hooks: [{ type: 'command', command: 'echo mixed' }] };
  assert.deepEqual(readHooks().hooks.Stop, [userA, stripped, userB, newStop]);
  assert.ok(r.notices.includes(CODEX_MIXED_NOTICE), r.notices.join('\n'));

  await uninstall({ host: 'codex', env, now: NOW });
  assert.deepEqual(readHooks().hooks.Stop, [userA, stripped, userB]);
});

/** A `step` seam that throws when the installer reaches stage `at`. */
const failAt = (at) => (name) => {
  if (name === at) throw new Error(`injected failure at ${name}`);
};

test('a failure while writing hooks.json leaves a record that uninstall can use', async () => {
  const { env, paths, src } = setup();
  const userHooks = '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo mine"}]}]}}\n';
  put(paths.codexHooks, userHooks);
  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW, step: failAt('hooks') }), /injected failure at hooks/);
  const record = JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8'));
  assert.equal(record.hosts.codex.version, '0.23.0');
  for (const s of SKILLS) assert.ok(lstatSync(join(paths.codexSkills, s)).isSymbolicLink(), s);
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), userHooks);

  await uninstall({ host: 'codex', env, now: NOW });
  assert.deepEqual(readdirSync(paths.codexSkills), []);
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), userHooks);
  assert.ok(!existsSync(paths.data));
});

test('re-running install after a failure at links completes the install', async () => {
  const { env, paths, src } = setup();
  const source = src('0.23.0');
  await assert.rejects(install({ host: 'codex', sourceRoot: source, env, now: NOW, step: failAt('links') }), /injected failure at links/);
  assert.equal(JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8')).hosts.codex.version, '0.23.0');
  assert.equal((await status({ env })).hosts.codex.ok, false);

  await install({ host: 'codex', sourceRoot: source, env, now: NOW });
  assert.equal((await status({ env })).hosts.codex.ok, true);
});

test('a failure while writing the record changes nothing', async () => {
  const { env, paths, src } = setup();
  const userHooks = '{"hooks":{}}';
  put(paths.codexHooks, userHooks);
  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW, step: failAt('record') }), /injected failure at record/);
  assert.ok(!existsSync(paths.codexSkills));
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), userHooks);
  assert.deepEqual(readdirSync(env.CODEX_HOME), ['hooks.json']);
  assert.ok(!existsSync(join(paths.data, 'install.json')));
  assert.ok(!existsSync(join(paths.data, '.install.lock')));
});

test('two installers for different hosts keep both records', async () => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { fileURLToPath } = await import('node:url');
  const { env, paths } = setup();
  const bin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'qualflare-ai.mjs');
  // PATH is empty so the OpenCode installer never finds (or runs) a real `opencode`.
  const childEnv = { ...env, PATH: '' };
  const run = async (host) => {
    const child = spawn(process.execPath, [bin, 'install', '--host', host], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.stdout.resume();
    const [code] = await once(child, 'exit');
    return { host, code, err };
  };
  const results = await Promise.all([run('codex'), run('opencode')]);
  for (const r of results) assert.equal(r.code, 0, `${r.host}: ${r.err}`);
  const record = JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8'));
  assert.deepEqual(Object.keys(record.hosts).sort(), ['codex', 'opencode']);
  const st = await status({ env });
  assert.equal(st.hosts.codex.ok, true);
  assert.equal(st.hosts.opencode.ok, true);
  assert.ok(!existsSync(join(paths.data, '.install.lock')));
});

test('the hooks.json backup has the original file mode', { skip: process.getuid?.() === 0 }, async () => {
  const { statSync } = await import('node:fs');
  const { env, paths, src } = setup();
  put(paths.codexHooks, '{"hooks":{}}');
  chmodSync(paths.codexHooks, 0o600);
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const backups = readdirSync(env.CODEX_HOME).filter((n) => n.includes('qualflare-backup'));
  assert.equal(backups.length, 1, backups.join(','));
  assert.equal(statSync(join(env.CODEX_HOME, backups[0])).mode & 0o777, 0o600);
  assert.equal(statSync(paths.codexHooks).mode & 0o777, 0o600);
});

test('a hooks.json edited between plan and write aborts', async () => {
  const { env, paths, src } = setup();
  put(paths.codexHooks, '{"hooks":{}}\n');
  const edited = '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo edited"}]}]}}\n';
  const step = (name) => { if (name === 'hooks') writeFileSync(paths.codexHooks, edited); };
  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW, step }), (err) => {
    assert.match(err.message, /changed while/);
    assert.ok(err.message.includes(paths.codexHooks), err.message);
    return true;
  });
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), edited);
  assert.deepEqual(readdirSync(env.CODEX_HOME).filter((n) => n.includes('qualflare-tmp')), []);

  // A file created after planning (none existed then) is a change too.
  const { rmSync } = await import('node:fs');
  rmSync(paths.codexHooks);
  await uninstall({ host: 'codex', env, now: NOW });
  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW, step }), /changed while/);
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), edited);
});

const readRecord = (paths) => JSON.parse(readFileSync(join(paths.data, 'install.json'), 'utf8'));
const at = (s) => () => NOW() + s * 1000;

test('upgrade keeps the previous version directory until the next install', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.equal(readRecord(paths).previous, undefined);
  await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  assert.ok(existsSync(join(paths.data, '0.23.0')), 'previous version kept');
  assert.ok(existsSync(join(paths.data, '0.24.0')));
  assert.deepEqual(readRecord(paths).previous, ['0.23.0']);
  assert.deepEqual(Object.keys(readRecord(paths).packages).sort(), ['0.23.0', '0.24.0']);

  const r = await install({ host: 'codex', sourceRoot: src('0.25.0'), env, now: at(2) });
  assert.ok(!existsSync(join(paths.data, '0.23.0')));
  assert.ok(existsSync(join(paths.data, '0.24.0')));
  assert.ok(r.changes.includes(`removed ${join(paths.data, '0.23.0')}`), r.changes.join('\n'));
  assert.deepEqual(readRecord(paths).previous, ['0.24.0']);
  assert.deepEqual(Object.keys(readRecord(paths).packages).sort(), ['0.24.0', '0.25.0']);
});

test('uninstalling the last host removes previous versions too', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  assert.ok(existsSync(join(paths.data, '0.23.0')), 'previous version kept');
  const r = await uninstall({ host: 'codex', env, now: at(2) });
  assert.ok(r.changes.includes(`removed ${join(paths.data, '0.23.0')}`), r.changes.join('\n'));
  assert.ok(r.changes.includes(`removed ${join(paths.data, '0.24.0')}`), r.changes.join('\n'));
  assert.ok(!existsSync(paths.data));
});

test('reinstalling the same version keeps previous unchanged', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  const record = readRecord(paths);
  assert.deepEqual(record.previous, ['0.23.0']);
  const again = await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(2) });
  assert.deepEqual(again, { version: '0.24.0', changes: [], notices: [] });
  assert.deepEqual(readRecord(paths), record);
  assert.ok(existsSync(join(paths.data, '0.23.0')));
});

test('an edited file in a previous version blocks its deletion', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  const edited = join(paths.data, '0.23.0', 'skills', 'qf-run', 'SKILL.md');
  writeFileSync(edited, 'my local tweak\n');
  const record = readFileSync(join(paths.data, 'install.json'), 'utf8');
  const conflict = (err) => {
    assert.ok(err instanceof InstallConflict);
    assert.deepEqual(err.paths, [edited]);
    assert.ok(err.message.includes(edited), err.message);
    assert.match(err.message, /edited after install/);
    return true;
  };
  await assert.rejects(install({ host: 'codex', sourceRoot: src('0.25.0'), env, now: at(2) }), conflict);
  await assert.rejects(uninstall({ host: 'codex', env, now: at(2) }), conflict);
  assert.equal(readFileSync(join(paths.data, 'install.json'), 'utf8'), record);
  assert.equal(readFileSync(edited, 'utf8'), 'my local tweak\n');
  assert.ok(!existsSync(join(paths.data, '0.25.0')));
});

test('a Codex upgrade prints the restart notice and a first install does not', async () => {
  const { env, src } = setup();
  assert.equal(CODEX_RESTART_NOTICE, 'Restart any open Codex session: it keeps running the previous hook command until you do. The previous version stays installed until your next install.');
  const first = await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.ok(!first.notices.includes(CODEX_RESTART_NOTICE), first.notices.join('\n'));
  const upgrade = await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  assert.ok(upgrade.notices.includes(CODEX_RESTART_NOTICE), upgrade.notices.join('\n'));
  const opencode = await install({ host: 'opencode', sourceRoot: src('0.25.0'), env: { ...env, PATH: '' }, now: at(2) });
  assert.ok(!opencode.notices.includes(CODEX_RESTART_NOTICE), opencode.notices.join('\n'));
});

test('only the newest two hooks.json backups are kept', async () => {
  const { env, paths, src } = setup();
  const backups = () => readdirSync(env.CODEX_HOME).filter((n) => n.startsWith('hooks.json.qualflare-backup-')).sort();
  // Not a name the installer writes: never pruned.
  put(`${paths.codexHooks}.qualflare-backup-mine`, 'mine\n');
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const removed = [];
  for (const [i, v] of ['0.23.1', '0.23.2', '0.23.3', '0.23.4'].entries()) {
    const r = await install({ host: 'codex', sourceRoot: src(v), env, now: at(i + 1) });
    removed.push(...r.changes.filter((c) => c.startsWith('removed ') && c.includes('qualflare-backup')));
  }
  const stamp = (s) => `hooks.json.qualflare-backup-${new Date(at(s)()).toISOString()}`;
  assert.deepEqual(backups(), [stamp(3), stamp(4), 'hooks.json.qualflare-backup-mine']);
  assert.deepEqual(removed, [`removed ${join(env.CODEX_HOME, stamp(1))}`, `removed ${join(env.CODEX_HOME, stamp(2))}`]);
});

test('uninstall output names the backups it left', async () => {
  const { env, paths, src } = setup();
  put(paths.codexHooks, '{"hooks":{}}\n');
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  const r = await uninstall({ host: 'codex', env, now: at(1) });
  const left = readdirSync(env.CODEX_HOME).filter((n) => n.startsWith('hooks.json.qualflare-backup-')).sort();
  assert.equal(left.length, 2, left.join(','));
  assert.deepEqual(r.changes.filter((c) => c.startsWith('kept backup ')), left.map((n) => `kept backup ${join(env.CODEX_HOME, n)}`));
});

test('install sweeps leftover <version>.tmp-* directories under the data dir', async () => {
  const { rmSync } = await import('node:fs');
  const { env, paths, src } = setup();
  const leftover = join(paths.data, '0.23.0.tmp-4242-1764669600000');
  const other = join(paths.data, '0.22.0.tmp-7-1');
  const unrelated = join(paths.data, 'notes.tmp-x');
  put(join(leftover, 'package.json'), '{}');
  put(join(other, 'skills', 'qf-run', 'SKILL.md'), 'partial\n');
  put(join(unrelated, 'keep.txt'), 'mine\n');
  const r = await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.ok(!existsSync(leftover));
  assert.ok(!existsSync(other));
  assert.ok(existsSync(join(unrelated, 'keep.txt')), 'only <name>.tmp-<pid>-<ts> entries are swept');
  assert.ok(r.changes.includes(`removed ${leftover}`), r.changes.join('\n'));
  assert.ok(existsSync(join(paths.data, '0.23.0', 'package.json')));

  // Uninstall sweeps too, so the data dir can be removed.
  rmSync(unrelated, { recursive: true });
  put(join(paths.data, '0.24.0.tmp-9-2'), 'partial\n');
  await uninstall({ host: 'codex', env, now: at(1) });
  assert.ok(!existsSync(paths.data));
});

const isRoot = process.getuid?.() === 0;
const userStopGroup = { hooks: [{ type: 'command', command: 'say done' }] };

test('an empty hooks.json is treated as no hooks', async () => {
  for (const text of ['', '\n', ' \n\t\n']) {
    const { env, paths, readHooks, src } = setup();
    put(paths.codexHooks, text);
    await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
    assert.deepEqual(readHooks(), { hooks: codexHookGroups(join(paths.data, '0.23.0')) }, JSON.stringify(text));
    const backups = readdirSync(env.CODEX_HOME).filter((n) => n.startsWith('hooks.json.qualflare-backup-'));
    assert.equal(backups.length, 1, backups.join(','));
    assert.equal(readFileSync(join(env.CODEX_HOME, backups[0]), 'utf8'), text, 'the backup keeps the original bytes');

    await uninstall({ host: 'codex', env, now: at(1) });
    assert.deepEqual(readHooks(), { hooks: {} }, JSON.stringify(text));
  }
});

test('a hooks.json with a BOM is read and rewritten without losing user groups', async () => {
  const { env, paths, readHooks, src } = setup();
  const pre = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo pre' }] };
  const original = { hooks: { PreToolUse: [pre], Stop: [userStopGroup] } };
  const text = `\uFEFF${JSON.stringify(original, null, 2)}\n`;
  put(paths.codexHooks, text);

  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  // readHooks is a plain JSON.parse, which rejects a BOM: the rewrite has none.
  const after = readHooks();
  assert.deepEqual(after.hooks.PreToolUse, [pre]);
  assert.deepEqual(after.hooks.Stop, [userStopGroup, codexHookGroups(join(paths.data, '0.23.0')).Stop[0]]);
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), `${JSON.stringify(after, null, 2)}\n`, 'indentation and newline kept');
  const backups = readdirSync(env.CODEX_HOME).filter((n) => n.startsWith('hooks.json.qualflare-backup-'));
  assert.equal(readFileSync(join(env.CODEX_HOME, backups[0]), 'utf8'), text, 'the backup keeps the BOM');

  await uninstall({ host: 'codex', env, now: at(1) });
  assert.deepEqual(readHooks(), original);
});

test('a read-only CODEX_HOME directory aborts before any skill link is created', { skip: isRoot }, async () => {
  const { env, paths, src } = setup();
  put(paths.codexHooks, '{"hooks":{}}');
  chmodSync(env.CODEX_HOME, 0o500);
  try {
    await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW }), (err) => {
      assert.ok(err instanceof InstallConflict, String(err));
      assert.deepEqual(err.paths, [env.CODEX_HOME]);
      assert.match(err.message, /is not writable/);
      return true;
    });
  } finally {
    chmodSync(env.CODEX_HOME, 0o700);
  }
  assert.ok(!existsSync(paths.codexSkills), 'no skill links');
  assert.ok(!existsSync(paths.data));
  assert.deepEqual(readdirSync(env.CODEX_HOME), ['hooks.json']);
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), '{"hooks":{}}');
});

test('a symlinked hooks.json keeps the link and updates the target', async () => {
  const { base, env, paths, readHooks, src } = setup();
  const real = join(base, 'dotfiles', 'codex-hooks.json');
  const original = { hooks: { Stop: [userStopGroup] } };
  put(real, JSON.stringify(original));
  mkdirSync(env.CODEX_HOME, { recursive: true });
  symlinkSync(real, paths.codexHooks);

  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.ok(lstatSync(paths.codexHooks).isSymbolicLink(), 'the link survives install');
  assert.equal(readlinkSync(paths.codexHooks), real);
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')).hooks.Stop, [userStopGroup, codexHookGroups(join(paths.data, '0.23.0')).Stop[0]]);

  await uninstall({ host: 'codex', env, now: at(1) });
  assert.ok(lstatSync(paths.codexHooks).isSymbolicLink(), 'the link survives uninstall');
  assert.deepEqual(readHooks(), original);
  assert.deepEqual(readdirSync(dirname(real)), ['codex-hooks.json'], 'no temp file or backup next to the target');
});

test('a symlinked ~/.config/opencode is followed and uninstall removes the plugin link', async () => {
  const { base, env, paths, src } = setup();
  const real = join(base, 'dotfiles', 'opencode');
  mkdirSync(real, { recursive: true });
  mkdirSync(env.XDG_CONFIG_HOME, { recursive: true });
  const config = join(env.XDG_CONFIG_HOME, 'opencode');
  symlinkSync(real, config);

  await install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW });
  const linked = join(real, 'plugins', 'qualflare-ai');
  assert.ok(lstatSync(linked).isSymbolicLink(), 'the plugin link lives in the link target');
  assert.equal(readlinkSync(linked), join(paths.data, '0.23.0'));
  assert.ok(lstatSync(config).isSymbolicLink(), '~/.config/opencode is still a link');
  assert.equal((await status({ env })).hosts.opencode.ok, true);

  await uninstall({ host: 'opencode', env, now: at(1) });
  assert.ok(!lstatOrNull(linked), 'plugin link removed');
  assert.ok(lstatSync(config).isSymbolicLink(), '~/.config/opencode is still a link');
  assert.deepEqual(readdirSync(join(real, 'plugins')), []);
});

test('uninstall leaves a user-replaced link at prev.link', async () => {
  const { base, env, paths, src } = setup();
  await install({ host: 'opencode', sourceRoot: src('0.23.0'), env, now: NOW });
  const mine = join(base, 'my-plugin');
  put(join(mine, 'package.json'), '{}');
  rmSync(paths.opencodePlugin);
  symlinkSync(mine, paths.opencodePlugin);

  const r = await uninstall({ host: 'opencode', env, now: at(1) });
  assert.ok(!r.changes.includes(`removed ${paths.opencodePlugin}`), r.changes.join('\n'));
  assert.ok(lstatSync(paths.opencodePlugin).isSymbolicLink());
  assert.equal(readlinkSync(paths.opencodePlugin), mine);
});

test('findOpencode skips relative and non-executable PATH entries', () => {
  const { base } = setup();
  const make = (name, mode) => {
    const dir = join(base, name);
    put(join(dir, 'opencode'), '#!/bin/sh\necho 2.4.3\n');
    chmodSync(join(dir, 'opencode'), mode);
    return dir;
  };
  const rel = relative(process.cwd(), make('rel', 0o755));
  const noExec = make('no-exec', 0o644);
  const good = make('good', 0o755);
  assert.ok(existsSync(join(rel, 'opencode')), 'the relative entry resolves from the current directory');
  assert.equal(findOpencode({ PATH: [rel, noExec, good].join(':') }), join(good, 'opencode'));
  assert.equal(findOpencode({ PATH: [rel, noExec].join(':') }), null);
});

test('upgrade does not remove a stale prev.skills entry that is a regular file or a foreign link', async () => {
  const { base, env, paths, src } = setup();
  const old = src('0.23.0');
  for (const s of ['qf-old-file', 'qf-old-link']) put(join(old, 'skills', s, 'SKILL.md'), `---\nname: ${s}\n---\n`);
  await install({ host: 'codex', sourceRoot: old, env, now: NOW });
  const file = join(paths.codexSkills, 'qf-old-file');
  const link = join(paths.codexSkills, 'qf-old-link');
  const elsewhere = join(base, 'elsewhere');
  mkdirSync(elsewhere);
  rmSync(file);
  writeFileSync(file, 'mine\n');
  rmSync(link);
  symlinkSync(elsewhere, link);

  const r = await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  assert.equal(readFileSync(file, 'utf8'), 'mine\n');
  assert.equal(readlinkSync(link), elsewhere);
  assert.ok(!r.changes.some((c) => c === `removed ${file}` || c === `removed ${link}`), r.changes.join('\n'));
  assert.deepEqual(readdirSync(paths.codexSkills).sort(), [...SKILLS, 'qf-old-file', 'qf-old-link'].sort());
});

test('a root containing a quote or a dollar sign is a conflict', async () => {
  for (const name of ['da"ta', 'da$ta']) {
    const { base, env, paths, src } = setup();
    env.XDG_DATA_HOME = join(base, name);
    const root = join(installPaths(env).data, '0.23.0');
    await assert.rejects(install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW }), (err) => {
      assert.ok(err instanceof InstallConflict, String(err));
      assert.deepEqual(err.paths, [root]);
      assert.match(err.message, /cannot be quoted/);
      return true;
    });
    assert.ok(!existsSync(root), name);
    assert.ok(!existsSync(paths.codexHooks), name);
    assert.ok(!existsSync(paths.codexSkills), name);
  }
});

test('hooks.json mode 0600 is preserved', async () => {
  const { env, paths, src } = setup();
  put(paths.codexHooks, JSON.stringify({ hooks: { Stop: [userStopGroup] } }));
  chmodSync(paths.codexHooks, 0o600);
  const mode = () => statSync(paths.codexHooks).mode & 0o777;
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.equal(mode(), 0o600, 'install');
  await install({ host: 'codex', sourceRoot: src('0.24.0'), env, now: at(1) });
  assert.equal(mode(), 0o600, 'upgrade');
  await uninstall({ host: 'codex', env, now: at(2) });
  assert.equal(mode(), 0o600, 'uninstall');
});

test('an empty {} hooks.json is accepted', async () => {
  const { env, paths, readHooks, src } = setup();
  put(paths.codexHooks, '{}\n');
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  assert.deepEqual(readHooks(), { hooks: codexHookGroups(join(paths.data, '0.23.0')) });
  await uninstall({ host: 'codex', env, now: at(1) });
  assert.equal(readFileSync(paths.codexHooks, 'utf8'), '{"hooks":{}}\n');
});

test('the last uninstall removes the data directory', async () => {
  const { env, paths, src } = setup();
  await install({ host: 'codex', sourceRoot: src('0.23.0'), env, now: NOW });
  await install({ host: 'opencode', sourceRoot: src('0.23.0'), env: { ...env, PATH: '' }, now: NOW });
  await uninstall({ host: 'codex', env, now: at(1) });
  assert.ok(existsSync(join(paths.data, 'install.json')), 'opencode is still installed');
  await uninstall({ host: 'opencode', env, now: at(2) });
  assert.ok(!existsSync(paths.data));
});
