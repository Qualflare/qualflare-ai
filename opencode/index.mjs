// OpenCode server plugin: Qualflare skills, context line and passive coverage reminder.
// Every registration happens inside setup, so a re-run after an idle unload starts clean.
// Hook bodies never throw: a rejected callback would fail the user's tool call.
import { stopHookEnabled } from '../lib/config.mjs';
import { contextLine, OPENCODE_REMINDER_INVOKE } from '../lib/context.mjs';
import { SessionEdits, editsFromToolEvent, loadSkills, registerSkills } from './lib.mjs';
import { QualflareRpc } from './rpc.mjs';

export default {
  id: 'qualflare',
  async setup(ctx) {
    const skills = loadSkills();
    const edits = new SessionEdits();
    const dirs = new Map();
    const dirFor = async (sessionID) => {
      if (dirs.has(sessionID)) return dirs.get(sessionID);
      let dir;
      try {
        dir = (await ctx.session.get({ sessionID }))?.location?.directory;
      } catch { /* below */ }
      if (typeof dir !== 'string' || !dir) return ctx.location.directory; // not cached: retry next time
      dirs.set(sessionID, dir);
      return dir;
    };

    const registrations = [];
    registrations.push(await ctx.skill.transform((editor) => {
      try { registerSkills(editor, skills); } catch {}
    }));
    registrations.push(await ctx.session.hook('context', async (e) => {
      try {
        e.system.push({ type: 'text', text: contextLine({ host: 'opencode', cwd: await dirFor(e.sessionID) }) });
      } catch {}
    }));
    registrations.push(await ctx.tool.hook('execute.after', async (e) => {
      try {
        edits.record(e.sessionID, editsFromToolEvent(e, await dirFor(e.sessionID)));
      } catch {}
    }));
    registrations.push(await ctx.rpc.register(QualflareRpc, {
      reminder: async ({ sessionID }) => {
        try {
          const dir = await dirFor(sessionID);
          return { message: stopHookEnabled(dir) ? edits.reminder(sessionID, OPENCODE_REMINDER_INVOKE) : '' };
        } catch {
          return { message: '' };
        }
      },
    }));

    const abort = new AbortController();
    try {
      const sub = await ctx.event.subscribe({ types: ['session.deleted'] });
      (async () => {
        try {
          for await (const event of sub) {
            if (abort.signal.aborted) break;
            const id = event?.data?.sessionID ?? event?.sessionID;
            if (id) { edits.forget(id); dirs.delete(id); }
          }
        } catch {}
      })();
      registrations.push({ dispose: () => sub.return?.() });
    } catch {}

    return () => {
      abort.abort();
      // dispose() and sub.return() run now but may be async: neither a throw nor a
      // rejection may reach the long-lived service (an unhandled rejection can kill it).
      for (const r of registrations) {
        try { Promise.resolve(r?.dispose?.()).catch(() => {}); } catch {}
      }
    };
  },
};
