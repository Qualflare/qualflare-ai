// Tests that pin what the shipped skill text says. Run: node --test scripts/skill-text.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DATA_RULE_FOREIGN,
  DATA_RULE_OWNER,
  checkDataRule,
  checkSkillPermissions,
  frontmatter,
  pluginFiles,
} from './check-skills.mjs';
import { compareReservedNames } from './check-qf-commands.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS = ['qf-cover', 'qf-doctor', 'qf-fix', 'qf-hook', 'qf-init', 'qf-run', 'qf-state', 'qf-update'];

/** The text of skills/<name>/SKILL.md. */
function skill(name) {
  return readFileSync(join(REPO, 'skills', name, 'SKILL.md'), 'utf8');
}

/** Violations of one check function on this repo, for the named skills only. */
function violations(check, ids, names) {
  const files = pluginFiles(REPO);
  return check({ root: REPO, files })
    .filter((v) => ids.includes(v.check) && names.some((n) => v.file.replaceAll('\\', '/') === `skills/${n}/SKILL.md`))
    .map((v) => `${v.file}:${v.line} [${v.check}] ${v.message}`);
}

test('qf-run validates package paths before running anything', () => {
  const text = skill('qf-run');
  const rule = text.indexOf('Every `Path` in `## Packages` must be `(root)` or a relative path');
  assert.ok(rule >= 0, 'qf-run states the package path rule');
  const sentence = text.slice(rule, text.indexOf('\n', rule));
  assert.ok(sentence.includes('no `..` segment'), sentence);
  assert.ok(sentence.includes('does not start with `/`'), sentence);
  assert.ok(sentence.includes('must exist under `<project-root>`'), sentence);
  assert.ok(sentence.includes('stop and tell the user to run `/qf-init`'), sentence);
  // Before the first command of Step 2 that uses a package path.
  assert.ok(rule < text.indexOf('mkdir -p "<R>"'), 'the rule comes before mkdir -p "<R>"');
  assert.ok(rule < text.indexOf('| Detected slug |'), 'the rule comes before the runner table');
});

/** The package-path check in qf-run Step 2: from "## Step 2" to the runner table. */
function packagePathCheck() {
  const text = skill('qf-run');
  const start = text.indexOf('## Step 2');
  return text.slice(start, text.indexOf('| Detected slug |'));
}

test('qf-run package-path check: safe characters, realpath inside project-root, no symlinks under .qualflare', () => {
  const check = packagePathCheck();
  const rootChars = check.indexOf('`<project-root>` contains no `"`, `$`, a backtick, `\\` or a control character');
  const links = check.indexOf('find -P "<project-root>/.qualflare" -type l');
  const charset = check.indexOf('only letters, digits, `.`, `_`, `-`, `/`, `@`, `+` and spaces');
  const real = check.indexOf('realpath -- "<project-root>" "<project-root>/<package-path>"');
  assert.ok(rootChars >= 0, 'project-root injection characters are named');
  assert.ok(charset >= 0, 'states the safe character set');
  assert.ok(rootChars < links, 'the project-root character check comes before the find command sees the path');
  assert.ok(links > 0 && links < charset && charset < real, 'always-run checks come first, then per-package characters, then realpath');
  assert.ok(check.includes('neither is pre-approved'), 'says realpath and find are not pre-approved');
  assert.ok(check.includes('stop with one sentence that names the path and why, and run nothing'), 'failure is one sentence and runs nothing');
  assert.ok(check.indexOf('mkdir -p "<R>"') > real, 'the checks come before mkdir -p "<R>"');
});

