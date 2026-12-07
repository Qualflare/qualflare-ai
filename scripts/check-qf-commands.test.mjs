// Tests for scripts/check-qf-commands.mjs. Run: node --test scripts/check-qf-commands.test.mjs
// No test needs a qualflare-cli checkout or a real qf binary: Go sources are
// temp fixtures and CLI mode runs against a fake qf script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareReservedNames, extractQfInvocations, markersMissing, reservedNames } from './check-qf-commands.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-qf-commands.mjs');

/** A temp directory holding { 'rel/path': 'text' }; removed by the caller. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'qf-check-commands-'));
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}

const RESERVED_GO = `package auth

var reservedNames = map[string]struct{}{
	"login":    {},
	"validate": {},
	"help":     {},
}
`;

test('extractQfInvocations finds the subcommand and flags in fenced and inline code', () => {
  const text = [
    'Run `qf version --short` first.', // line 1
    '',
    '```bash',
    'qf <identifier> collect "<R>/junit/*.xml" \\', // line 4
    '  --format <slug> \\',
    '  --branch "<branch>"',
    '```',
    '> ```',
    '> qf login <identifier> --no-browser', // line 9
    '> ```',
  ].join('\n');
  assert.deepEqual(extractQfInvocations(text), [
    { args: ['version'], flags: ['--short'], line: 1 },
    { args: ['<identifier>', 'collect', '<R>/junit/*.xml', '<slug>', '<branch>'], flags: ['--format', '--branch'], line: 4 },
    { args: ['login', '<identifier>'], flags: ['--no-browser'], line: 9 },
  ]);
});

test('placeholders and identifiers are not flags', () => {
  const [inv] = extractQfInvocations('`qf ${identifier} overview --days=7 <id> acme-api -e`');
  assert.deepEqual(inv.args, ['${identifier}', 'overview', '<id>', 'acme-api']);
  assert.deepEqual(inv.flags, ['--days', '-e']);
  // qf-run, /qf-run and a bare `qf ` prefix are not invocations with a command.
  assert.deepEqual(extractQfInvocations('Run `/qf-run` or `qf-doctor`.'), []);
  assert.deepEqual(extractQfInvocations('Strip the leading `qf ` prefix.').flatMap((i) => i.args), []);
});

test('flags inside quoted strings are ignored', () => {
  const [inv] = extractQfInvocations("```\nqf x collect r.json --commit \"fix --force\" -m '--dry-run' # --debug\n```");
  assert.deepEqual(inv.flags, ['--commit', '-m']);
  // A command after a pipe or && is found; the one before it is not qf.
  const [piped] = extractQfInvocations('`git rev-parse HEAD && qf projects --verbose | head -1`');
  assert.deepEqual(piped, { args: ['projects'], flags: ['--verbose'], line: 1 });
});

test('markersMissing reports a marker the CLI source lacks', () => {
  const dir = tree({
    'internal/cli/command.go': 'package cli\n\nfunc f() { c.printError("%s: invalid - %s", a, b) }\n',
    'internal/cli/projects.go': 'package cli\n\nconst hint = "No projects configured. Run it."\n',
    // A marker only a test file holds does not count.
    'cmd/main_test.go': 'package main\n\nconst x = "no identifier"\n',
  });
  try {
    assert.deepEqual(markersMissing(dir, [': invalid - ', 'No projects configured', 'no identifier']), ['no identifier']);
    assert.deepEqual(markersMissing(dir, [': invalid - ']), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reservedNames reads the CLI reserved identifiers from Go source', () => {
  const dir = tree({ 'internal/auth/identifier.go': RESERVED_GO, 'internal/auth/other.go': 'package auth\n' });
  try {
    assert.deepEqual(reservedNames(dir), ['login', 'validate', 'help']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a skill reserved list that differs from the CLI\'s is reported', () => {
  const skillText = '6. If the result matches a CLI-reserved name — `help`, `login`, `projects` — prepend the literal string `pkg-`. (E.g., `help` becomes `pkg-help`.)\n';
  assert.deepEqual(compareReservedNames(skillText, ['login', 'validate', 'help']), { missing: ['validate'], extra: ['projects'] });
  assert.deepEqual(compareReservedNames(skillText, ['projects', 'help', 'login']), { missing: [], extra: [] });
  assert.throws(() => compareReservedNames('no list here', ['login']), /CLI-reserved name/);
});

test('CLI mode fails on a flag the help text lacks, an unknown subcommand and a reserved-list drift', () => {
  // The fake qf answers --help like the real one: root commands as `qf <cmd>`,
  // identifier-scoped ones as `qf x <sub>` only while QF_TOKEN is set.
  const fake = `#!/usr/bin/env bash
case "$*" in
  "version --help") printf 'Flags:\\n  -h, --help    help\\n  -s, --short   Print short version\\n' ;;
  "x collect --help") [ -n "$QF_TOKEN" ] || exit 1; printf 'Flags:\\n  -f, --format string   fmt\\n      --branch string   br\\n' ;;
  *) echo "Error: unknown command" >&2; exit 1 ;;
esac
`;
  const plugin = tree({
    'skills/qf-init/SKILL.md': '---\nname: qf-init\n---\n\n6. If the result matches a CLI-reserved name — `login`, `help` — prepend `pkg-`.\n\n`qf version --short`\n',
    'skills/qf-run/SKILL.md': '---\nname: qf-run\n---\n\n```\nqf <identifier> collect r.json --format jest --nope\nqf <identifier> upload r.json\n```\n',
  });
  const cli = tree({
    'internal/auth/identifier.go': RESERVED_GO,
    'internal/cli/command.go': 'package cli\n\nconst a = "%s: invalid - %s"\nconst b = "No projects configured."\nconst c = "no identifier %q configured"\n',
  });
  const bin = join(cli, 'fake-qf');
  writeFileSync(bin, fake);
  chmodSync(bin, 0o755);
  try {
    const run = spawnSync(process.execPath, [SCRIPT, '--bin', bin, '--cli-dir', cli, '--root', plugin], { encoding: 'utf8' });
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.match(run.stderr, /skills\/qf-run\/SKILL\.md:6: .*--nope/);
    assert.match(run.stderr, /skills\/qf-run\/SKILL\.md:7: .*upload/);
    assert.match(run.stderr, /missing from qf-init: validate/);
    assert.doesNotMatch(run.stderr, /--format|--short|marker/);
  } finally {
    rmSync(plugin, { recursive: true, force: true });
    rmSync(cli, { recursive: true, force: true });
  }
});

test('qf-run writes the flutter integration upload as one collect command with --platform', () => {
  // AI-048: a flag written in prose away from its command is never probed, so
  // the integration_test upload must stay a whole `qf ... collect` command.
  const skill = readFileSync(join(dirname(SCRIPT), '..', 'skills', 'qf-run', 'SKILL.md'), 'utf8');
  const collects = extractQfInvocations(skill).filter((inv) => inv.args.includes('collect'));
  assert.ok(
    collects.some((inv) => inv.flags.includes('--platform') && inv.flags.includes('--format')),
    `no collect invocation in qf-run carries --platform: ${JSON.stringify(collects)}`,
  );
});
