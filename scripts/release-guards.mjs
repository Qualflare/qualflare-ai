// Release guards and the README install-pin bump for scripts/release.sh.
//
//   node scripts/release-guards.mjs check --version=<v> --current=<v> --branch=<b> \
//     --status=<git status --porcelain> --head=<sha> --origin-main=<sha> --tag=<sha or empty>
//     Exits 1 and prints one "Error: ..." line per failed guard.
//   node scripts/release-guards.mjs bump-pins <version> <file>...
//     Rewrites every github:Qualflare/qualflare-ai#v<semver> pin in each file.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { isMain } from '../lib/main.mjs';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const PIN = /(github:Qualflare\/qualflare-ai#v)\d+\.\d+\.\d+/gi;

/** -1, 0 or 1 by numeric segments; both must match SEMVER. */
function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => v.match(SEMVER).slice(1).map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * Every reason the release must not go ahead; empty when it may.
 * @param {{ version: string, current: string, branch: string, clean: boolean, upToDate: boolean, tagExists: boolean }} facts
 * @returns {string[]}
 */
export function checkRelease({ version, current, branch, clean, upToDate, tagExists }) {
  const errors = [];
  if (!SEMVER.test(version)) errors.push(`version ${version} is not semver (x.y.z)`);
  else if (!SEMVER.test(current)) errors.push(`the current version ${current} in package.json is not semver (x.y.z)`);
  else if (compareVersions(version, current) <= 0) errors.push(`version ${version} is not greater than the current version ${current}`);
  if (branch !== 'main') errors.push(`on branch ${branch}; releases are cut from main`);
  if (!clean) errors.push('the working tree has uncommitted or untracked changes; commit or remove them first');
  if (!upToDate) errors.push('HEAD is not origin/main; pull or push main first');
  if (tagExists) errors.push(`tag v${version} already exists`);
  return errors;
}

/** Rewrites every github:Qualflare/qualflare-ai#v<semver> install pin to `version`. */
export function bumpReadmePins(text, version) {
  return text.replace(PIN, (_, prefix) => `${prefix}${version}`);
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === 'check') {
    const { values: v } = parseArgs({
      args: rest,
      options: Object.fromEntries(
        ['version', 'current', 'branch', 'status', 'head', 'origin-main', 'tag'].map((k) => [k, { type: 'string', default: '' }]),
      ),
    });
    const errors = checkRelease({
      version: v.version,
      current: v.current,
      branch: v.branch,
      clean: v.status.trim() === '',
      upToDate: v.head !== '' && v.head === v['origin-main'],
      tagExists: v.tag.trim() !== '',
    });
    for (const e of errors) console.error(`Error: ${e}`);
    return errors.length ? 1 : 0;
  }
  if (cmd === 'bump-pins' && rest.length >= 2) {
    const [version, ...files] = rest;
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      const next = bumpReadmePins(text, version);
      if (next !== text) {
        writeFileSync(f, next);
        console.log(`Bumped install pins in ${f} to v${version}`);
      }
    }
    return 0;
  }
  console.error('Usage: release-guards.mjs check --version=... | bump-pins <version> <file>...');
  return 2;
}

if (isMain(import.meta.url)) process.exit(main(process.argv.slice(2)));
