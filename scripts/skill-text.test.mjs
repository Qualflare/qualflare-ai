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

test('no skill pre-approves a Bash pattern its body does not run', () => {
  assert.deepEqual(violations(checkSkillPermissions, ['permission-unused'], SKILLS), []);
});

test('qf-cover, qf-state and qf-update pass the permission lints', () => {
  const ids = ['permission-wildcard', 'permission-unused', 'npx-install'];
  assert.deepEqual(violations(checkSkillPermissions, ids, ['qf-cover', 'qf-state', 'qf-update']), []);
});
