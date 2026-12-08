#!/usr/bin/env node
// Codex hook adapter: SessionStart context, apply_patch edit tracking, Stop reminder.
// Reminders are passive: never blocks, never exits 2, never sends a prompt.
// No SessionEnd handler (R5): state is kept past the end of a session and pruned by age at
// SessionStart. A subagent's edits (payload with `agent_id`) are recorded under the payload
// `session_id`, never under `agent_id` (R16).
import { nudgeMessage } from '../hooks/classify.mjs';
import { editsFromApplyPatch } from '../lib/edits.mjs';
import { stopHookEnabled } from '../lib/config.mjs';
import { invocation, sessionStartOutput } from '../lib/context.mjs';
import { isMain } from '../lib/main.mjs';
import { defaultStateDir, openStore } from './state.mjs';

/** @returns {object|null} stdout JSON, or null for no output */
export function handle(input, { env = process.env, now = Date.now } = {}) {
  if (!input || typeof input !== 'object') return null;
  const store = () => openStore(defaultStateDir(env), { now });
  const { hook_event_name: event } = input;
  const sid = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
  const cwd = typeof input.cwd === 'string' && input.cwd ? input.cwd : null;
  switch (event) {
    case 'SessionStart':
      if (!cwd) return null;
      store().prune();
      return sessionStartOutput('codex', cwd);
    case 'PostToolUse': {
      if (input.tool_name !== 'apply_patch' || !sid || !cwd) return null;
      const edits = editsFromApplyPatch(input.tool_input?.command, cwd);
      if (edits.length) store().record(sid, edits);
      return null;
    }
    case 'Stop': {
      if (!sid || !cwd || !stopHookEnabled(cwd)) return {};
      const s = store();
      const { edits, lastNudge } = s.read(sid);
      const message = nudgeMessage(edits, invocation('codex', 'qf-cover'));
      if (!message || message === lastNudge) return {};
      s.setLastNudge(sid, message);
      return { systemMessage: message };
    }
    default:
      return null;
  }
}

if (isMain(import.meta.url)) {
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const out = handle(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch {
    // any error: exit 0 with no stdout
  }
}
