#!/usr/bin/env node
// check-qf-commands.mjs — checks the qf commands, flags and output markers the
// skills rely on against the qf CLI itself (AI-048, D9). Today they match the
// CLI only by hand; a renamed flag or stderr line would leave skills telling
// users the old form while every other check stays green.
//
//   node scripts/check-qf-commands.mjs --bin qf [--cli-dir <qualflare-cli>] [--root <plugin>]
//
// For every `qf ...` invocation in skill code (fenced blocks and inline code)
// it runs `qf <cmd> --help` for a root command, or `qf x <sub> --help` for an
// identifier-scoped one (`x` is a throwaway identifier that QF_TOKEN registers),
// and fails when the subcommand is unknown or a flag is not in the help's flag
// list. It also fails when a stderr marker the skills parse is missing from the
// CLI's Go source, or when qf-init's reserved-identifier list differs from the
// CLI's. --help calls no API; the run uses a dummy QF_TOKEN and a temporary
// HOME, so it never reads the user's saved sign-ins.
//
// --cli-dir defaults to QF_CLI_DIR, else the qualflare-cli sibling of this
// checkout's main repository (the same resolution as check-slugs.sh).

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../lib/main.mjs';
import { pluginFiles } from './check-skills.mjs';

// Lines the skills match in qf's output. `Error: no identifier` is printed as
// `Error: %v` around a message that starts `no identifier`, so the source holds
// only the message (ledger P18).
export const MARKERS = [': invalid - ', 'No projects configured', 'no identifier'];

const OPERATORS = new Set(['|', '||', '&&', ';', '&', '(', ')', '$(']);
const REDIRECT = /^\d*(?:>>?|<)(?:&\d+)?$/;
const ENV_ASSIGNMENT = /^[A-Za-z_]\w*=/;
const COMMAND_WORD = /^[a-z][a-z0-9-]*$/;
const PLACEHOLDER = /^(?:<[^>]*>|\$\{[^}]*\}|\$\w+)$/;

/** Shell-ish tokens of one code line: { text, quoted } and operator tokens. */
function tokenize(code) {
  const tokens = [];
  let cur = null;
  const flush = () => {
    if (cur) tokens.push(cur);
    cur = null;
  };
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    if (ch === '"' || ch === "'") {
      const end = code.indexOf(ch, i + 1);
      const stop = end < 0 ? code.length : end;
      cur ??= { text: '', quoted: false };
      cur.text += code.slice(i + 1, stop);
      cur.quoted = true;
      i = stop;
      continue;
    }
    if (ch === '#' && !cur) {
      // A comment runs to the end of the line.
      break;
    }
    const two = code.slice(i, i + 2);
    if (!cur && ['||', '&&', '$('].includes(two)) {
      tokens.push({ text: two, op: true });
      i++;
      continue;
    }
    if ('|;&()'.includes(ch) && !(ch === '&' && cur && /\d*>$/.test(cur.text))) {
      flush();
      tokens.push({ text: ch, op: true });
      continue;
    }
    cur ??= { text: '', quoted: false };
    cur.text += ch;
  }
  flush();
  return tokens;
}

/** The flag a token names (`--days=7` → `--days`, `[--force]` → `--force`), or null. */
function flagOf(token) {
  if (token.quoted) return null;
  const m = /^\[?(--?[A-Za-z][\w-]*)/.exec(token.text);
  return m ? m[1] : null;
}

/** Every qf command in one line of code, as { args, flags }. */
function invocationsIn(code) {
  const out = [];
  const tokens = tokenize(code);
  let atStart = true;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.op) {
      atStart = true;
      continue;
    }
    if (atStart && !t.quoted && ENV_ASSIGNMENT.test(t.text)) continue;
    if (atStart && !t.quoted && t.text === 'qf') {
      const inv = { args: [], flags: [] };
      for (i++; i < tokens.length && !tokens[i].op; i++) {
        const tok = tokens[i];
        if (!tok.quoted && REDIRECT.test(tok.text)) {
          i++; // the redirect target
          continue;
        }
        const flag = flagOf(tok);
        if (flag) inv.flags.push(flag);
        else inv.args.push(tok.text);
      }
      i--;
      out.push(inv);
    }
    atStart = false;
  }
  return out;
}

