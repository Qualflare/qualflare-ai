// setup() driven by a fake OpenCode v2 host ctx (shapes from docs/host-contracts.md O3–O9).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin from './index.mjs';
import { QualflareRpc } from './rpc.mjs';

const fixture = (n) => JSON.parse(readFileSync(new URL(`../tests/fixtures/hosts/opencode/${n}.json`, import.meta.url), 'utf8'));

/** A push-driven async iterable standing in for ctx.event.subscribe(). */
function channel({ returnRejects }) {
  const queue = [];
  let wake = null;
  let done = false;
  return {
    push(e) { queue.push(e); wake?.(); },
    returned: false,
    [Symbol.asyncIterator]() { return this; },
    async next() {
      while (!queue.length && !done) await new Promise((r) => { wake = r; });
      return queue.length ? { value: queue.shift(), done: false } : { value: undefined, done: true };
    },
    return() {
      this.returned = true;
      done = true;
      wake?.();
      return returnRejects ? Promise.reject(new Error('sub.return rejected')) : Promise.resolve({ done: true });
    },
  };
}

function fakeHost({ dirs = {}, fallback = '/fallback', disposeRejects = true } = {}) {
  const h = { transforms: [], hooks: {}, rpc: null, disposed: [], getCalls: 0 };
  const reg = (name) => ({
    dispose: () => {
      h.disposed.push(name);
      return disposeRejects ? Promise.reject(new Error(`${name} dispose rejected`)) : Promise.resolve();
    },
  });
  h.sub = channel({ returnRejects: disposeRejects });
  h.ctx = {
    location: { directory: fallback },
    session: {
      get: async ({ sessionID }) => {
        h.getCalls++;
        const d = typeof dirs[sessionID] === 'function' ? dirs[sessionID]() : dirs[sessionID];
        if (d instanceof Error) throw d;
        return { location: { directory: d } };
      },
      hook: async (name, fn) => { h.hooks[`session.${name}`] = fn; return reg(`session.${name}`); },
    },
    skill: { transform: async (fn) => { h.transforms.push(fn); return reg('skill.transform'); } },
    tool: { hook: async (name, fn) => { h.hooks[`tool.${name}`] = fn; return reg(`tool.${name}`); } },
    rpc: { register: async (def, impl) => { h.rpc = { def, impl }; return reg('rpc'); } },
    event: { subscribe: async () => h.sub },
  };
  return h;
}

function project({ on }) {
  const dir = mkdtempSync(join(tmpdir(), 'qf-opencode-'));
  mkdirSync(join(dir, '.qualflare'));
  writeFileSync(join(dir, '.qualflare', 'config.json'), JSON.stringify({ version: 1, stopHookEnabled: on }));
  return dir;
}

const ticks = () => new Promise((r) => setImmediate(r));

test('setup registers skills, context, edit tracking, the reminder RPC and cleanup', async () => {
  const rejections = [];
  const onRejection = (err) => rejections.push(err);
  process.on('unhandledRejection', onRejection);
  try {
    const dir = project({ on: true });
    const event = fixture('execute-after-write-ok');
    const sid = event.sessionID;
    const h = fakeHost({ dirs: { [sid]: dir } });
    const cleanup = await plugin.setup(h.ctx);
    assert.equal(plugin.id, 'qualflare');
    assert.equal(typeof cleanup, 'function');

    const added = [];
    h.transforms[0]({ add: (s) => added.push(s) });
    assert.deepEqual(added.map((s) => s.id), ['qf-cover', 'qf-doctor', 'qf-fix', 'qf-hook', 'qf-init', 'qf-run', 'qf-state', 'qf-update']);
    for (const s of added) assert.ok(s.description.length > 40 && !/^[>|]/.test(s.description), s.id);

    const e = { sessionID: sid, system: [] };
    await h.hooks['session.context'](e);
    assert.equal(e.system.length, 1);
    assert.equal(e.system[0].type, 'text');
    const ctxJson = JSON.parse(e.system[0].text.replace(/^Qualflare context: /, ''));
    assert.equal(ctxJson.host, 'opencode');
    assert.equal(ctxJson.project_root, dir);

    assert.equal(h.rpc.def, QualflareRpc);
    assert.deepEqual(await h.rpc.impl.reminder({ sessionID: sid }), { message: '' }, 'nothing recorded yet');
    await h.hooks['tool.execute.after'](event);
    const { message } = await h.rpc.impl.reminder({ sessionID: sid });
    assert.match(message, /1 source file\(s\).*@qf-cover \(pick it from the @ list\)/);
    assert.deepEqual(await h.rpc.impl.reminder({ sessionID: sid }), { message: '' }, 'same edit set: once');

    // session.deleted forgets the session's edits.
    await h.hooks['tool.execute.after']({ ...event, input: { ...event.input, path: 'src/other.js' } });
    h.sub.push({ type: 'session.deleted', data: { sessionID: sid } });
    await ticks();
    assert.deepEqual(await h.rpc.impl.reminder({ sessionID: sid }), { message: '' });

    cleanup();
    for (let i = 0; i < 5; i++) await ticks();
    assert.deepEqual(h.disposed.sort(), ['rpc', 'session.context', 'skill.transform', 'tool.execute.after']);
    assert.equal(h.sub.returned, true);
    assert.deepEqual(rejections.map(String), [], 'rejected dispose()/return() must not become unhandled');
  } finally {
    process.off('unhandledRejection', onRejection);
  }
});

test('the reminder stays quiet when the toggle is off', async () => {
  const dir = project({ on: false });
  const event = fixture('execute-after-write-ok');
  const h = fakeHost({ dirs: { [event.sessionID]: dir }, disposeRejects: false });
  const cleanup = await plugin.setup(h.ctx);
  await h.hooks['tool.execute.after'](event);
  assert.deepEqual(await h.rpc.impl.reminder({ sessionID: event.sessionID }), { message: '' });
  cleanup();
});

test('a session without a string directory is not cached: fallback now, real directory later', async () => {
  const real = project({ on: false });
  let answer;
  const h = fakeHost({ dirs: { s1: () => answer }, fallback: '/fallback-dir', disposeRejects: false });
  const cleanup = await plugin.setup(h.ctx);
  const line = async () => {
    const e = { sessionID: 's1', system: [] };
    await h.hooks['session.context'](e);
    return JSON.parse(e.system[0].text.replace(/^Qualflare context: /, '')).project_root;
  };
  answer = undefined;
  assert.equal(await line(), '/fallback-dir');
  answer = new Error('session.get failed');
  assert.equal(await line(), '/fallback-dir');
  answer = real;
  assert.equal(await line(), real);
  const calls = h.getCalls;
  answer = '/somewhere-else';
  assert.equal(await line(), real, 'a string directory is cached');
  assert.equal(h.getCalls, calls);
  cleanup();
});