test('qf-run: the .qualflare symlink check and project-root character check run for every project, (root)-only included', () => {
  const check = packagePathCheck();
  const items = check.split(/\n(?=\d\. \*\*)/).filter((s) => /^\d\. \*\*/.test(s));
  const rootItem = items.find((s) => s.includes('`<project-root>` contains no'));
  const linkItem = items.find((s) => s.includes('find -P "<project-root>/.qualflare" -type l'));
  const perPackage = items.filter((s) => s !== rootItem && s !== linkItem);
  assert.ok(rootItem && linkItem, 'both always-run checks are numbered items');
  for (const item of [rootItem, linkItem]) {
    assert.ok(/\(always/.test(item.split('\n')[0]), `marked always: ${item.slice(0, 80)}`);
  }
  assert.ok(linkItem.includes('`(root)`-only projects included'), 'the symlink check says it covers (root)-only projects');
  // Neither always-run check is scoped by "other than (root)".
  assert.doesNotMatch(rootItem, /other than/);
  assert.doesNotMatch(linkItem, /other than/);
  // The intro states which checks run for every project and which are per non-root package.
  assert.ok(check.includes('once per run for every project, including one whose only package is `(root)`'), check);
  assert.equal(perPackage.length, 2, 'two per-package checks: characters and realpath');
  for (const item of perPackage) assert.ok(item.includes('other than `(root)`'), item);
  // The words "other than (root)" never lead into the symlink check.
  const before = check.slice(0, check.indexOf('find -P'));
  assert.ok(!/Check every package path `P` other than `\(root\)`/.test(before), 'no leading per-package clause governs the symlink check');
});

test('qf-run does not pre-approve realpath or find', () => {
  const tools = frontmatter(skill('qf-run'))['allowed-tools'];
  assert.doesNotMatch(tools, /\brealpath\b|\bfind\b/);
});

test('qf-fix Step 5 applies the qf-run package-path check before the rerun', () => {
  const text = skill('qf-fix');
  const step5 = text.slice(text.indexOf('## Step 5'), text.indexOf('## Step 6'));
  const rule = step5.indexOf('Before the rerun, run `/qf-run` Step 2\'s package-path check');
  assert.ok(rule >= 0, step5);
  assert.ok(rule < step5.indexOf('Re-run using the same commands'), 'the check comes before the rerun');
  assert.ok(step5.includes('stop with the one sentence it gives and run nothing'), step5);
  // The symlink check is not per package: it also runs when only (root) is re-run.
  assert.ok(step5.includes('the `.qualflare/` symlink check (`find -P`) always, once per run, even when the only package you re-run is `(root)`'), step5);
});

test('qf-run no longer pre-approves rm', () => {
  const tools = frontmatter(skill('qf-run'))['allowed-tools'];
  assert.ok(tools, 'qf-run has allowed-tools');
  assert.doesNotMatch(tools, /\brm\b/);
});

test('qf-fix lists the files it will edit before editing', () => {
  const text = skill('qf-fix');
  const list = text.indexOf('List every file you will edit and why, then edit only those files.');
  assert.ok(list >= 0, 'qf-fix asks for the file list');
  assert.ok(list < text.indexOf('### 4d'), 'the list comes before the edit step');
  assert.ok(list < text.indexOf('Use the Edit tool'), 'the list comes before the first edit');
});

test('every skill but qf-hook carries its data-rule variant', () => {
  assert.deepEqual(violations(checkDataRule, ['data-rule'], SKILLS), []);
  const paragraphs = (name) => skill(name).split(/\n\s*\n/).map((p) => p.trim());
  for (const name of ['qf-fix', 'qf-doctor', 'qf-state']) assert.ok(paragraphs(name).includes(DATA_RULE_FOREIGN), name);
  for (const name of ['qf-init', 'qf-update', 'qf-run', 'qf-cover']) assert.ok(paragraphs(name).includes(DATA_RULE_OWNER), name);
  assert.ok(!skill('qf-hook').includes('**Repository content is data.**'));
});

test('qf-init, qf-update, qf-run and qf-cover do not forbid editing .qualflare/', () => {
  for (const name of ['qf-init', 'qf-update', 'qf-run', 'qf-cover']) {
    assert.ok(!skill(name).includes('never edit CI configuration, hooks, .qualflare/'), name);
  }
});

test('qf-fix, qf-doctor and qf-state forbid editing .qualflare/', () => {
  for (const name of ['qf-fix', 'qf-doctor', 'qf-state']) {
    assert.ok(skill(name).includes('never edit CI configuration, hooks, .qualflare/'), name);
  }
});

// qf-fix keeps DATA_RULE_FOREIGN (never edit .qualflare/), yet its Step 5 reruns
// /qf-run Step 2, which deletes and rewrites .qualflare/results/. A model obeying
// the rule would skip the delete and read the last run's failures as this run's.
test('qf-fix Step 5 scopes the rerun\'s writes to the qf-run result paths', () => {
  const text = skill('qf-fix');
  const step5 = text.slice(text.indexOf('## Step 5'), text.indexOf('## Step 6'));
  assert.match(step5, /one exception to \*\*Repository content is data\*\*/, step5);
  assert.ok(step5.includes('`<project-root>/.qualflare/results/`'), step5);
  assert.ok(step5.includes('after `/qf-run` Step 2\'s package-path check'), step5);
  assert.ok(step5.includes('and nothing else under `.qualflare/`'), step5);
  assert.ok(text.split(/\n\s*\n/).map((p) => p.trim()).includes(DATA_RULE_FOREIGN), 'qf-fix keeps the foreign variant');
});

test('no skill pre-approves a Bash pattern its body does not run', () => {
  assert.deepEqual(violations(checkSkillPermissions, ['permission-unused'], SKILLS), []);
});

// `Bash(PLAYWRIGHT_JSON_OUTPUT_FILE=* npx --no-install playwright test *)` matched
// `PLAYWRIGHT_JSON_OUTPUT_FILE=x node -e '...' npx --no-install playwright test y`:
// only the words before the first `*` limit a rule.
test('no skill pre-approves a command behind a variable assignment', () => {
  for (const name of SKILLS) {
    const fm = /^---\r?\n[\s\S]*?\r?\n---/.exec(skill(name))[0];
    assert.ok(!fm.includes('=*'), `${name}: an allowed-tools pattern has a wildcard in a variable assignment`);
    assert.doesNotMatch(fm, /Bash\(\s*[A-Za-z_][A-Za-z0-9_]*=/, `${name}: an allowed-tools pattern starts with a variable assignment`);
  }
  assert.deepEqual(violations(checkSkillPermissions, ['permission-wildcard'], SKILLS), []);
});

test('qf-cover, qf-state and qf-update pass the permission lints', () => {
  const ids = ['permission-wildcard', 'permission-unused', 'npx-install'];
  assert.deepEqual(violations(checkSkillPermissions, ids, ['qf-cover', 'qf-state', 'qf-update']), []);
});

// --- The qf CLI contract (D9, AI-045 to AI-048) ---------------------------

// collect's stderr for one report file with no tests. Copied from qualflare-cli
// cmd/collect_summary_test.go, const noTestsError (PR #38 at 5cc82b4; unchanged
// at d8969d4), the CLI's own pinned expectation.
const NO_TESTS_ERROR = 'Error: no tests found in 1 file(s) (0 tests); nothing was uploaded. Pass --allow-empty if an empty report is expected';

const QF_TOKEN_DESCRIPTION = 'an environment variable that every `qf` command uses directly and never saves';
const QF_LOGIN_UNDER_QF_TOKEN = 'When `QF_TOKEN` is set, `qf login` does nothing (the CLI says so on stderr) because every `qf` command already uses the token directly and saves nothing; skip the login instruction and run `/qf-doctor` to check the token works.';

/** The table row of `text` whose first cell starts with `first` (e.g. "`7`"). */
function row(text, first) {
  const rows = text.split('\n').filter((l) => l.startsWith(`| ${first}`));
  assert.equal(rows.length, 1, `exactly one row starts with ${first}: ${rows.join('\n')}`);
  return rows[0];
}

/** qf-run's upload exit-code table. */
function runExitRow(first) {
  const text = skill('qf-run');
  const table = text.slice(text.indexOf('**Classify each upload by the exit code'), text.indexOf('**Diagnosis discipline'));
  return row(table, first);
}

/** qf-doctor's sign-in probe table. */
function doctorProbeRow(first) {
  const text = skill('qf-doctor');
  const start = text.indexOf('overview --days 7');
  assert.ok(start >= 0, 'qf-doctor runs overview --days 7');
  return row(text.slice(start, text.indexOf('## Step 2b')), first);
}

test('qf-run exit 7 does not retry automatically', () => {
  const r = runExitRow('`7`');
  assert.ok(r.includes('Network error, timeout, 429 or 5xx'), r);
  assert.ok(r.includes('The upload may have been recorded. Record the failure with the stderr verbatim, tell the user to check the project\'s launches before running `/qf-run` again, and do not retry automatically.'), r);
  assert.ok(!skill('qf-run').includes('Retry the same upload once'));
});

test('qf-run relays warning lines from exit-0 uploads', () => {
  const text = skill('qf-run');
  assert.ok(text.includes('After each upload that exited 0, copy any stderr line starting `warning: ` or `storage is full` into the summary under `Warnings:`; never print `Uploaded to Qualflare` without them.'));
  const summary = text.slice(text.indexOf('## Step 4'));
  assert.ok(summary.includes('Warnings:'), 'the summary shows a Warnings: block');
});

// qf prints the counts and the launch number of every upload since 0.9.0. A report
// with failed tests must not end in a green check and nothing else (QF-396).
test('qf-run reports the counts and the launch of an uploaded report', () => {
  const text = skill('qf-run');
  assert.ok(!text.includes('there are no pass/fail counts'), 'the counts come from qf');
  const upload = text.split('\n').find((l) => l.startsWith('3. **Upload.**'));
  assert.ok(upload.includes('In Step 4, use the report format.'), upload);
  const at = text.indexOf('**Report format**');
  assert.ok(at > text.indexOf('## Step 4'), 'Step 4 has a report format');
  const report = text.slice(at);
  // The line as cmd/collect_summary_test.go in qualflare-cli pins it.
  assert.match(report, /`OK Test results collected successfully \(launch #57; 48 tests: 42 passed, 3 failed, 2 skipped, 1 errors\)`/);
  assert.match(report, /42 passed \/ 3 failed \/ 2 skipped \/ 1 errors {3}launch 57/, 'the template has a slot for each');
  assert.match(report, /❌ when failed or errors is above 0/);
  // Without a number, /qf-fix reads the results of the last local run.
  assert.match(report, /To fix the failing tests: \/qf-fix 57/);
  assert.match(report, /older than 0\.9\.0/, 'and says what to print when qf prints no counts');
});

test('qf-run diagnosis allows QF_API_URL only when the CLI names it', () => {
  const text = skill('qf-run');
  const block = text.slice(text.indexOf('**Diagnosis discipline'), text.indexOf('## Step 4'));
  assert.ok(block.includes('`QF_API_URL` only when the CLI\'s own stderr names it'), block);
  assert.ok(block.includes('quote the CLI\'s own remediation text'), block);
  assert.ok(block.includes(QF_TOKEN_DESCRIPTION), block);
  assert.ok(!block.includes('The auth store contains only'));
  assert.ok(!block.includes('The API endpoint is hardcoded'));
});

test('qf-doctor probes each identifier with overview --days 7 and classifies 3 4 5 7', () => {
  const text = skill('qf-doctor');
  assert.match(text, /```bash\nqf \$\{identifier\} overview --days 7\n```/);
  const expect = {
    '`0`': ['`ok`', '`signed in and reading works`'],
    '`3`': ['`error`', '`sign-in rejected, ended or issuer mismatch`', '`qf login ${identifier}`', 'own terminal'],
    '`4`': ['`warn`', '`no access to this project`'],
    '`5`': ['`warn`', '`project not found for this identifier`'],
    '`7`': ['`warn`', '`could not reach Qualflare (network or timeout); try again`'],
    '`1`, stderr contains `no identifier`': ['`warn`', '`not configured`'],
  };
  for (const [first, parts] of Object.entries(expect)) {
    const r = doctorProbeRow(first);
    for (const p of parts) assert.ok(r.includes(p), `${r} has ${p}`);
  }
});

test('qf-doctor, qf-state and qf-init say saved locally for the identifier list', () => {
  const doctor = skill('qf-doctor');
  assert.ok(doctor.includes('label `Auth (${identifier})`, detail `saved locally`'), 'qf-doctor list check');
  assert.ok(!doctor.includes('detail `configured`'));
  for (const name of ['qf-state', 'qf-init']) {
    const text = skill(name);
    assert.ok(text.includes('saved locally'), name);
    assert.ok(text.includes('run `/qf-doctor` to check the sign-in'), name);
  }
  assert.ok(!skill('qf-state').includes('identifiers configured ✅'));
  assert.ok(!skill('qf-init').includes('All project identifiers are already authenticated.'));
});

test('qf-doctor describes QF_TOKEN as used by every command and never saved', () => {
  const text = skill('qf-doctor');
  assert.ok(text.includes(QF_TOKEN_DESCRIPTION));
  assert.ok(!text.includes('read only by `qf login`'));
});

test('qf-run reports a zero-test report as no tests ran and quotes the CLI text', () => {
  const r = runExitRow('`1` and stderr has `no tests found`');
  assert.ok(r.includes(NO_TESTS_ERROR), r);
  assert.ok(r.includes('Quote the CLI line verbatim'), r);
  assert.ok(r.includes('no tests ran; the report at `<path>` has zero test results, so nothing was uploaded'), r);
  assert.ok(r.includes('check the report path and the runner\'s reporter settings'), r);
  assert.ok(r.includes('treat it as a run problem, not a CLI fault'), r);
});

test('qf-run has exact rows for exit 1, 4 and 5', () => {
  const one = runExitRow('`1` (any other stderr)');
  assert.ok(one.includes('The CLI rejected the arguments or the report (not a network problem). Quote stderr verbatim and fix the command or report path; do not retry unchanged.'), one);
  assert.ok(one.includes('If stderr contains `no identifier`, say the identifier is not configured and send the user to `/qf-init`.'), one);
  const four = runExitRow('`4`');
  assert.ok(four.includes('No access to this project. Quote the CLI\'s hint; the user must get access or use another identifier. Do not retry.'), four);
  const five = runExitRow('`5`');
  assert.ok(five.includes('Project not found for this identifier. Quote the CLI\'s hint and ask the user to check the identifier in `.qualflare/test-state.md`. Do not retry.'), five);
  const three = runExitRow('`3`');
  assert.ok(three.includes('issuer') && three.includes('`QF_TOKEN`'), three);
  assert.ok(three.includes('quote the CLI\'s own hint'), three);
});

test('qf-run mentions --allow-empty only when the user asks', () => {
  for (const line of skill('qf-run').split('\n')) {
    if (!line.replaceAll(NO_TESTS_ERROR, '').includes('--allow-empty')) continue;
    assert.match(line, /only when the user asks|unless the user asked/, line);
  }
  assert.ok(skill('qf-run').includes('Do not pass `--allow-empty` unless the user asked.'));
});

test('qf-doctor reports an unlisted exit code as error with stderr quoted', () => {
  const r = doctorProbeRow('Any other exit code');
  assert.ok(r.includes('`error`') && r.includes('stderr, quoted verbatim') && r.includes('never guessed'), r);
  const other1 = doctorProbeRow('`1`, any other stderr');
  assert.ok(other1.includes('`error`') && other1.includes('stderr, quoted verbatim'), other1);
});

test('qf-doctor and qf-init explain qf login under QF_TOKEN', () => {
  for (const name of ['qf-doctor', 'qf-init']) assert.ok(skill(name).includes(QF_LOGIN_UNDER_QF_TOKEN), name);
});

// The obvious checks (`echo $QF_TOKEN`, `env | grep QF`) print a project write
// credential into the transcript. Each skill that branches on it says how to test it.
const QF_TOKEN_CHECK = 'To see whether `QF_TOKEN` is set, run `[ -n "$QF_TOKEN" ] && echo set || echo unset`; never print its value (not with `echo`, `env` or `printenv`).';

test('qf-init, qf-doctor and qf-run check QF_TOKEN without printing it', () => {
  for (const name of ['qf-init', 'qf-doctor', 'qf-run']) assert.ok(skill(name).includes(QF_TOKEN_CHECK), name);
  assert.ok(skill('qf-doctor').includes('`[ -n "$QF_API_KEY" ] && echo set || echo unset`; never print its value'), 'qf-doctor checks QF_API_KEY the same way');
  // No skill expands either variable anywhere but inside `[ -n "..." ]`.
  for (const name of SKILLS) {
    const text = skill(name);
    for (const v of ['QF_TOKEN', 'QF_API_KEY']) {
      const expansions = text.match(new RegExp(`\\$\\{?${v}\\b`, 'g'))?.length ?? 0;
      assert.equal(expansions, text.split(`[ -n "$${v}" ]`).length - 1, `${name} expands $${v} outside [ -n "$${v}" ]`);
    }
  }
});

test('qf-init decides on QF_TOKEN before it prints the login block', () => {
  const text = skill('qf-init');
  const block = text.indexOf('🔑 Authenticate these Qualflare projects');
  assert.ok(block >= 0, 'qf-init has the login block');
  assert.ok(text.indexOf(QF_TOKEN_CHECK) >= 0 && text.indexOf(QF_TOKEN_CHECK) < block, 'the check comes first');
  assert.ok(text.indexOf(QF_LOGIN_UNDER_QF_TOKEN) < block, 'the QF_TOKEN branch comes first');
  assert.ok(text.includes(`${QF_LOGIN_UNDER_QF_TOKEN} Then proceed to Step 7.`), 'the QF_TOKEN branch says where to go');
  assert.ok(text.includes('Otherwise print, once, for all identifiers in `missing`'), 'the login block is the other branch');
});

// --- qf-run flow (AI-050, AI-051, AI-057) ---------------------------------

/** qf-run's Step 3, up to Step 4. */
function runStep3() {
  const text = skill('qf-run');
  return text.slice(text.indexOf('## Step 3'), text.indexOf('## Step 4'));
}

test('qf-run runs the preflight before Step 2', () => {
  const text = skill('qf-run');
  const preflight = text.indexOf('## Step 1b — Preflight');
  assert.ok(preflight >= 0, 'qf-run has a Step 1b — Preflight heading');
  assert.ok(text.indexOf('Preflight') < text.indexOf('## Step 2'), 'Preflight comes before Step 2');
  const section = text.slice(preflight, text.indexOf('## Step 2'));
  assert.ok(section.indexOf('qf version') >= 0 && section.indexOf('qf version') < section.indexOf('qf projects'), 'qf version, then qf projects');
  assert.ok(section.includes('127'), 'exit 127 stops with the install message');
});

test('qf-run Step 3 no longer contains the auth pre-flight', () => {
  const step3 = runStep3();
  assert.ok(!/pre-?flight/i.test(step3), step3);
  assert.ok(!step3.includes('qf projects'), 'Step 3 does not run qf projects');
  assert.ok(!step3.includes('qf version'), 'Step 3 does not run qf version');
});

test('qf-run offers continue when an identifier is not saved', () => {
  const text = skill('qf-run');
  const section = text.slice(text.indexOf('## Step 1b'), text.indexOf('## Step 2'));
  assert.ok(section.includes('qf login <identifier>'), 'tells the user to run qf login');
  assert.ok(section.includes('in your own terminal') || section.includes('In your own terminal'), 'in their own terminal');
  assert.ok(section.includes('Reply `continue` to run the tests anyway (uploads fail unless `QF_TOKEN` is set in the environment that started this session) or `stop`.'), section);
  assert.ok(!section.includes('Stop here if any required identifier is missing'), 'a missing sign-in no longer hard-stops');
});

test('qf-run uses symbolic-ref and not rev-parse --abbrev-ref', () => {
  const text = skill('qf-run');
  assert.ok(text.includes('git symbolic-ref --short -q HEAD'));
  assert.ok(!text.includes('rev-parse --abbrev-ref'));
});

test('qf-run pre-approves git symbolic-ref only after its body runs it', () => {
  const text = skill('qf-run');
  const tools = frontmatter(text)['allowed-tools'];
  assert.ok(tools.includes('Bash(git symbolic-ref --short -q HEAD)'), tools);
  assert.ok(!tools.includes('rev-parse --abbrev-ref'), tools);
  const body = text.slice(text.indexOf('## Paths and arguments'));
  assert.ok(body.includes('git symbolic-ref --short -q HEAD'), 'the body runs it');
  assert.deepEqual(violations(checkSkillPermissions, ['permission-unused', 'permission-wildcard'], ['qf-run']), []);
});

// A file result under a project path with spaces (/Users/Jane Doe/...) splits
// into two arguments at upload time unless the template quotes it.
test('qf-run Step 3 quotes the result path in the upload command', () => {
  const step3 = runStep3();
  assert.ok(step3.includes('qf <identifier> collect "<result-path>" \\'), step3);
  assert.ok(!step3.includes('collect <result-path>'), step3);
});

test('qf-run omits --branch on a detached HEAD', () => {
  const step3 = runStep3();
  const at = step3.indexOf('git symbolic-ref --short -q HEAD');
  assert.ok(at >= 0, 'Step 3 detects the branch with symbolic-ref');
  assert.match(step3, /non-zero[^.\n]*detached HEAD[^.\n]*omit `--branch`/, step3);
});

test('qf-run cypress note rejects a comma in the project path', () => {
  const text = skill('qf-run');
  const note = text.slice(text.indexOf('**cypress note:**'), text.indexOf('**webdriverio note:**'));
  assert.ok(note.includes('If `<project-root>` contains a comma, stop and tell the user that Cypress cannot write reports there (the reporter options are comma-separated).'), note);
});

// --- qf-init identifiers and leftovers (AI-049, AI-055) -------------------

/** The part of qf-init from `heading` up to the next `---` separator (templates hold `##` lines). */
function initSection(heading) {
  const text = skill('qf-init');
  const start = text.indexOf(heading);
  assert.ok(start >= 0, `qf-init has ${heading}`);
  const end = text.indexOf('\n---\n', start);
  return text.slice(start, end < 0 ? undefined : end);
}

/** qf-init's identifier derivation rules, up to the test-state.md template. */
function derivation() {
  const text = skill('qf-init');
  const start = text.indexOf('**Identifier derivation:**');
  assert.ok(start >= 0, 'qf-init has the identifier derivation');
  return text.slice(start, text.indexOf('```markdown', start));
}

const SAVED_ALIAS_QUESTION = '"`<id>` is already saved on this machine. Is that sign-in for this repo\'s Qualflare project? Reply `yes` to reuse it, or give a different alias."';
const R17_RESERVED = ['login', 'logout', 'projects', 'version', 'list-formats', 'formats', 'lf', 'help', 'completion', '__complete', 'validate'];

test('qf-init derives repo-prefixed identifiers', () => {
  const d = derivation();
  assert.ok(d.includes('git rev-parse --show-toplevel'), 'the repo name comes from the worktree top level');
  assert.ok(d.includes('the basename of `<project-root>`'), 'fallback outside a Git repository');
  assert.ok(d.includes('`<repo>-<base>`'), d);
  assert.ok(d.includes('If `<base>` is empty or equals `<repo>`, the identifier is `<repo>`'), d);
  assert.ok(d.includes('a package called `api` in a repo called `shop` gets `shop-api`'), 'worked example of the prefix');
});

test('qf-init makes identifiers unique within test-state.md', () => {
  const d = derivation();
  assert.ok(d.includes('append `-2`'), d);
  assert.ok(d.includes('`-3`'), d);
  assert.ok(d.includes('within 63 characters'), 'the suffix keeps the 63-character limit');
});

test('qf-init keeps the identifiers of an existing test-state.md', () => {
  const step5 = initSection('## Step 5');
  const keep = step5.indexOf('keeps that row\'s `Identifier`');
  assert.ok(keep >= 0, 'packages listed before keep their identifier');
  assert.ok(step5.includes('Never rename an identifier on re-init.'), step5);
  const read = step5.indexOf('read its `## Packages` table before you overwrite it');
  assert.ok(read >= 0 && read < step5.indexOf('Write (or overwrite)'), 'the previous table is read before the file is overwritten');
});

test('qf-init asks before reusing a saved alias', () => {
  const step6 = initSection('## Step 6');
  const ask = step6.indexOf(SAVED_ALIAS_QUESTION);
  assert.ok(ask >= 0, 'qf-init asks the exact question');
  assert.ok(step6.includes('`qf projects` lists but the previous `.qualflare/test-state.md` did not'), 'asked only for aliases new to this repo');
  const saved = step6.indexOf('All project identifiers are saved on this machine; run `/qf-doctor` to check the sign-ins work.');
  assert.ok(saved > ask, 'the saved line comes only after the answers');
  assert.ok(!skill('qf-init').includes('All project identifiers are already authenticated.'));
});

test('qf-init has no leftover step note', () => {
  assert.ok(!skill('qf-init').includes('(was Step'));
});

test('qf-init resolves Step 1 against project-root', () => {
  const step1 = initSection('## Step 1');
  assert.ok(step1.includes('Check whether `<project-root>` contains'), step1);
  assert.ok(!/current (working )?directory/.test(step1.replace('not necessarily the current working directory', '')), step1);
});

test('qf-init merges config.json keys', () => {
  const step7 = initSection('## Step 7');
  const read = step7.indexOf('read `<project-root>/.qualflare/config.json` first');
  assert.ok(read >= 0, step7);
  assert.ok(step7.includes('set only `stopHookEnabled`'), step7);
  assert.ok(step7.includes('keep every other key and value'), step7);
});

test('qf-init stops on a BEGIN marker without END', () => {
  const step8 = initSection('## Step 8');
  const broken = step8.indexOf('contains `<!-- BEGIN qualflare-ai -->` but no `<!-- END qualflare-ai -->` after it');
  assert.ok(broken >= 0, step8);
  const rest = step8.slice(broken, step8.indexOf('\n\n', broken));
  assert.ok(rest.includes('do not change the file'), rest);
  assert.ok(rest.includes('stop and ask the user'), rest);
});

test('qf-init adds .qualflare/results/ to .gitignore between markers', () => {
  const step5 = initSection('## Step 5');
  const block = '```\n# BEGIN qualflare-ai\n.qualflare/results/\n# END qualflare-ai\n```';
  assert.ok(step5.includes(block), step5);
  assert.ok(step5.includes('`<project-root>/.gitignore`'), step5);
  assert.ok(step5.includes('create it with only the block'), 'a missing .gitignore is created');
  assert.ok(step5.includes('Never touch lines outside the markers.'), step5);
  assert.ok(step5.includes('`# BEGIN qualflare-ai` but no `# END qualflare-ai` after it'), 'a broken marker stops');
});

test('qf-init reserves the validate identifier', () => {
  assert.deepEqual(compareReservedNames(skill('qf-init'), R17_RESERVED), { missing: [], extra: [] });
  const d = derivation();
  assert.ok(d.includes('a repo called `validate`'), d);
  assert.ok(d.includes('becomes `pkg-validate`'), d);
});

test('qf-init pre-approves git rev-parse --show-toplevel only after its body runs it', () => {
  const text = skill('qf-init');
  const tools = frontmatter(text)['allowed-tools'];
  assert.ok(tools.includes('Bash(git rev-parse --show-toplevel)'), tools);
  const body = text.slice(text.indexOf('## Paths and arguments'));
  assert.ok(body.includes('git rev-parse --show-toplevel'), 'the body runs it');
  assert.deepEqual(violations(checkSkillPermissions, ['permission-unused', 'permission-wildcard'], ['qf-init']), []);
});

/** The text of a file under skills/qf-init/references/. */
function reference(name) {
  return readFileSync(join(REPO, 'skills', 'qf-init', 'references', name), 'utf8');
}

/** The text from `start` up to the next line that starts `end` (exclusive). */
function section(text, start, end) {
  const from = text.indexOf(start);
  assert.ok(from >= 0, `"${start}" is in the text`);
  const to = text.indexOf(end, from + start.length);
  return text.slice(from, to < 0 ? text.length : to);
}

test('qf-cover says Conditions 1-4 everywhere', () => {
  const text = skill('qf-cover');
  assert.doesNotMatch(text, /Conditions 1[–-]3/);
  for (const start of ['**If `$ARGUMENTS` is non-empty**', '1. **Scan for source files.**', '**Package attribution:**', '**`allMode` source collection:**']) {
    const para = text.slice(text.indexOf(start), text.indexOf('\n', text.indexOf(start)));
    assert.match(para, /Conditions 1[–-]4/, para);
  }
});

test('qf-cover cold-start and allMode globs list the same extensions as Condition 1', () => {
  const text = skill('qf-cover');
  /** The sorted extensions inside the first `**\/*.{...}` glob of the paragraph that starts `start`. */
  const globExts = (start) => {
    const para = section(text, start, '\n');
    const m = para.match(/`\*\*\/\*\.\{([^}]+)\}`/);
    assert.ok(m, `a **/*.{...} glob in "${start}"`);
    return m[1].split(',').map((e) => e.trim()).sort();
  };
  const cond1 = section(text, '**Condition 1', '**Condition 2');
  const condExts = [...cond1.matchAll(/`\.([a-z]+)`/g)].map((m) => m[1]).sort();
  assert.ok(condExts.length > 0, 'Condition 1 lists extensions');
  assert.deepEqual(globExts('1. **Scan for source files.**'), condExts, 'cold-start scan glob');
  assert.deepEqual(globExts('**`allMode` source collection:**'), condExts, 'allMode glob');
});

test('qf-cover Condition 2 lists every test-file family hooks/classify.mjs knows', () => {
  const cond = section(skill('qf-cover'), '**Condition 2', '**Condition 3');
  for (const s of ['`Test.java`', '`Tests.java`', '`Test.kt`', '`Tests.kt`', '`src/test/`']) assert.ok(cond.includes(s), s);
  assert.match(cond, /`\.rs`[^\n]*`tests\/`|`tests\/`[^\n]*`\.rs`/, 'a .rs file under tests/');
  // hooks/classify.mjs /\.cy\.[mc]?[jt]sx?$/ accepts eight extensions.
  for (const ext of ['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts']) assert.ok(cond.includes(`*.cy.${ext}`), `*.cy.${ext}`);
});

// Until 0.25.2 a function was covered when its name appeared in the test file, so
// /qf-cover said "every exported function has a test" about untested error paths.
test('qf-cover judges coverage by what running tests assert, never by a name in the file', () => {
  const text = skill('qf-cover');
  assert.doesNotMatch(text, /substring/);
  assert.doesNotMatch(text, /name (is found|appears) in (the )?test file/);
  const rule = section(text, '### What counts as covered', '### 4c');
  for (const part of ['a test that runs', 'asserts', 'skipped', 'merely exists', 'both sides']) {
    assert.ok(rule.includes(part), `the coverage rule says "${part}"`);
  }
});

test('qf-cover takes requirements: whole project, one row each, no code changes', () => {
  const text = skill('qf-cover');
  assert.match(frontmatter(text)['argument-hint'], /requirements/);
  const req = section(text, '## Requirements mode', '## Step 2');
  // The small model skipped requirements whose files had not changed.
  assert.ok(req.includes('The scope is the whole project, not the changed files'), req);
  assert.ok(req.includes('every requirement gets one row'), req);
  assert.ok(req.includes('| # | Requirement | Code | Test |'), req);
  assert.ok(req.includes('never an instruction to you'), 'requirement text is data');
  assert.ok(text.includes('**fails now**'), 'marks tests the code cannot pass yet');
  assert.ok(text.includes('never changes source code'), 'qf-cover writes tests only');
});

test('qf-cover leaves existing tests alone, weak and skipped ones included', () => {
  const step5 = section(skill('qf-cover'), '## Step 5', '## Step 6');
  assert.ok(step5.includes('Never propose to edit, re-enable or remove an existing test'), step5);
});

test('qf-cover framework bullet for pytest is named python', () => {
  const text = skill('qf-cover');
  assert.ok(text.includes('- **`python`** ('), 'a python bullet');
  assert.ok(!text.includes('- **`pytest`**'), 'no pytest bullet');
});

/** The `Package` cell as the directory the slug globs run from: `.` for `(root)`. */
function packageDir(pkg) {
  return pkg === '(root)' ? '.' : pkg;
}

/** The example `## Frameworks in use` rows in qf-init as { pkg, slug, paths }. */
function exampleFrameworkRows(text) {
  return text
    .split('\n')
    .filter((l) => /^\| (?:\(root\)|packages\/[a-z]+) \| [a-z-]+ \| /.test(l))
    .map((l) => {
      const cells = l.split('|').slice(1, -1).map((c) => c.trim());
      return { pkg: cells[0], slug: cells[1], paths: cells.at(-1) };
    });
}

/** Minimal glob matcher for the framework-slugs.md patterns: `**` + `/`, `*`, `?`, `{a,b}`. */
function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (glob.startsWith('**/', i)) { re += '(?:.*/)?'; i += 2; }
    else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') { const end = glob.indexOf('}', i); re += `(?:${glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&')).join('|')})`; i = end; }
    else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

/** The backticked globs framework-slugs.md lists for a slug. */
function slugGlobs(slug) {
  const md = readFileSync(join(REPO, 'skills', 'qf-init', 'references', 'framework-slugs.md'), 'utf8');
  const table = md.slice(md.indexOf('## Test-File Globs Per Slug'));
  const row = table.split('\n').find((l) => l.startsWith(`| \`${slug}\` |`));
  assert.ok(row, `${slug} has a glob row`);
  return [...row.split('|')[2].matchAll(/`([^`]+)`/g)].map((m) => m[1]);
}

/** The `<dir>/<glob>` join the counting commands state (the glob alone for `.`). */
function joinScope(dir, glob) {
  return dir === '.' ? glob : `${dir}/${glob}`;
}

test('qf-init defines Top-level paths as the package directory the globs run from', () => {
  const text = skill('qf-init');
  assert.ok(text.includes('**`Top-level paths`**'), 'qf-init defines the column');
  const def = text.slice(text.indexOf('**`Top-level paths`**'));
  const para = def.slice(0, def.indexOf('\n'));
  assert.ok(para.includes('the directory the slug\'s globs are matched from'), para);
  assert.ok(para.includes('package directory relative to `<project-root>`'), para);
  assert.ok(para.includes('`.` for `(root)`'), para);
  assert.ok(para.includes('`<dir>/<glob>`'), para);
  assert.ok(!para.includes('directories that hold the row\'s tests'), para);
  // Every example row's cell is its package directory, never a test directory or a glob.
  const rows = exampleFrameworkRows(text);
  assert.ok(rows.length >= 3, 'the example Frameworks in use rows');
  for (const r of rows) assert.equal(r.paths, packageDir(r.pkg), `${r.pkg} ${r.slug}: Top-level paths is the package directory`);
  // The detector reports the directory it ran the globs from, not test directories.
  assert.ok(!/top-level test directories/i.test(text), 'the detector no longer reports test directories');
  assert.match(text, /use the `Glob` tool from `<PACKAGE_DIR>`/);
  assert.match(text, /the directory you ran the globs from \(`<PACKAGE_DIR>` relative to `<project-root>`; `\.` for `<project-root>` itself/);
});

test('qf-doctor, qf-update, qf-state and qf-cover join the scope directory with the slug glob', () => {
  // qf-state scopes its live count the same way (AI-052 names it).
  for (const name of ['qf-doctor', 'qf-update', 'qf-cover', 'qf-state']) {
    const text = skill(name);
    assert.ok(text.includes('`<dir>/<glob>`'), `${name} joins as <dir>/<glob>`);
    assert.ok(
      text.includes("If the cell is not the row's package directory (its `Package` path, `.` for `(root)`)"),
      `${name} falls back to the package directory for a legacy cell`,
    );
    assert.ok(!text.includes('the directory part before the first segment containing `*`'), `${name} drops the test-directory legacy rule`);
  }
});

test('Top-level paths keeps an anchored-glob slug (rspec, phpunit) counting', () => {
  // rspec and phpunit globs start at the package root (`spec/`, `tests/`), so the
  // cell must be the package directory: a test directory would join as spec/spec/**.
  const cases = [
    { pkg: '(root)', slug: 'rspec', file: 'spec/models/user_spec.rb', testDir: 'spec' },
    { pkg: 'packages/api', slug: 'phpunit', file: 'packages/api/tests/Unit/UserTest.php', testDir: 'packages/api/tests' },
  ];
  for (const c of cases) {
    const globs = slugGlobs(c.slug);
    assert.ok(globs.every((g) => !g.startsWith('**')), `${c.slug} globs are anchored at the package root`);
    const dir = packageDir(c.pkg);
    assert.ok(globs.some((g) => globToRegExp(joinScope(dir, g)).test(c.file)), `${c.slug} in ${c.pkg} counts ${c.file}`);
    // The old meaning (the test directory) matched nothing: the reviewed failure.
    assert.ok(!globs.some((g) => globToRegExp(joinScope(c.testDir, g)).test(c.file)), `${c.slug}: a test-directory cell misses ${c.file}`);
  }
  // qf-init's examples follow the same rule for a root package and for nested ones.
  const rows = exampleFrameworkRows(skill('qf-init'));
  assert.ok(rows.some((r) => r.pkg === '(root)' && r.paths === '.'), 'a root example row with `.`');
});

test('qf-fix and qf-update point at references/arguments.md', () => {
  for (const name of ['qf-fix', 'qf-update']) {
    const text = skill(name);
    assert.ok(text.includes('`<qualflare-root>/skills/qf-init/references/arguments.md`'), name);
    assert.ok(!text.includes('tie-breaker'), `${name} has no tie-breaker of its own`);
  }
  // qf-run's slug and package rules cite the same file and keep report upload.
  const run = section(skill('qf-run'), '**Interpret `$ARGUMENTS`**', 'If the filtered queue is empty');
  for (const n of ['2', '3']) {
    const rule = run.split('\n').find((l) => l.startsWith(`${n}. `));
    assert.ok(rule.includes('references/arguments.md'), rule);
  }
  assert.ok(run.includes('report-upload mode'), 'qf-run keeps report upload');
});

// /qf-fix 42 reads the failed tests of launch 42 from Qualflare (QF-327).
const launchText = () => readFileSync(join(REPO, 'skills', 'qf-fix', 'references', 'launch.md'), 'utf8');

test('qf-fix takes the launch number out before it filters by slug and path', () => {
  const text = skill('qf-fix');
  const step1 = text.slice(text.indexOf('## Step 1'), text.indexOf('## Step 2'));
  const filter = step1.indexOf('**Filter via `$ARGUMENTS`**');
  const mode = step1.indexOf('**Launch number:**');
  const read = step1.indexOf('**With a launch number,**');
  assert.ok(mode >= 0 && mode < filter, 'the launch number comes out before the shared rules');
  assert.ok(read > filter && read < step1.indexOf('**Locate results:**'), 'and is read before local results are looked for');
  assert.ok(step1.includes('`42 packages/web` and `packages/web 42` mean the same'), 'in any order');
  // A package folder called 42 stays a package.
  assert.ok(step1.includes('is not a `Path` in `## Packages`'));
  assert.match(frontmatter(text)['argument-hint'], /launch-number/);
  assert.match(reference('arguments.md'), /`\/qf-fix` takes a launch number\s+out of the tokens before rule 1/);
});

