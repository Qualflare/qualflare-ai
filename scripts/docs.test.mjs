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
