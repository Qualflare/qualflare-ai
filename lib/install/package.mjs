// Copies the runtime part of the package into a versioned install directory.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { VERSION_RE } from './paths.mjs';

export const RUNTIME_FILES = ['package.json', 'LICENSE', '.claude-plugin/plugin.json', 'skills', 'hooks', 'lib', 'codex', 'opencode', 'bin'];

export function packageVersion(sourceRoot) {
  let version;
  try { ({ version } = JSON.parse(readFileSync(join(sourceRoot, 'package.json'), 'utf8'))); } catch { /* below */ }
  if (typeof version !== 'string' || !VERSION_RE.test(version)) {
    throw new Error(`${join(sourceRoot, 'package.json')} has no valid "version"`);
  }
  return version;
}

/**
 * Copies the RUNTIME_FILES entries that exist (absent ones are skipped), without
 * `*.test.mjs`, into a temporary sibling of `destDir`, then renames it into place,
 * so `destDir` either does not exist or is complete.
 */
export function copyPackage(sourceRoot, destDir) {
  mkdirSync(dirname(destDir), { recursive: true });
  const tmp = `${destDir}.tmp-${process.pid}-${Date.now()}`;
  try {
    for (const entry of RUNTIME_FILES) {
      const from = join(sourceRoot, entry);
      if (!existsSync(from)) continue;
      const to = join(tmp, entry);
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to, { recursive: true, filter: (src) => !src.endsWith('.test.mjs') });
    }
    renameSync(tmp, destDir);
  } catch (err) {
    rmSync(tmp, { recursive: true, force: true });
    throw err;
  }
}

export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

/** `{ "<relative path>": "<sha256>" }` for every regular file under `root`. */
export function hashTree(root) {
  const out = {};
  for (const rel of readdirSync(root, { recursive: true }).sort()) {
    if (lstatSync(join(root, rel)).isFile()) out[rel] = sha256(join(root, rel));
  }
  return out;
}

/**
 * Compares `root` with the hashes recorded when it was installed.
 * @returns {{ modified: string[], missing: string[] }} modified: absolute paths; missing: relative paths
 */
export function checkTree(root, manifest) {
  const modified = [];
  const missing = [];
  for (const [rel, hash] of Object.entries(manifest)) {
    const file = join(root, rel);
    let st;
    try { st = lstatSync(file); } catch { missing.push(rel); continue; }
    if (!st.isFile() || sha256(file) !== hash) modified.push(file);
  }
  return { modified, missing };
}