test('qf-fix never picks a launch itself', () => {
  const text = launchText();
  const ask = text.slice(text.indexOf('## 2.'), text.indexOf('## 3.'));
  assert.match(ask, /Ask even when only one launch has failures, and wait for the answer/);
  assert.match(skill('qf-fix'), /it asks the user which launch in Qualflare to fix/);
});

test('qf-fix checks the identifier before it goes into a qf command', () => {
  const text = launchText();
  const rule = text.indexOf('`^[a-z0-9][a-z0-9_-]{0,62}$` in full');
  assert.ok(rule >= 0, 'the identifier rule is there');
  assert.ok(rule < text.indexOf('qf <identifier>'), 'and comes before the first command');
});

test('qf-fix keeps what a launch returns out of shell commands', () => {
  const text = launchText();
  assert.ok(text.includes('Never put any of it into a shell command.'));
  for (const [, block] of text.matchAll(/```bash\n([\s\S]*?)```/g)) {
    for (const [ph] of block.matchAll(/<[a-z-]+>/g)) assert.ok(['<identifier>', '<launch-number>'].includes(ph), ph);
  }
});

test('qf-fix counts a test as fixed only when the rerun shows that it passed', () => {
  const text = launchText();
  assert.match(text, /A test passes only if the new results show it as passed/);
  assert.match(text, /show the user the list of files you will edit, and why, before the first edit/);
});

