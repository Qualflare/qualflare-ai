// Edits from host tool calls: apply_patch-style patches (Codex apply_patch,
// OpenCode patch tool) and Claude Code tool_use blocks.
import { resolve } from 'node:path';
import { isTrivialChange } from './trivial.mjs';

const CLAUDE_EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/**
 * Edits from one Claude Code tool_use block. Only `Edit` can be trivial;
 * Write, MultiEdit and NotebookEdit never are.
 * @param {{ name: string, input: any }} block
 * @returns {Array<{ path: string, trivial: boolean }>}
 */
export function editsFromClaudeToolUse(block) {
  if (!CLAUDE_EDIT_TOOLS.has(block?.name)) return [];
  const input = block.input ?? {};
  const path = input.file_path ?? input.path;
  if (typeof path !== 'string' || !path) return [];
  const trivial = block.name === 'Edit' && isTrivialChange({
    oldText: input.old_string,
    newText: input.new_string,
    replaceAll: input.replace_all === true,
  });
  return [{ path, trivial }];
}

/**
 * @param {string} patch raw patch text
 * @param {string} cwd base for relative paths
 * @returns {Array<{ path: string, trivial: boolean }>}
 */
export function editsFromApplyPatch(patch, cwd) {
  if (typeof patch !== 'string') return [];
  const edits = [];
  let update = null; // { path, added: string[], removed: string[], moved }
  const flush = () => {
    if (update) {
      edits.push({
        path: resolve(cwd, update.path),
        trivial: !update.moved && isTrivialChange({
          oldText: update.removed.join('\n'),
          newText: update.added.join('\n'),
        }),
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
      update = { path: m[1].trim(), added: [], removed: [], moved: false };
    } else if ((m = /^\*\*\* Move to: (.+)$/.exec(line))) {
      if (update) {
        update.moved = true;
        flush();
        edits.push({ path: resolve(cwd, m[1].trim()), trivial: false });
      }
    } else if (line.startsWith('***')) {
      // Begin/End Patch, Environment ID, End of File
    } else if (update) {
      if (line.startsWith('+')) update.added.push(line.slice(1));
      else if (line.startsWith('-')) update.removed.push(line.slice(1));
    }
  }
  flush();
  return edits;
}