/**
 * Every qf invocation in skill markdown: in fenced blocks (also inside a
 * blockquote, with `\` continuations joined) and in inline code spans. Flags
 * inside quotes and comments are ignored; placeholders and identifiers are args.
 * @returns {Array<{ args: string[], flags: string[], line: number }>}
 */
export function extractQfInvocations(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  let fence = null;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n].replace(/^\s*(?:>\s?)*/, '');
    const marker = /^\s*(`{3,}|~{3,})/.exec(line);
    if (marker && (!fence || marker[1].startsWith(fence))) {
      fence = fence ? null : marker[1];
      continue;
    }
    if (fence) {
      const start = n;
      let code = line;
      while (code.endsWith('\\') && n + 1 < lines.length) {
        n++;
        code = code.slice(0, -1) + ' ' + lines[n].replace(/^\s*(?:>\s?)*/, '');
      }
      for (const inv of invocationsIn(code)) out.push({ ...inv, line: start + 1 });
      continue;
    }
    for (const m of line.matchAll(/`([^`]+)`/g)) {
      for (const inv of invocationsIn(m[1])) out.push({ ...inv, line: n + 1 });
    }
  }
  return out;
}

/** The non-test Go files under dir. */
function goSources(dir) {
  const skip = new Set(['.git', 'vendor', 'node_modules']);
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((rel) => rel.endsWith('.go') && !rel.endsWith('_test.go') && !rel.split(sep).some((s) => skip.has(s)))
    .map((rel) => readFileSync(join(dir, rel), 'utf8'));
}

/** The markers no non-test Go file under cliDir contains. */
export function markersMissing(cliDir, markers = MARKERS) {
  const sources = goSources(cliDir);
  return markers.filter((m) => !sources.some((s) => s.includes(m)));
}

/** The CLI's reserved identifiers: the keys of `var reservedNames = map[string]struct{}{...}`. */
export function reservedNames(cliDir) {
  for (const src of goSources(cliDir)) {
    const m = /\breservedNames\s*=\s*map\[string\]struct\{\}\{([\s\S]*?)\n\}/.exec(src);
    if (m) return [...m[1].matchAll(/"([^"]+)"\s*:/g)].map((k) => k[1]);
  }
  return [];
}

/**
 * Compares the reserved names in qf-init's "CLI-reserved name" sentence with
 * the CLI's, as sets. Throws when the skill text has no such sentence.
 * @returns {{ missing: string[], extra: string[] }} missing: in the CLI only; extra: in the skill only
 */
