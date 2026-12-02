// Install locations and the ownership rule shared by the Codex and OpenCode installers.
import { existsSync, lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

// XDG: a relative value is invalid and must be ignored.
const xdg = (value, fallback) => (value && isAbsolute(value) ? value : fallback);

export function installPaths(env = process.env) {
  const home = env.HOME || homedir();
  const codexHome = env.CODEX_HOME || join(home, '.codex');
  return {
    data: join(xdg(env.XDG_DATA_HOME, join(home, '.local', 'share')), 'qualflare-ai'),
    codexSkills: join(home, '.agents', 'skills'),
    codexHooks: join(codexHome, 'hooks.json'),
    opencodePlugin: join(xdg(env.XDG_CONFIG_HOME, join(home, '.config')), 'opencode', 'plugins', 'qualflare-ai'),
  };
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