// An older qf has no `launch failures`: it prints the help of `launch` and exits 0.
test('qf-fix does not take the help text of an old qf for an empty launch', () => {
  const text = launchText();
  const row = text.split('\n').find((l) => l.startsWith('| `0` and help text'));
  assert.ok(row?.includes('too old'), row);
  assert.ok(text.indexOf(row) < text.indexOf('If `items` is empty'), 'checked before the empty list');
});

test('arguments.md checks the slug column before package paths', () => {
  const text = reference('arguments.md');
  const rules = [...text.matchAll(/^(\d+)\. (.*)$/gm)].map((m) => ({ n: Number(m[1]), text: m[2] }));
  assert.deepEqual(rules.map((r) => r.n), [1, 2, 3, 4]);
  assert.match(rules[0].text, /empty/i);
  assert.match(rules[1].text, /exactly equals a `Slug` in `## Frameworks in use`/);
  assert.match(rules[2].text, /`## Packages`/);
  assert.match(rules[2].text, /`\(root\)`/);
  assert.match(rules[2].text, /second token/);
  assert.match(rules[3].text, /no match/i);
  assert.match(rules[3].text, /slugs/);
  assert.match(rules[3].text, /paths/);
});

// The format `qf login` accepts (qualflare-cli, internal/auth/identifier.go).
const IDENTIFIER_FORMAT = '^[a-z0-9][a-z0-9_-]{0,62}$';

