#!/usr/bin/env node
// Shape diff for the host probe kit: compares captured host payloads with
// tests/fixtures/hosts/<host>/*.json by key path AND value type.
//
//   node scripts/host-probes/shape.mjs <host> <fixtures-dir> <captured-dir>
//
// Prints OK / DIFFERENT / NO CAPTURE per fixture (with missing, extra and
// changed-type lines) and exits 1 on any problem. run.sh `diff` calls it.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from '../../lib/main.mjs';

const typeOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

// Entries are `<path>:<type>`: object keys join with `.`, array elements share `[]`.
// The root value itself has no entry.
export function shapePaths(value, prefix = '', out = new Set()) {
  const children = Array.isArray(value) ? value.map((item) => [`${prefix}[]`, item])
    : value && typeof value === 'object' ? Object.entries(value).map(([key, child]) => [prefix ? `${prefix}.${key}` : key, child])
    : [];
  for (const [path, child] of children) {
    out.add(`${path}:${typeOf(child)}`);
    shapePaths(child, path, out);
  }
  return out;
}

function byPath(shape) {
  const paths = new Map();
  for (const entry of shape) {
    const at = entry.lastIndexOf(':');
    const path = entry.slice(0, at);
    if (!paths.has(path)) paths.set(path, new Set());
    paths.get(path).add(entry.slice(at + 1));
  }
  return paths;
}

const under = (path, parent) => path.startsWith(`${parent}.`) || path.startsWith(`${parent}[]`);
const onlyNull = (types) => types.size === 1 && types.has('null');

// A null on either side matches any type on the other, and nothing below that
// path is reported (a null fixture value says nothing about the capture's
// children, and vice versa). Otherwise the type sets must be equal.
export function diffShapes(expected, actual) {
  const want = byPath(expected);
  const got = byPath(actual);
  const nullInCapture = [...got].filter(([path, types]) => want.has(path) && onlyNull(types)).map(([path]) => path);
  const nullInFixture = [...want].filter(([path, types]) => got.has(path) && onlyNull(types)).map(([path]) => path);
  const missing = [...want.keys()].filter((path) => !got.has(path) && !nullInCapture.some((parent) => under(path, parent)));
  const extra = [...got.keys()].filter((path) => !want.has(path) && !nullInFixture.some((parent) => under(path, parent)));
  const changed = [];
  for (const [path, types] of want) {
    const other = got.get(path);
    if (!other) continue;
    const matched = (type, side) => type === 'null' || side.has('null') || side.has(type);
    if ([...types].every((type) => matched(type, other)) && [...other].every((type) => matched(type, types))) continue;
    changed.push(`${path}: ${[...types].sort().join('|')} -> ${[...other].sort().join('|')}`);
  }
  return { missing, extra, changed };
}

// Captured file name prefix for a fixture.
function prefixFor(host, fixture) {
  const base = fixture.replace(/\.json$/, '');
  if (host === 'codex') {
    return { 'session-start': 'SessionStart-', 'post-tool-use-ok': 'PostToolUse-apply_patch-', stop: 'Stop-', 'session-end': 'SessionEnd-' }[base];
  }
  return `${base}-`;
}

export function run(host, fixtures, captured, log = console.log) {
  const files = readdirSync(captured).filter((file) => file.endsWith('.json'));
  let problems = 0;
  for (const fixture of readdirSync(fixtures).filter((file) => file.endsWith('.json')).sort()) {
    const prefix = prefixFor(host, fixture);
    const expected = shapePaths(JSON.parse(readFileSync(join(fixtures, fixture), 'utf8')));
    const matches = prefix ? files.filter((file) => file.startsWith(prefix)) : [];
    if (matches.length === 0) { log(`NO CAPTURE  ${host}/${fixture}`); problems++; continue; }
    for (const file of matches) {
      let actual;
      try { actual = shapePaths(JSON.parse(readFileSync(join(captured, file), 'utf8'))); }
      catch (error) { log(`UNREADABLE  ${file}: ${error.message}`); problems++; continue; }
      const { missing, extra, changed } = diffShapes(expected, actual);
      if (!missing.length && !extra.length && !changed.length) { log(`OK          ${host}/${fixture} <- ${file}`); continue; }
      problems++;
      log(`DIFFERENT   ${host}/${fixture} <- ${file}`);
      if (missing.length) log(`  missing in capture: ${missing.join(', ')}`);
      if (extra.length) log(`  extra in capture:   ${extra.join(', ')}`);
      for (const line of changed) log(`  changed type:       ${line}`);
    }
  }
  if (host === 'codex') {
    const patches = files.filter((file) => file.startsWith('PostToolUse-apply_patch-')).length;
    log(`\nC3: ${patches} apply_patch PostToolUse capture(s). Compare with the number of SUCCESSFUL apply_patch calls you saw.`);
  }
  log(`\nOther captures (not diffed) are in ${captured}. Record results in docs/host-contracts.md.`);
  return problems ? 1 : 0;
}

if (isMain(import.meta.url)) {
  const [host, fixtures, captured] = process.argv.slice(2);
  if (!host || !fixtures || !captured) {
    console.error('usage: node scripts/host-probes/shape.mjs <host> <fixtures-dir> <captured-dir>');
    process.exit(2);
  }
  process.exitCode = run(host, fixtures, captured);
}
