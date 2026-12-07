// Per-session reminder state, one JSON file per session: edits recorded for the
// Codex reminder, and the last reminder shown (Codex and Claude Code dedupe).
import { createHash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Codex: `$CODEX_HOME/qualflare/sessions` (default `~/.codex`). */
export function defaultStateDir(env = process.env) {
  const home = env.CODEX_HOME || join(env.HOME || homedir(), '.codex');
  return join(home, 'qualflare', 'sessions');
}

/** Claude Code: `$CLAUDE_CONFIG_DIR/qualflare/sessions` (default `~/.claude`). */
export function claudeStateDir(env = process.env) {
  const home = env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), '.claude');
  return join(home, 'qualflare', 'sessions');
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function openStore(dir, { now = Date.now, maxEdits = 500, maxAgeMs = 7 * 86_400_000 } = {}) {
  const fileFor = (id) => join(dir, `${createHash('sha256').update(String(id)).digest('hex')}.json`);

  const load = (file) => {
    try {
      const s = JSON.parse(readFileSync(file, 'utf8'));
      return {
        edits: Array.isArray(s.edits) ? s.edits : [],
        lastNudge: typeof s.lastNudge === 'string' ? s.lastNudge : null,
      };
    } catch {
      return { edits: [], lastNudge: null };
    }
  };

  const mutate = (id, fn) => {
    try {
      mkdirSync(dir, { recursive: true });
      const file = fileFor(id);
      const lock = `${file}.lock`;
      let held = false;
      for (let i = 0; i < 20 && !held; i++) {
        try { closeSync(openSync(lock, 'wx')); held = true; } catch { sleep(50); }
      }
      if (!held) return;
      try {
        const state = fn(load(file));
        const tmp = `${file}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify(state));
        renameSync(tmp, file);
      } finally {
        try { unlinkSync(lock); } catch { /* already gone */ }
      }
    } catch { /* state is best effort */ }
  };

  return {
    record(id, edits) {
      mutate(id, (state) => {
        const byPath = new Map(state.edits.map((e) => [e.path, e]));
        for (const e of edits) {
          const prev = byPath.get(e.path);
          if (prev) prev.trivial = prev.trivial && e.trivial;
          else if (byPath.size < maxEdits) byPath.set(e.path, { path: e.path, trivial: e.trivial });
        }
        return { ...state, edits: [...byPath.values()] };
      });
    },
    read(id) { return load(fileFor(id)); },
    setLastNudge(id, message) { mutate(id, (state) => ({ ...state, lastNudge: message })); },
    remove(id) { try { unlinkSync(fileFor(id)); } catch { /* absent */ } },
    prune() {
      try {
        for (const name of readdirSync(dir)) {
          const file = join(dir, name);
          try { if (now() - statSync(file).mtimeMs > maxAgeMs) unlinkSync(file); } catch { /* raced */ }
        }
      } catch { /* no dir */ }
    },
  };
}
