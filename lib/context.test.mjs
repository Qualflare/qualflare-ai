import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  CODEX_INVOKE, OPENCODE_INVOKE, OPENCODE_REMINDER_INVOKE, HOSTS, invocation,
  resolveProjectRoot, contextLine, sessionStartOutput, QUALFLARE_ROOT,
} from './context.mjs';

function tmp() {
  return realpathSync(mkdtempSync(join(tmpdir(), 'qf-context-')));
}
function markInitialized(dir) {
  mkdirSync(join(dir, '.qualflare'), { recursive: true });
  writeFileSync(join(dir, '.qualflare', 'test-state.md'), '# state\n');
}

test('nested package resolves to the initialized worktree root', () => {
  const base = tmp();
  try {
    const repo = join(base, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(join(repo, 'packages/web'), { recursive: true });
    markInitialized(repo);
    assert.deepEqual(resolveProjectRoot(join(repo, 'packages/web')), { projectRoot: repo, initialized: true });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('nearest initialized directory wins inside the worktree', () => {
  const base = tmp();
  try {
    const repo = join(base, 'repo');
    const pkg = join(repo, 'packages/web');
    mkdirSync(join(repo, '.git'), { recursive: true });
    mkdirSync(pkg, { recursive: true });
    markInitialized(repo);
    markInitialized(join(repo, 'packages'));
    assert.deepEqual(resolveProjectRoot(pkg), { projectRoot: join(repo, 'packages'), initialized: true });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a parent outside the worktree is never selected', () => {
  const base = tmp();
  try {
    const repo = join(base, 'repo');
    mkdirSync(join(repo, '.git'), { recursive: true });
    markInitialized(base);
    assert.deepEqual(resolveProjectRoot(repo), { projectRoot: repo, initialized: false });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('outside Git only cwd is considered', () => {
  const base = tmp();
  try {
    const plain = join(base, 'plain');
    mkdirSync(plain, { recursive: true });
    markInitialized(base);
    assert.deepEqual(resolveProjectRoot(plain), { projectRoot: plain, initialized: false });
    markInitialized(plain);
    assert.deepEqual(resolveProjectRoot(plain), { projectRoot: plain, initialized: true });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a .git file (linked worktree) bounds the walk', () => {
  const base = tmp();
  try {
    const repo = join(base, 'repo');
    mkdirSync(join(repo, 'src'), { recursive: true });
    writeFileSync(join(repo, '.git'), 'gitdir: /elsewhere\n');
    markInitialized(base);
    assert.deepEqual(resolveProjectRoot(join(repo, 'src')), { projectRoot: join(repo, 'src'), initialized: false });
    markInitialized(repo);
    assert.deepEqual(resolveProjectRoot(join(repo, 'src')), { projectRoot: repo, initialized: true });
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('context line is valid JSON for paths with spaces and semicolons', () => {
  const line = contextLine({ host: 'codex', cwd: '/tmp/a b;c', qualflareRoot: '/q' });
  assert.ok(line.startsWith('Qualflare context: '));
  const ctx = JSON.parse(line.slice('Qualflare context: '.length));
  assert.equal(ctx.project_root, '/tmp/a b;c');
  assert.equal(ctx.qualflare_root, '/q');
  assert.equal(ctx.instructions_file, 'AGENTS.md');
  assert.equal(ctx.invoke, CODEX_INVOKE);
  assert.equal(ctx.initialized, false);
});

test('every host pattern uses <name> for the full skill name', () => {
  assert.deepEqual(Object.fromEntries(Object.entries(HOSTS).map(([h, v]) => [h, v.invoke])),
    { claude: '/<name>', omp: '/skill:<name>', codex: '$qualflare:<name>', opencode: '@<name>' });
  assert.deepEqual(Object.fromEntries(Object.entries(HOSTS).map(([h, v]) => [h, v.instructions])),
    { claude: 'CLAUDE.md', omp: 'CLAUDE.md', codex: 'AGENTS.md', opencode: 'AGENTS.md' });
  assert.equal(OPENCODE_INVOKE, '@<name>');
  assert.equal(OPENCODE_REMINDER_INVOKE, '@qf-cover (pick it from the @ list)');
});

test('invocation fills the host pattern', () => {
  assert.equal(invocation('claude', 'qf-cover'), '/qf-cover');
  assert.equal(invocation('omp', 'qf-cover'), '/skill:qf-cover');
  assert.equal(invocation('codex', 'qf-cover'), '$qualflare:qf-cover');
  assert.equal(invocation('opencode', 'qf-cover'), '@qf-cover');
});

test('QUALFLARE_ROOT is the package root and the default qualflare_root', () => {
  assert.equal(QUALFLARE_ROOT, realpathSync(join(import.meta.dirname, '..')));
  const ctx = JSON.parse(contextLine({ host: 'claude', cwd: '/nonexistent-qf' }).slice('Qualflare context: '.length));
  assert.equal(ctx.qualflare_root, QUALFLARE_ROOT);
});

test('sessionStartOutput wraps the context line', () => {
  assert.deepEqual(sessionStartOutput('claude', '/nonexistent-qf'), {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: contextLine({ host: 'claude', cwd: '/nonexistent-qf' }),
    },
  });
});
