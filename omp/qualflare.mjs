// omp extension for the Qualflare plugin. Claude Code reads the same skills
// and commands; this adds what omp doesn't do on its own:
//
// 1. Adds the shared `Qualflare context: {json}` line (project root, plugin
//    root, how to invoke skills) to the system prompt before each turn.
// 2. The end-of-session nudge to run /skill:qf-cover (Claude Code: the Stop
//    hook in hooks/), on the same rules (hooks/classify.mjs). omp emits
//    session_stop only for the main session, so edits a `task` subagent
//    makes are not counted.

import { nudgeMessage } from '../hooks/classify.mjs';
import { stopHookEnabled } from '../lib/config.mjs';
import { contextLine, invocation } from '../lib/context.mjs';
import { editsFromMessages, unreadableEditCalls, withContext } from './lib.mjs';

/** @param {import('@oh-my-pi/pi-coding-agent').ExtensionAPI} pi */
export default function qualflare(pi) {
  // A revived subagent keeps the system prompt it already has.
  pi.on('before_agent_start', (event, ctx) =>
    event.reason === 'revive'
      ? undefined
      : { systemPrompt: withContext(event.systemPrompt, contextLine({ host: 'omp', cwd: ctx.cwd })) });

  let lastNudge = null;
  const warnedSessions = new Set();
  pi.on('session_stop', (event, ctx) => {
    try {
      // Read at the resolved project root, where /skill:qf-hook writes it.
      if (!stopHookEnabled(ctx.cwd)) return;
      const command = invocation('omp', 'qf-cover');
      const notices = [];
      const message = nudgeMessage(editsFromMessages(event.messages, ctx.cwd), command);
      // Once per change set: a later stop with the same edits stays quiet.
      if (message && message !== lastNudge) {
        lastNudge = message;
        notices.push(message);
      }
      // An edit call in a shape this extension cannot read: say so once per session.
      const session = event.session_id ?? '';
      if (!warnedSessions.has(session) && unreadableEditCalls(event.messages) > 0) {
        warnedSessions.add(session);
        notices.push(`Qualflare: could not tell which files an omp edit changed, so the coverage reminder may be missing. Run ${command} yourself if you changed source files.`);
      }
      // omp 19.4.1 does not display info-level extension notices; warning is shown.
      if (ctx.hasUI) for (const n of notices) ctx.ui.notify(n, 'warning');
    } catch {
      // No config, or unreadable: the nudge is opt-in, so stay quiet.
    }
  });
}
