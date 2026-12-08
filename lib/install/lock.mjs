// One installer at a time per data directory: the lock is the directory `<dir>/.install.lock`,
// created with an exclusive mkdir. A lock older than `staleMs` was left by a crashed run and
// is reclaimed. Install and uninstall run their whole read-modify-write inside it (R3).
import { mkdirSync, rmSync, rmdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const POLL_MS = 50;

/** Removes `dir` and its parents up to `top` (the first directory this run created), each only when empty. */
function removeCreated(dir, top) {
  for (let d = dir; ; d = dirname(d)) {
    try { rmdirSync(d); } catch { return; }
    if (d === top || dirname(d) === d) return;
  }
}

/**
 * Runs `fn` while holding `<dir>/.install.lock`. Creates `dir` when it is missing and, after
 * releasing the lock, removes what it created if it is still empty (so a run that writes
 * nothing leaves nothing behind).
 * @template T
 * @param {string} dir
 * @param {() => T} fn
 * @returns {T}
 */
export function withLock(dir, fn, { waitMs = 10_000, staleMs = 30_000 } = {}) {
  const lock = join(dir, '.install.lock');
  let created;
  const deadline = Date.now() + waitMs;
  for (;;) {
    created ??= mkdirSync(dir, { recursive: true });
    try {
      mkdirSync(lock);
      break;
    } catch (err) {
      if (err.code === 'ENOENT') { created = undefined; continue; } // `dir` was removed by the previous holder
      if (err.code !== 'EEXIST') throw err;
    }
    let age;
    try { age = Date.now() - statSync(lock).mtimeMs; } catch { continue; } // released meanwhile
    if (age > staleMs) {
      rmSync(lock, { recursive: true, force: true });
      continue;
    }
    if (Date.now() >= deadline) {
      throw new Error(`another qualflare-ai install is running; wait for it or remove ${lock} if it crashed`);
    }
    pause(Math.min(POLL_MS, Math.max(1, deadline - Date.now())));
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
    if (created) removeCreated(dir, created);
  }
}
