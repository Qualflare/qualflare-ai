// OpenCode registration: one symlink from the plugins directory to the versioned package.
// OpenCode discovers plugin directories under <config>/plugins/ (host-contracts O1), so no
// opencode.jsonc edit is needed.
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, readlinkSync, statSync, unlinkSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { isOwnedLink, lstatOrNull } from './paths.mjs';
import { setLink } from './codex.mjs';

export const OPENCODE_V2_NOTICE = 'Qualflare needs OpenCode 2.x: OpenCode v1 (`opencode-ai@latest` on npm) does not load this plugin, and the installer could not check your version (no working `opencode` on PATH).';
export const OPENCODE_NOTICE = 'Restart OpenCode to load the plugin: quit OpenCode and stop its background service (`opencode serve --service`), which keeps running after the TUI exits.';

const notDirectory = (path) => {
  try { return !statSync(path).isDirectory(); } catch { return false; }
};

/** The first executable `opencode` on `env.PATH`, or null. */
export function findOpencode(env) {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (!dir || !isAbsolute(dir)) continue;
    const bin = join(dir, 'opencode');
    try {
      if (!statSync(bin).isFile()) continue;
      accessSync(bin, constants.X_OK);
      return bin;
    } catch { /* next */ }
  }
  return null;
}

/** "x.y.z" from `opencode --version` text (`opencode v2.4.3`, `1.19.6`), or null. */
export function parseOpencodeVersion(text) {
  return /(?:^|[^\w.])v?(\d+\.\d+\.\d+)(?![\w.]*\d)/i.exec(String(text))?.[1] ?? null;
}

/** `opencode --version` as "x.y.z", or null when it cannot be run or parsed. */
export function opencodeVersion(bin, env) {
  try {
    const out = execFileSync(bin, ['--version'], { env, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] });
    return parseOpencodeVersion(out);
  } catch {
    return null;
  }
}

export function planOpencodeInstall({ paths, root, version, env = {} }) {
  const link = paths.opencodePlugin;
  const conflicts = [];
  // Spec: OpenCode v1 is not silently supported, so a v1 host on PATH stops the install.
  const bin = findOpencode(env);
  const hostVersion = bin ? opencodeVersion(bin, env) : null;
  if (hostVersion && Number(hostVersion.split('.')[0]) < 2) {
    conflicts.push({ path: bin, reason: `is OpenCode ${hostVersion}; OpenCode 2.x required (v1 does not load this plugin). Install OpenCode 2.4.3 or newer, then run the installer again` });
  }
  if (notDirectory(dirname(link))) conflicts.push({ path: dirname(link), reason: 'is not a directory' });
  if (lstatOrNull(link) && !isOwnedLink(link, paths.data)) {
    conflicts.push({ path: link, reason: 'already exists and is not a Qualflare install link; move it away to install' });
  }
  const apply = () => {
    if (!setLink(link, root)) return { changes: [], notices: [] };
    return { changes: [`linked ${link} -> ${root}`], notices: hostVersion ? [OPENCODE_NOTICE] : [OPENCODE_NOTICE, OPENCODE_V2_NOTICE] };
  };
  return { conflicts, apply, record: { version, link } };
}

export function planOpencodeUninstall({ paths, prev }) {
  const apply = () => {
    const link = prev.link ?? paths.opencodePlugin;
    if (!isOwnedLink(link, paths.data)) return { changes: [], notices: [] };
    unlinkSync(link);
    return { changes: [`removed ${link}`], notices: [] };
  };
  return { conflicts: [], apply };
}

export function opencodeStatus({ paths, record, root }) {
  const link = record.link ?? paths.opencodePlugin;
  let target = null;
  try { target = readlinkSync(link); } catch { /* absent */ }
  return { version: record.version, link, ok: isOwnedLink(link, paths.data) && target === root && existsSync(root) };
}
