#!/usr/bin/env node
import { createReadStream } from 'fs';
import { createInterface } from 'readline';
import { nudgeMessage } from './classify.mjs';
import { stopHookEnabled } from '../lib/config.mjs';
import { editsFromClaudeToolUse } from '../lib/edits.mjs';
import { claudeStateDir, openStore } from '../lib/state.mjs';

try {
  // 1. Read stdin
  const chunks = [];
  process.stdin.on('data', d => chunks.push(d));
  await new Promise(r => process.stdin.on('end', r));
  const input = JSON.parse(chunks.join(''));
  const { transcript_path, cwd } = input;

  if (!transcript_path || !cwd) process.exit(0);

  // 2. Read config at the resolved project root (where /qf-hook and /qf-init write it) —
  //    exit silently if missing or stopHookEnabled !== true
  if (!stopHookEnabled(cwd)) process.exit(0);

  // 3. Read transcript and collect edits
  const edits = []; // Array<{ path: string, trivial: boolean }>
  const rl = createInterface({ input: createReadStream(transcript_path), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }

    // Real transcript shape: assistant message wrapping content blocks
    if (entry.type === 'assistant' && Array.isArray(entry.message?.content)) {
      for (const block of entry.message.content) {
        if (block?.type === 'tool_use') edits.push(...editsFromClaudeToolUse(block));
      }
    }

    // Legacy fallback: top-level tool_use (older transcript format)
    if (entry.type === 'tool_use') edits.push(...editsFromClaudeToolUse(entry));
  }

  // 4. Classify (rules shared with every host) and nudge once per change set:
  //    an unchanged reminder is not repeated in the same session (R2).
  const message = nudgeMessage(edits);
  const store = openStore(claudeStateDir());
  const sid = typeof input.session_id === 'string' && input.session_id ? input.session_id : null;
  if (message && (!sid || store.read(sid).lastNudge !== message)) {
    console.log(JSON.stringify({ systemMessage: message }));
    if (sid) store.setLastNudge(sid, message);
  }

  // 5. Drop session state older than seven days (state, lock and temp files).
  store.prune();
} catch {
  // exit silently on any error — hook must never crash
}
