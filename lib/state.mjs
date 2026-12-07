// Per-session reminder state, one JSON file per session: edits recorded for the
// Codex reminder, and the last reminder shown (Codex and Claude Code dedupe).
// Files per session: `<sha256>.json`, its `.lock` while a write runs, `.<pid>.tmp` before the rename.
// Best effort: every failure leaves state unchanged and nothing throws.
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

// A write holds the lock for milliseconds; a lock this old was left by a killed hook (AI-024).
const STALE_LOCK_MS = 5_000;
const LOCK_TRIES = 40;
const LOCK_WAIT_MS = 50;

export function openStore(dir, { now = Date.now, maxEdits = 500, maxAgeMs = 7 * 86_400_000 } = {}) {
  const nameFor = (id) => `${createHash('sha256').update(String(id)).digest('hex')}.json`;
  const fileFor = (id) => join(dir, nameFor(id));

  /** True once the lock is created; false when a live holder keeps it. Throws on any error but EEXIST. */
  const acquire = (lock) => {
    for (let i = 0; i < LOCK_TRIES; i++) {
      try {
        closeSync(openSync(lock, 'wx'));
        return true;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
      let age;
      try { age = now() - statSync(lock).mtimeMs; } catch { continue; } // released meanwhile
      if (age > STALE_LOCK_MS) {
        try { unlinkSync(lock); } catch { /* another process reclaimed it */ }
        continue;
      }
      sleep(LOCK_WAIT_MS);
    }
    return false;
  };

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
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const file = fileFor(id);
      const lock = `${file}.lock`;
      if (!acquire(lock)) return;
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
        // Least recently edited first: a re-edited path moves to the end, and at capacity the
        // first path is evicted so a late edit (often the test file) is never lost (AI-024).
        for (const e of edits) {
          const prev = byPath.get(e.path);
          byPath.delete(e.path);
          if (!prev && byPath.size >= maxEdits) byPath.delete(byPath.keys().next().value);
          byPath.set(e.path, { path: e.path, trivial: (prev?.trivial ?? true) && e.trivial });
        }
        return { ...state, edits: [...byPath.values()] };
      });
    },
    read(id) { return load(fileFor(id)); },
    setLastNudge(id, message) { mutate(id, (state) => ({ ...state, lastNudge: message })); },
    /** Deletes the session's state, lock and tmp files. */
    remove(id) {
      const name = nameFor(id);
      let names;
      try { names = readdirSync(dir); } catch { return; }
      for (const n of names) {
        if (n === name || n === `${name}.lock` || (n.startsWith(`${name}.`) && n.endsWith('.tmp'))) {
          try { unlinkSync(join(dir, n)); } catch { /* raced */ }
        }
      }
    },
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
