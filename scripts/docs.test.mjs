// Guards for docs that drifted from the code before (final review I4, M5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MARKETPLACE_HELP } from '../bin/qualflare-ai.mjs';
import { MIN_OPENCODE } from '../lib/install/opencode.mjs';

// The optional host MCP setup, pinned identically in app-ui, qf-docs and the landing page.
const HOST_MCP = {
  'Codex CLI': { host: 'Codex', add: 'codex mcp add qualflare --url https://api.qualflare.com/mcp', signIn: 'codex mcp login qualflare' },
  OpenCode: { host: 'OpenCode', add: 'opencode mcp add qualflare --global --url https://api.qualflare.com/mcp', signIn: 'opencode mcp auth qualflare' },
  omp: { host: 'omp', add: '/mcp add', signIn: '/mcp reauth qualflare' },
};
const ALLOW_CHANGES = 'On the approval page, tick **Allow changes** only if the agent should change data.';
const CONNECTED_APPS = 'Project Settings > AI Harness & MCP > Connected Apps';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(REPO, rel), 'utf8');

test('the CLAUDE.md plugin tree names every runtime module', () => {
  const tree = read('CLAUDE.md');
  for (const dir of ['hooks', 'lib', 'codex', 'opencode', 'omp', 'bin']) {
    for (const f of readdirSync(join(REPO, dir))) {
      if (!f.endsWith('.mjs') || f.endsWith('.test.mjs')) continue;
      assert.ok(tree.includes(f), `CLAUDE.md does not mention ${dir}/${f}`);
    }
  }
});

const section = (readme, heading) => {
  const at = readme.indexOf(heading);
  const end = readme.indexOf('\n## ', at + 1);
  return readme.slice(at, end === -1 ? undefined : end);
};

