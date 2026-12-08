// Pure helpers for the omp extension (omp/qualflare.mjs), kept separate so
// `node --test` can cover them without omp.
import { resolve } from 'node:path';
import { editsFromApplyPatch } from '../lib/edits.mjs';
import { isTrivialChange } from '../lib/trivial.mjs';

// The line itself, not prose that mentions it (an instructions file may quote the phrase).
const MARKER = /^Qualflare context: \{/m;

/**
 * The system prompt with the Qualflare context line added: as a new block for
 * an array prompt, after a blank line for a string. Returned unchanged when
 * it already carries a `Qualflare context:` line, so a second copy of the
 * extension does not add a second line.
 * @param {string | string[]} systemPrompt
 * @param {string} line
 */
export function withContext(systemPrompt, line) {
  if (Array.isArray(systemPrompt)) {
    return systemPrompt.some(b => typeof b === 'string' && MARKER.test(b)) ? systemPrompt : [...systemPrompt, line];
  }
  const text = typeof systemPrompt === 'string' ? systemPrompt : '';
  return MARKER.test(text) ? systemPrompt : text ? `${text}\n\n${line}` : line;
}

// omp 19.4.8 writes `[PATH#TAG]` with four hex digits (a longer tag is
// accepted too) and also accepts a tagless `[PATH]`.
const HEADER = /^\[(?:(.+)#[0-9A-Fa-f]{4,}|([^#\]]+))\]\s*$/;

/**
 * Files an omp `edit` call touches, from its hashline patch: each file starts
 * with a header. omp 19.4.8 writes `[PATH#TAG]` and also accepts a tagless
 * `[PATH]`. An edit is trivial under the shared rule
 * (lib/trivial.mjs) applied to its added lines, the old text being unknown,
 * and when it removes or renames nothing.
 * @param {string} input
 * @returns {Array<{ path: string, trivial: boolean }>}
 */
export function editsFromPatch(input) {
  if (typeof input !== 'string') return [];
  const files = [];
  let cur = null;
  for (const line of input.split('\n')) {
    const h = HEADER.exec(line);
    if (h) {
      cur = { path: (h[1] ?? h[2]).trim(), added: [], structural: false };
      files.push(cur);
    } else if (cur) {
      if (line.startsWith('+')) cur.added.push(line.slice(1));
      else if (/^(CUT|REM|MV)\b/.test(line) || /^PUT .*@/.test(line)) cur.structural = true;
    }
  }
  return files.map(f => ({
    path: f.path,
    trivial: !f.structural && isTrivialChange({ oldText: null, newText: f.added.join('\n') }),
  }));
}

// The old/new text pairs an edit call may carry (omp's replace mode sends
// `old_string`/`new_string`).
const TEXT_PAIRS = [['old_text', 'new_text'], ['oldText', 'newText'], ['old_string', 'new_string'], ['oldString', 'newString']];

const isPath = (p) => typeof p === 'string' && p !== '';

/** Trivial only when the call carries both the old and the new text. */
function replaceTrivial(args) {
  for (const [oldKey, newKey] of TEXT_PAIRS) {
    if (typeof args[oldKey] === 'string' && typeof args[newKey] === 'string') {
      return isTrivialChange({
        oldText: args[oldKey],
        newText: args[newKey],
        replaceAll: args.replace_all === true || args.replaceAll === true,
      });
    }
  }
  return false;
}

/**
 * Files one omp `edit` call touches, in any edit mode: an `input` patch
 * (apply_patch, or hashline `[PATH#TAG]` or `[PATH]` sections), a `path`/`file_path`
 * (replace and patch modes), and each `edits[]` entry's `path` or `rename`.
 * @returns {Array<{ path: string, trivial: boolean }>} paths as written
 */
function filesFromEdit(args, cwd) {
  const edits = [];
  if (typeof args.input === 'string') {
    edits.push(...(args.input.trimStart().startsWith('*** Begin Patch')
      ? editsFromApplyPatch(args.input, cwd)
      : editsFromPatch(args.input)));
  }
  const path = isPath(args.path) ? args.path : isPath(args.file_path) ? args.file_path : null;
  if (path) edits.push({ path, trivial: replaceTrivial(args) });
  for (const entry of Array.isArray(args.edits) ? args.edits : []) {
    if (isPath(entry?.path)) edits.push({ path: entry.path, trivial: replaceTrivial(entry) });
    // omp's patch mode renames the top-level path to `rename`.
    if (isPath(entry?.rename)) edits.push({ path: entry.rename, trivial: false });
  }
  return edits;
}

/** Files one tool call changes; `null` for a tool that changes no file. */
function filesFromCall(name, args, cwd) {
  if (name === 'write') return isPath(args.path) ? [{ path: args.path, trivial: false }] : [];
  if (name === 'edit') return filesFromEdit(args, cwd);
  if (name === 'ast_edit') {
    const paths = Array.isArray(args.paths) ? args.paths : [args.path];
    return paths.filter(isPath).map(path => ({ path, trivial: false }));
  }
  return null;
}

/** Every tool call in the assistant messages, as `{ name, args }`. */
function* toolCalls(messages) {
  for (const m of Array.isArray(messages) ? messages : []) {
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part?.type === 'toolCall') yield { name: part.name, args: part.arguments ?? {} };
    }
  }
}

/**
 * Every file edit in an omp session's messages: `write` and `ast_edit` (never
 * trivial) and `edit` tool calls in assistant messages, in every edit mode.
 * Paths are resolved against `cwd`. Edits a `task` subagent makes are not in
 * these messages.
 * @param {Array<any>} messages
 * @param {string} [cwd] the session's working directory
 * @returns {Array<{ path: string, trivial: boolean }>}
 */
export function editsFromMessages(messages, cwd = process.cwd()) {
  const edits = [];
  for (const { name, args } of toolCalls(messages)) {
    for (const e of filesFromCall(name, args, cwd) ?? []) edits.push({ path: resolve(cwd, e.path), trivial: e.trivial });
  }
  return edits;
}

/**
 * How many `edit` or `ast_edit` calls yielded no file: a format this
 * extension cannot read, so the reminder may miss those changes.
 * @param {Array<any>} messages
 */
export function unreadableEditCalls(messages) {
  let count = 0;
  for (const { name, args } of toolCalls(messages)) {
    if ((name === 'edit' || name === 'ast_edit') && filesFromCall(name, args, process.cwd()).length === 0) count++;
  }
  return count;
}
