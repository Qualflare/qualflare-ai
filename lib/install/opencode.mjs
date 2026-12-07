// OpenCode registration: one symlink from the plugins directory to the versioned package.
// OpenCode discovers plugin directories under <config>/plugins/ (host-contracts O1), so no
// opencode.jsonc edit is needed.
import { execFileSync } from 'node:child_process';
import { accessSync, constants, existsSync, readlinkSync, statSync, unlinkSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { blockedDir, isOwnedLink, lstatOrNull } from './paths.mjs';
import { setLink } from './codex.mjs';

/** The oldest OpenCode whose plugin APIs were verified (docs/host-contracts.md, README). */
export const MIN_OPENCODE = '2.4.3';

/** True when dotted numeric `version` is `min` or newer, compared segment by segment as numbers. */
export function atLeast(version, min) {
  const a = version.split('.').map(Number);
  const b = min.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d > 0;
  }
  return true;
}

export const OPENCODE_V2_NOTICE = `Qualflare needs OpenCode ${MIN_OPENCODE} or newer: `
  + 'OpenCode v1 (`opencode-ai@latest` on npm) does not load this plugin, and the installer could not check your version (no working `opencode` on PATH).';
export const OPENCODE_NOTICE = 'Restart OpenCode to load the plugin: quit OpenCode and stop its background service (`opencode serve --service`), which keeps running after the TUI exits.';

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
  // Spec: an OpenCode older than MIN_OPENCODE on PATH stops the install (v1 does not load
  // this plugin; 2.x before MIN_OPENCODE is unverified).
  const bin = findOpencode(env);
  const hostVersion = bin ? opencodeVersion(bin, env) : null;
  if (hostVersion && !atLeast(hostVersion, MIN_OPENCODE)) {
    conflicts.push({ path: bin, reason: `is OpenCode ${hostVersion}; OpenCode ${MIN_OPENCODE} or newer is required (v1 does not load this plugin, and older 2.x versions are not verified). Install OpenCode ${MIN_OPENCODE} or newer, then run the installer again` });
  }
  const blocked = blockedDir(dirname(link));
  if (blocked) conflicts.push(blocked);
  if (lstatOrNull(link) && !isOwnedLink(link, paths.data)) {
    conflicts.push({ path: link, reason: 'already exists and is not a Qualflare install link; move it away to install' });
  }
  const apply = (now, step = () => {}) => {
    step('links');
    if (!setLink(link, root)) return { changes: [], notices: [] };
    return { changes: [`linked ${link} -> ${root}`], notices: hostVersion ? [OPENCODE_NOTICE] : [OPENCODE_NOTICE, OPENCODE_V2_NOTICE] };
  };
  return { conflicts, apply, record: { version, link } };
}

export function planOpencodeUninstall({ paths, prev }) {
  const apply = (now, step = () => {}) => {
    step('links');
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