test('README tested-hosts table: dated rows, hosts in order, something not verified', () => {
  const rows = section(read('README.md'), '## Tested hosts')
    .split('\n').filter((l) => l.startsWith('|')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const [header, , ...body] = rows;
  assert.deepEqual(header, ['Host', 'Version tested', 'Date', 'Not verified yet']);
  assert.deepEqual(body.map((r) => r[0]), ['Claude Code', 'Codex CLI', 'OpenCode', 'omp']);
  for (const row of body) {
    // Every live claim carries the date it was observed.
    assert.match(row[2], /^\d{4}-\d{2}-\d{2}/, row[0]);
    assert.ok(row[3], `${row[0]}: nothing listed as not verified yet`);
  }
});

test('README install sections exist for every host in order', () => {
  const readme = read('README.md');
  // Match whole heading lines, so "### Installing X" is not "## Install".
  const line = (h, from = 0) => readme.indexOf(`\n${h}\n`, from);
  const install = line('## Install');
  const skills = line('## Skills');
  assert.ok(install !== -1, 'no ## Install heading');
  assert.ok(skills !== -1, 'no ## Skills heading');
  let prev = install;
  for (const h of ['### Claude Code', '### Codex CLI', '### OpenCode', '### omp']) {
    const at = line(h, install);
    assert.ok(at > prev, `${h} missing or out of order`);
    assert.ok(at < skills, `${h} is not before ## Skills`);
    prev = at;
  }
});

test('README in-page anchors resolve', () => {
  const readme = read('README.md').replace(/```[\s\S]*?```/g, '');
  const slugs = new Set(
    [...readme.matchAll(/^#{1,6} (.+)$/gm)].map(([, h]) =>
      h.toLowerCase().replace(/[^a-z0-9 -]/g, '').replace(/ /g, '-'),
    ),
  );
  const links = [...readme.matchAll(/\]\(#([^)]+)\)/g)].map(([, a]) => a);
  for (const a of links) assert.ok(slugs.has(a), `#${a} has no matching heading`);
});

test('README marketplace commands match the ones the CLI prints', () => {
  const readme = read('README.md');
  const lines = Object.values(MARKETPLACE_HELP).flat();
  assert.ok(lines.length >= 4);
  for (const l of lines) assert.ok(readme.includes(`\n${l}\n`), `README does not show \`${l}\` on its own line`);
});

test('README has a Platforms section that names Windows', () => {
  const readme = read('README.md');
  const platforms = readme.indexOf('\n## Platforms\n');
  const tested = readme.indexOf('\n## Tested hosts\n');
  assert.ok(platforms !== -1, 'no ## Platforms heading');
  assert.ok(platforms < tested, '## Platforms is not before ## Tested hosts');
  const body = section(readme, '\n## Platforms\n');
  assert.match(body, /Windows/);
  assert.match(body, /macOS and Linux/);
  // Platform support is stated once, in ## Platforms.
  assert.doesNotMatch(section(readme, '\n## Tested hosts\n'), /Windows/);
});

test('.gitattributes forces LF', () => {
  assert.ok(read('.gitattributes').split('\n').includes('* text=auto eol=lf'));
});

const skillFiles = () => readdirSync(join(REPO, 'skills')).map((d) => `skills/${d}/SKILL.md`);

test('no file names the old Connected apps path', () => {
  for (const f of ['README.md', ...skillFiles()]) {
    const text = read(f);
    for (const old of ['Access Tokens › Connected apps', 'Access Tokens > Connected apps']) {
      assert.ok(!text.includes(old), `${f} still names ${old}`);
    }
  }
  for (const f of ['README.md', 'skills/qf-init/SKILL.md']) {
    assert.ok(read(f).includes(CONNECTED_APPS), `${f} does not name ${CONNECTED_APPS}`);
  }
});

test('README does not claim Codex has no plugin install command', () => {
  assert.doesNotMatch(read('README.md'), /no plugin install command/i);
});

const testedRow = (host) => section(read('README.md'), '## Tested hosts')
  .split('\n').map((l) => l.split('|').slice(1, -1).map((c) => c.trim())).find((r) => r[0] === host);

test('README names the Codex plugin marketplace as not verified', () => {
  assert.match(testedRow('Codex CLI')[3], /Codex plugin marketplace/);
});

test('marketplace longDescription names every host and has no slash-prefixed skill names', () => {
  const { longDescription } = JSON.parse(read('.claude-plugin/marketplace.json')).plugins[0];
  for (const host of ['Claude Code', 'Codex', 'OpenCode', 'omp']) assert.ok(longDescription.includes(host), `no ${host}`);
  assert.doesNotMatch(longDescription, /\/qf-/);
});

test('README OpenCode minimum equals MIN_OPENCODE', () => {
  const readme = read('README.md');
  assert.ok(readme.includes(`OpenCode ${MIN_OPENCODE}+`), `README does not say OpenCode ${MIN_OPENCODE}+`);
  const minimums = [...readme.matchAll(/OpenCode \**(\d+\.\d+(?:\.\d+)?|\d+\.x)\**(?:\+| or newer| required)/g)].map(([, v]) => v);
  assert.ok(minimums.length >= 3, `found ${minimums.length} OpenCode minimums`);
  for (const v of minimums) assert.equal(v, MIN_OPENCODE);
  // The installer's own words, quoted in the OpenCode block.
  assert.ok(readme.includes(`"OpenCode ${MIN_OPENCODE} or newer is required"`));
});

const PIN = /#v(\d+\.\d+\.\d+)/g;

test('marketplace.json has no #v<semver> install pin', () => {
  assert.doesNotMatch(read('.claude-plugin/marketplace.json'), PIN);
});

test('every #v<semver> pin in README.md and .claude-plugin/marketplace.json equals the package.json version', () => {
  const { version } = JSON.parse(read('package.json'));
  const pins = (f) => [...read(f).matchAll(PIN)].map(([, v]) => v);
  assert.ok(pins('README.md').length > 0, 'README.md has no #v<semver> pin');
  for (const f of ['README.md', '.claude-plugin/marketplace.json']) {
    for (const v of pins(f)) assert.equal(v, version, `${f} pins #v${v}`);
  }
});

test('package.json is private and has license and repository', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'Apache-2.0');
  assert.match(read('LICENSE'), /^\s*Apache License\s+Version 2\.0,/);
  assert.equal(pkg.repository, 'github:Qualflare/qualflare-ai');
});

test('docs/host-contracts.md row C8 records a URL and a date', () => {
  const doc = read('docs/host-contracts.md');
  const row = doc.split('\n').find((l) => l.startsWith('| C8 |'));
  assert.ok(row, 'no C8 row');
  const url = row.match(/https:\/\/[^\s)|]+/);
  assert.ok(url, 'C8 has no URL');
  assert.match(row, /\d{4}-\d{2}-\d{2}/);
  assert.match(row, /\| (doc|none) \|/);
  assert.match(row, /\| not run \|$/);
  assert.ok(section(doc, '## Sources').includes(url[0]), `Sources does not list ${url[0]}`);
});

test('README MCP bullets equal the pinned host setup', () => {
  const readme = read('README.md');
  for (const [heading, { host, add, signIn }] of Object.entries(HOST_MCP)) {
    const at = readme.indexOf(`\n### ${heading}\n`);
    assert.ok(at !== -1, `no ### ${heading}`);
    const next = readme.slice(at + 1).search(/\n##+ /);
    const block = readme.slice(at, next === -1 ? undefined : at + 1 + next);
    const bullets = block.split('\n').filter((l) => l.startsWith(`- To give ${host} the Qualflare MCP tools as well`));
    assert.equal(bullets.length, 1, `${heading}: expected one MCP bullet`);
    const [bullet] = bullets;
    assert.ok(bullet.includes(`\`${add}\``), `${heading}: no \`${add}\``);
    assert.ok(bullet.includes(`\`${signIn}\``), `${heading}: no \`${signIn}\``);
    assert.ok(bullet.indexOf(add) < bullet.indexOf(signIn), `${heading}: sign-in before add`);
    assert.ok(bullet.endsWith(` ${ALLOW_CHANGES}`), `${heading}: does not end with the Allow changes sentence`);
    assert.doesNotMatch(bullet, /token/i, `${heading}: names a token`);
  }
});

test('README never says Allow writes', () => {
  assert.doesNotMatch(read('README.md'), /Allow writes/i);
});

// CI workflow (AI-060). The workflow itself only runs on the owner's push; these pin its shape.
const CI = '.github/workflows/ci.yml';
/** The workflow's steps, each as the text of its `      - ` block. */
const ciSteps = () => read(CI).split(/\n(?=      - )/).slice(1);
const ciStep = (needle) => {
  const found = ciSteps().filter((s) => s.includes(needle));
  assert.equal(found.length, 1, `expected one ci.yml step with ${needle}, found ${found.length}`);
  return found[0];
};

test('ci.yml sets read-only permissions and a timeout', () => {
  const yml = read(CI);
  assert.match(yml, /^permissions:\n {2}contents: read\n(?! )/m);
  assert.doesNotMatch(yml, /:\s*write\b/);
  assert.match(yml, /^ {4}timeout-minutes: 20$/m);
});

test('ci.yml tests Node 20, 22 and 24', () => {
  const yml = read(CI);
  assert.match(yml, /^ {8}node: \[20, 22, 24\]$/m);
  assert.match(ciStep('actions/setup-node@'), /node-version: \$\{\{ matrix\.node \}\}/);
});

test('ci.yml tests the newest qualflare-cli tag and main, main blocking only the weekly run', () => {
  const yml = read(CI);
  assert.match(yml, /^ {8}qf-ref: \[latest-release, main\]$/m);
  assert.match(yml, /^ {4}continue-on-error: \$\{\{ matrix\.qf-ref == 'main' && github\.event_name != 'schedule' \}\}$/m);
  // The drift reason for the weekly run stays documented.
  assert.match(yml, /Run weekly against\n\s+# qualflare-cli main/);
  assert.match(ciStep('repository: qualflare/qualflare-cli'), /fetch-depth: 0/);
  const tag = ciStep('git describe --tags --abbrev=0');
  assert.match(tag, /if: matrix\.qf-ref == 'latest-release'/);
  assert.match(tag, /git checkout "\$\(git describe --tags --abbrev=0\)"/);
});

test('ci.yml does not run the skill checks twice', () => {
  const yml = read(CI);
  // npm test already runs check-skills.test.mjs.
  assert.ok(read('package.json').includes('"test": "node scripts/run-tests.mjs"'));
  assert.doesNotMatch(yml, /check-skills\.test\.mjs/);
  assert.equal(yml.split('node scripts/check-skills.mjs').length - 1, 1);
});

test('ci.yml runs the qf command check, bash -n and shellcheck', () => {
  const steps = ciSteps();
  const build = steps.findIndex((s) => s.includes('go build -o /usr/local/bin/qf ./cmd/main.go'));
  // Run from the workspace root, so --cli-dir names the sibling checkout.
  const check = ciStep('node qualflare-ai/scripts/check-qf-commands.mjs --bin /usr/local/bin/qf --cli-dir qualflare-cli');
  assert.doesNotMatch(check, /working-directory:/);
  assert.ok(build !== -1 && build < steps.indexOf(check), 'check-qf-commands runs before the CLI is built');
  for (const cmd of ['bash -n scripts/host-probes/run.sh', 'shellcheck -S warning scripts/*.sh scripts/host-probes/run.sh']) {
    assert.match(ciStep(cmd), /working-directory: qualflare-ai/, cmd);
  }
});

test('ci.yml runs check-qf-commands only when the checked-out CLI has --allow-empty', () => {
  const steps = ciSteps();
  const flag = ciStep('id: cliflag');
  assert.ok(flag.includes(`if git -C qualflare-cli grep -q allow-empty -- cmd; then echo has=true >> "$GITHUB_OUTPUT"; fi`));
  assert.doesNotMatch(flag, /working-directory:/);
  const check = ciStep('scripts/check-qf-commands.mjs');
  assert.match(check, /if: steps\.cliflag\.outputs\.has == 'true'/);
  assert.ok(steps.indexOf(flag) < steps.indexOf(check), 'cliflag runs after the checker');
  // The tag checkout happens before the flag is looked for.
  assert.ok(steps.indexOf(ciStep('git describe --tags --abbrev=0')) < steps.indexOf(flag));
});

test('dependabot.yml updates github-actions', () => {
  const yml = read('.github/dependabot.yml');
  assert.match(yml, /^version: 2$/m);
  assert.match(yml, /- package-ecosystem: "github-actions"\n {4}directory: "\/"\n {4}schedule:\n {6}interval: "weekly"/);
});

test('ci.yml pins every action to a commit SHA', () => {
  const uses = [...read(CI).matchAll(/uses: (\S+)/g)].map(([, u]) => u);
  assert.ok(uses.length > 0);
  for (const u of uses) assert.match(u, /@[0-9a-f]{40}$/, u);
});

// Owner decision (final review): runner options are not pinned, and the docs say so.
const RUNNER_OPTION_NOTE = [
  '`/qf-run` and `/qf-fix` pre-approve test runners by program',
  '`qf-cover` pre-approves `git diff` and `git status`',
  'options after the program are not pinned',
  '`go test -exec`',
  '`pytest --basetemp`',
  '`--outputFile`',
  '`git diff --output`',
  'already put code in the tests these commands run',
  'review an unfamiliar repository before you run `/qf-run`',
];

test('README Security section states the accepted runner-option risk', () => {
  const security = section(read('README.md'), '## Security');
  assert.ok(security, 'README has a ## Security section');
  for (const phrase of RUNNER_OPTION_NOTE) assert.ok(security.includes(phrase), `README Security does not say: ${phrase}`);
});

test('CLAUDE.md Permissions bullet states the accepted runner-option risk', () => {
  const bullet = read('CLAUDE.md').split('\n').find((l) => l.startsWith('- **Permissions:**'));
  assert.ok(bullet, 'CLAUDE.md has the Permissions bullet');
  for (const phrase of RUNNER_OPTION_NOTE) assert.ok(bullet.includes(phrase), `CLAUDE.md Permissions does not say: ${phrase}`);
});