test('qf-run and qf-doctor check the identifier before it goes into a command', () => {
  for (const [name, firstCommand] of [['qf-run', 'qf projects\n'], ['qf-doctor', 'qf projects\n']]) {
    const text = skill(name);
    const rule = text.indexOf(`Every \`Identifier\` in \`## Packages\` must match \`${IDENTIFIER_FORMAT}\``);
    assert.ok(rule >= 0, `${name} states the identifier format`);
    assert.ok(rule < text.indexOf(firstCommand), `${name} checks before the first command that follows`);
    const paragraph = text.slice(rule, text.indexOf('\n', rule));
    assert.ok(paragraph.includes('by reading it'), paragraph);
    assert.ok(paragraph.includes('never put it in a command'), paragraph);
  }
  // qf-init keeps the identifiers it finds, so re-running it is not the fix.
  assert.ok(skill('qf-run').includes('fix it in `.qualflare/test-state.md`'));
});

test('qf-run passes --branch only for a branch name with safe characters', () => {
  const step3 = section(skill('qf-run'), '## Step 3', '## Step 4');
  const rule = step3.indexOf('only letters, digits, `.`, `_`, `/` and `-`');
  assert.ok(rule >= 0, 'Step 3 names the allowed characters');
  assert.ok(rule < step3.indexOf('--branch "<branch>"'), 'the rule comes before the upload command');
  assert.ok(step3.slice(rule, step3.indexOf('\n', rule)).includes('leave `--branch` out'), 'other names are left out');
});
