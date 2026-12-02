// Copies the runtime part of the package into a versioned install directory.
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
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
