import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withLock } from './lock.mjs';

const tempDir = () => mkdtempSync(join(realpathSync(tmpdir()), 'qf-lock-'));

test('withLock runs fn and releases the lock', () => {
  const dir = tempDir();
  const lock = join(dir, '.install.lock');
  const result = withLock(dir, () => {
    assert.ok(existsSync(lock), 'the lock is held while fn runs');
    return 42;
  });
  assert.equal(result, 42);
  assert.ok(!existsSync(lock));
  assert.ok(existsSync(dir));

  assert.throws(() => withLock(dir, () => { throw new Error('boom'); }), /boom/);
  assert.ok(!existsSync(lock), 'released when fn throws');
});

test('withLock waits for a held lock then runs', async () => {
  const dir = tempDir();
  const lock = join(dir, '.install.lock');
  mkdirSync(lock);
  // Another process holds the lock and releases it after 300 ms.
  const holder = spawn(process.execPath, ['-e', 'setTimeout(() => require("fs").rmdirSync(process.argv[1]), 300)', lock], { stdio: 'ignore' });
  const started = Date.now();
  let ran = false;
  withLock(dir, () => { ran = true; }, { waitMs: 10_000 });
  assert.ok(ran);
  assert.ok(Date.now() - started >= 200, `waited ${Date.now() - started} ms`);
  assert.ok(!existsSync(lock));
  if (holder.exitCode === null) await once(holder, 'exit');
});

test('withLock throws after waitMs when the lock stays held', () => {
  const dir = tempDir();
  const lock = join(dir, '.install.lock');
  mkdirSync(lock);
  let ran = false;
  assert.throws(() => withLock(dir, () => { ran = true; }, { waitMs: 200 }), (err) => {
    assert.match(err.message, /another qualflare-ai install is running/);
    assert.ok(err.message.includes(lock), err.message);
    return true;
  });
  assert.equal(ran, false);
  assert.ok(existsSync(lock), "a waiter never removes another installer's lock");
});

test('a lock older than staleMs is reclaimed', () => {
  const dir = tempDir();
  const lock = join(dir, '.install.lock');
  mkdirSync(lock);
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  let ran = false;
  withLock(dir, () => { ran = true; }, { waitMs: 0, staleMs: 30_000 });
  assert.ok(ran);
  assert.ok(!existsSync(lock));
});
