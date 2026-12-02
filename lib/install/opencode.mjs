// OpenCode registration: one symlink from the plugins directory to the versioned package.
// OpenCode discovers plugin directories under <config>/plugins/ (host-contracts O1), so no
// opencode.jsonc edit is needed.
import { existsSync, readlinkSync, statSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { isOwnedLink, lstatOrNull } from './paths.mjs';
import { setLink } from './codex.mjs';

export const OPENCODE_NOTICE = 'Restart OpenCode to load the plugin: quit OpenCode and stop its background service (`opencode serve --service`), which keeps running after the TUI exits.';

const notDirectory = (path) => {
  try { return !statSync(path).isDirectory(); } catch { return false; }
};

export function planOpencodeInstall({ paths, root, version }) {
  const link = paths.opencodePlugin;
  const conflicts = [];
  if (notDirectory(dirname(link))) conflicts.push({ path: dirname(link), reason: 'is not a directory' });
  if (lstatOrNull(link) && !isOwnedLink(link, paths.data)) {
    conflicts.push({ path: link, reason: 'already exists and is not a Qualflare install link; move it away to install' });
  }
  const apply = () => {
    if (!setLink(link, root)) return { changes: [], notices: [] };
    return { changes: [`linked ${link} -> ${root}`], notices: [OPENCODE_NOTICE] };
  };
  return { conflicts, apply, record: { version, link } };
}

export function planOpencodeUninstall({ paths, prev }) {
  const apply = () => {
    const link = prev.link ?? paths.opencodePlugin;
    if (!isOwnedLink(link, paths.data)) return { changes: [] };
    unlinkSync(link);
    return { changes: [`removed ${link}`] };
  };
  return { conflicts: [], apply };
}

export function opencodeStatus({ paths, record, root }) {
  const link = record.link ?? paths.opencodePlugin;
  let target = null;
  try { target = readlinkSync(link); } catch { /* absent */ }
  return { version: record.version, link, ok: isOwnedLink(link, paths.data) && target === root && existsSync(root) };
}
