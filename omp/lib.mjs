// Pure helpers for the omp extension (omp/qualflare.mjs), kept separate so
// `node --test` can cover them without omp.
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

const HEADER = /^\[(.+)#[0-9A-Fa-f]{4}\]\s*$/;

/**
 * Files an omp `edit` call touches, from its hashline patch: each file starts
 * with a `[PATH#TAG]` header. An edit is trivial under the shared rule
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
      cur = { path: h[1].trim(), added: [], structural: false };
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

/**
 * Every file edit in an omp session's messages: `write` (never trivial) and
 * `edit` tool calls in assistant messages.
 * @param {Array<any>} messages
 */
export function editsFromMessages(messages) {
  const edits = [];
  for (const m of messages ?? []) {
    if (m?.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part?.type !== 'toolCall') continue;
      const args = part.arguments ?? {};
      if (part.name === 'write' && typeof args.path === 'string') {
        edits.push({ path: args.path, trivial: false });
      } else if (part.name === 'edit') {
        edits.push(...editsFromPatch(args.input));
      }
    }
  }
  return edits;
}
