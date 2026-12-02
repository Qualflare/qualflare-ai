#!/usr/bin/env node
// Codex hook adapter: SessionStart context, apply_patch edit tracking, Stop reminder.
// Reminders are passive: never blocks, never exits 2, never sends a prompt.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nudgeMessage } from '../hooks/classify.mjs';
import { editsFromApplyPatch } from '../lib/edits.mjs';
import { invocation, resolveProjectRoot, sessionStartOutput } from '../lib/context.mjs';
import { defaultStateDir, openStore } from './state.mjs';

function stopHookEnabled(cwd) {
  try {
    const config = JSON.parse(readFileSync(resolve(resolveProjectRoot(cwd).projectRoot, '.qualflare', 'config.json'), 'utf8'));
    return config?.stopHookEnabled === true;
  } catch {
    return false;
  }
}

/** @returns {object|null} stdout JSON, or null for no output */
export function handle(input, { env = process.env, now = Date.now } = {}) {
  if (!input || typeof input !== 'object') return null;
  const store = () => openStore(defaultStateDir(env), { now });
  const { hook_event_name: event, session_id: sid, cwd } = input;
  switch (event) {
    case 'SessionStart':
      store().prune();
      return sessionStartOutput('codex', cwd);
    case 'PostToolUse':
      if (input.tool_name !== 'apply_patch' || !sid) return null;
      store().record(sid, editsFromApplyPatch(input.tool_input?.command, cwd));
      return null;
    case 'Stop': {
      if (!sid || !cwd || !stopHookEnabled(cwd)) return {};
      const s = store();
      const { edits, lastNudge } = s.read(sid);
      const message = nudgeMessage(edits, invocation('codex', 'qf-cover'));
      if (!message || message === lastNudge) return {};
      s.setLastNudge(sid, message);
      return { systemMessage: message };
    }
    case 'SessionEnd':
      if (sid) store().remove(sid);
      return null;
    default:
      return null;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    const out = handle(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch {
    // any error: exit 0 with no stdout
  }
}
