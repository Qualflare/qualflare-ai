// Pure helpers for the OpenCode plugin. No host imports, so plain Node can test them.
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { nudgeMessage } from '../hooks/classify.mjs';
import { QUALFLARE_ROOT } from '../lib/context.mjs';
import { editsFromApplyPatch } from '../lib/edits.mjs';
import { body, frontmatter } from '../lib/frontmatter.mjs';
import { isTrivialChange } from '../lib/trivial.mjs';

/** Edits made by a completed write/edit/patch tool call; [] for anything else. Never throws. */
export function editsFromToolEvent(event, dir) {
  try {
    if (!event || event.status !== 'completed') return [];
    const input = event.input;
    if (!input || typeof input !== 'object') return [];
    switch (event.tool) {
      case 'write':
        return typeof input.path === 'string' ? [{ path: resolve(dir, input.path), trivial: false }] : [];
      case 'edit':
        return typeof input.path === 'string'
          ? [{
              path: resolve(dir, input.path),
              trivial: isTrivialChange({ oldText: input.oldString, newText: input.newString, replaceAll: input.replaceAll === true }),
            }]
          : [];
      case 'patch':
        return editsFromApplyPatch(input.patchText, dir);
      default:
        return [];
    }
  } catch {
    return [];
  }
}

export class SessionEdits {
  #sessions = new Map(); // insertion order = recency
  #maxSessions;
  #maxEdits;

  constructor({ maxSessions = 200, maxEdits = 500 } = {}) {
    this.#maxSessions = maxSessions;
    this.#maxEdits = maxEdits;
  }

  #touch(sessionID) {
    const state = this.#sessions.get(sessionID) ?? { edits: [], lastNudge: null };
    this.#sessions.delete(sessionID);
    this.#sessions.set(sessionID, state);
    while (this.#sessions.size > this.#maxSessions) this.#sessions.delete(this.#sessions.keys().next().value);
    return state;
  }

  record(sessionID, edits) {
    if (!edits?.length) return;
    const state = this.#touch(sessionID);
    state.edits.push(...edits);
    if (state.edits.length > this.#maxEdits) state.edits.splice(0, state.edits.length - this.#maxEdits);
  }

  reminder(sessionID, invoke) {
    const state = this.#sessions.get(sessionID);
    if (!state || !state.edits.length) return '';
    this.#touch(sessionID);
    const message = nudgeMessage(state.edits, invoke);
    if (!message || message === state.lastNudge) return '';
    state.lastNudge = message;
    return message;
  }

  forget(sessionID) {
    this.#sessions.delete(sessionID);
  }
}

export function loadSkills(root = QUALFLARE_ROOT) {
  const ids = readdirSync(resolve(root, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  const skills = [];
  for (const id of ids) {
    const path = resolve(root, 'skills', id, 'SKILL.md');
    let text;
    try { text = readFileSync(path, 'utf8'); } catch { continue; }
    const fm = frontmatter(text);
    // Folded `>` descriptions end with the newline YAML's clip chomping keeps; the picker wants one line.
    skills.push({ id, name: fm.name || id, description: (fm.description ?? '').trim(), path, content: body(text) });
  }
  return skills;
}

export function registerSkills(editor, skills) {
  for (const skill of skills) editor.add(skill);
}
