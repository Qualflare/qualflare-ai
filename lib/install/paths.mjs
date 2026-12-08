// Install locations and the ownership rule shared by the Codex and OpenCode installers.
import { accessSync, constants, existsSync, lstatSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

// XDG: a relative value is invalid and must be ignored.
const xdg = (value, fallback) => (value && isAbsolute(value) ? value : fallback);

// HOME and CODEX_HOME: a relative value is an error (R7), since it would write under the
// current directory and record paths a later run from elsewhere cannot find.
const absolute = (name, value) => {
  if (!isAbsolute(value)) throw new Error(`${name} must be an absolute path (got "${value}")`);
  return value;
};

export function installPaths(env = process.env) {
  const home = env.HOME ? absolute('HOME', env.HOME) : homedir();
  const codexHome = env.CODEX_HOME ? absolute('CODEX_HOME', env.CODEX_HOME) : join(home, '.codex');
  return {
    data: join(xdg(env.XDG_DATA_HOME, join(home, '.local', 'share')), 'qualflare-ai'),
    codexSkills: join(home, '.agents', 'skills'),
    codexHooks: join(codexHome, 'hooks.json'),
    opencodePlugin: join(xdg(env.XDG_CONFIG_HOME, join(home, '.config')), 'opencode', 'plugins', 'qualflare-ai'),
  };
}

/**
 * Whether the installer can create `path` (a directory) and write inside it: checks the
 * nearest existing ancestor (or `path` itself). Planning runs this so a blocked location is a
 * conflict before the first write, not an error after the package was copied.
 * @returns {{ path: string, reason: string } | null} the conflict for the blocking ancestor
 */
export function blockedDir(path) {
  let dir = resolve(path);
  while (!lstatOrNull(dir)) {
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  let isDir = false;
  try { isDir = statSync(dir).isDirectory(); } catch { /* a dangling or looping link */ }
  if (!isDir) return { path: dir, reason: 'is not a directory' };
  try {
    accessSync(dir, constants.W_OK | constants.X_OK);
  } catch {
    return { path: dir, reason: 'is not writable; fix its permissions and run the installer again' };
  }
  return null;
}

export const VERSION_RE = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;

const within = (parent, child) => {
  const rel = relative(parent, child);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
};

/** `lstat` or null when the path does not exist. */
export function lstatOrNull(path) {
  try { return lstatSync(path); } catch { return null; }
}

/**
 * A path is ours iff it is a symlink whose realpath lies inside `<data>/`. A dangling
 * link (its version directory deleted by hand) counts when its target lies inside `<data>/`.
 */
export function isOwnedLink(path, data) {
  const st = lstatOrNull(path);
  if (!st?.isSymbolicLink()) return false;
  const roots = [resolve(data)];
  if (existsSync(data)) roots.push(realpathSync(data));
  let target;
  try { target = realpathSync(path); } catch { target = resolve(dirname(path), readlinkSync(path)); }
  return roots.some((root) => within(root, target));
}