export function compareReservedNames(skillText, cliNames) {
  const start = skillText.indexOf('CLI-reserved name');
  if (start < 0) throw new Error('qf-init has no "CLI-reserved name" sentence');
  const end = skillText.indexOf('prepend', start);
  const sentence = skillText.slice(start, end < 0 ? skillText.indexOf('\n', start) : end);
  const skill = new Set([...sentence.matchAll(/`([^`]+)`/g)].map((m) => m[1]));
  const cli = new Set(cliNames);
  return {
    missing: [...cli].filter((n) => !skill.has(n)),
    extra: [...skill].filter((n) => !cli.has(n)),
  };
}

/** The flags a `--help` text defines (`-s, --short`, `--days int`). */
function helpFlags(help) {
  const flags = new Set();
  for (const m of help.matchAll(/^\s+(?:(-[A-Za-z]),\s+)?(--[\w-]+)/gm)) {
    if (m[1]) flags.add(m[1]);
    flags.add(m[2]);
  }
  return flags;
}

/** QF_CLI_DIR, else the qualflare-cli sibling of this checkout's main repository. */
export function defaultCliDir(repoRoot, env = process.env) {
  if (env.QF_CLI_DIR) return env.QF_CLI_DIR;
  let main = repoRoot;
  try {
    const common = execFileSync('git', ['-C', repoRoot, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    main = dirname(isAbsolute(common) ? common : join(repoRoot, common));
  } catch {
    // Not a git checkout: repoRoot is the qualflare-ai root.
  }
  return join(main, '..', 'qualflare-cli');
}

/** Runs the CLI-mode checks and returns problem lines. */
export function checkAgainstCli({ bin, cliDir, root }) {
  const problems = [];
  const home = mkdtempSync(join(tmpdir(), 'qf-check-commands-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('QF_')));
  Object.assign(env, { HOME: home, XDG_CONFIG_HOME: join(home, '.config'), QF_TOKEN: 'qf-check-commands-dummy' });
  const helpCache = new Map();
  const help = (args) => {
    const key = args.join(' ');
    if (!helpCache.has(key)) {
      const r = spawnSync(bin, [...args, '--help'], { env, encoding: 'utf8', timeout: 15000 });
      if (r.error) throw new Error(`cannot run ${bin}: ${r.error.message}`);
      helpCache.set(key, r.status === 0 ? r.stdout : null);
    }
    return helpCache.get(key);
  };
  try {
    for (const f of pluginFiles(root).filter((f) => f.rel.split(sep)[0] === 'skills')) {
      for (const inv of extractQfInvocations(f.text)) {
        const [first, second] = inv.args;
        // The candidate help commands, most specific first.
        let candidates;
        if (first && PLACEHOLDER.test(first)) {
          if (!second || !COMMAND_WORD.test(second)) continue;
          candidates = [['x', second]];
        } else {
          if (!first || !COMMAND_WORD.test(first)) continue; // `qf 1.2.3`, a bare `qf ` prefix
          candidates = [[first], ...(second && COMMAND_WORD.test(second) ? [['x', second]] : []), ['x', first]];
        }
        const label = `qf ${inv.args.slice(0, 2).join(' ')}`;
        const found = candidates.find((c) => help(c) !== null);
        if (!found) {
          problems.push(`${f.rel}:${inv.line}: ${label}: no such qf command (\`qf ${candidates[0].join(' ')} --help\` failed)`);
          continue;
        }
        const known = helpFlags(help(found));
        for (const flag of inv.flags) {
          if (!known.has(flag)) problems.push(`${f.rel}:${inv.line}: ${label}: flag ${flag} is not in \`qf ${found.join(' ')} --help\``);
        }
      }
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  for (const m of markersMissing(cliDir)) problems.push(`${cliDir}: the CLI's Go source no longer contains the marker "${m}" that skills parse`);
  const cliNames = reservedNames(cliDir);
  if (!cliNames.length) problems.push(`${cliDir}: no reservedNames map found in the CLI's Go source`);
  else {
    const initRel = join('skills', 'qf-init', 'SKILL.md');
    const { missing, extra } = compareReservedNames(readFileSync(join(root, initRel), 'utf8'), cliNames);
    if (missing.length) problems.push(`${initRel}: CLI-reserved names missing from qf-init: ${missing.join(', ')}`);
    if (extra.length) problems.push(`${initRel}: names qf-init lists that the CLI does not reserve: ${extra.join(', ')}`);
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (name, fallback) => {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
  };
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const root = resolve(opt('--root', repo));
  const cliDir = resolve(opt('--cli-dir', defaultCliDir(repo)));
  const bin = opt('--bin', 'qf');
  if (!existsSync(cliDir)) {
    console.error(`ERROR: qualflare-cli checkout not found at ${cliDir} (pass --cli-dir or set QF_CLI_DIR)`);
    process.exit(1);
  }
  let problems;
  try {
    problems = checkAgainstCli({ bin, cliDir, root });
  } catch (err) {
    console.error(`ERROR: ${err.message}`);
    process.exit(1);
  }
  for (const p of problems) console.error(p);
  if (problems.length) {
    console.error(`\n${problems.length} problem(s)`);
    process.exit(1);
  }
  console.log('✅ check-qf-commands: every qf command, flag, parsed marker and reserved name matches the CLI');
}
