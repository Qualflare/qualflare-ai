// Edits from an apply_patch-style patch (Codex apply_patch, OpenCode patch tool).
import { resolve } from 'node:path';

/**
 * @param {string} patch raw patch text
 * @param {string} cwd base for relative paths
 * @returns {Array<{ path: string, trivial: boolean }>}
 */
export function editsFromApplyPatch(patch, cwd) {
  if (typeof patch !== 'string') return [];
  const edits = [];
  let update = null; // { path, added, removed, moved }
  const flush = () => {
    if (update) {
      edits.push({
        path: resolve(cwd, update.path),
        trivial: !update.moved && update.added <= 1 && update.removed <= 1,
      });
    }
    update = null;
  };
  for (const line of patch.split(/\r?\n/)) {
    let m;
    if ((m = /^\*\*\* (Add|Delete) File: (.+)$/.exec(line))) {
      flush();
      edits.push({ path: resolve(cwd, m[2].trim()), trivial: false });
    } else if ((m = /^\*\*\* Update File: (.+)$/.exec(line))) {
      flush();
      update = { path: m[1].trim(), added: 0, removed: 0, moved: false };
    } else if ((m = /^\*\*\* Move to: (.+)$/.exec(line))) {
      if (update) {
        update.moved = true;
        flush();
        edits.push({ path: resolve(cwd, m[1].trim()), trivial: false });
      }
    } else if (line.startsWith('***')) {
      // Begin/End Patch, Environment ID, End of File
    } else if (update) {
      if (line.startsWith('+')) update.added++;
      else if (line.startsWith('-')) update.removed++;
    }
  }
  flush();
  return edits;
}
