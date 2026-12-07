// setup() driven by a fake OpenCode v2 host ctx. The ctx is synthetic (hand-written, not the
// host's types); the shapes it imitates live in docs/host-contracts.md O1-O9.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin from './index.mjs';
import { QualflareRpc } from './rpc.mjs';

const fixture = (file) => JSON.parse(readFileSync(new URL(`../tests/fixtures/hosts/opencode/${file}`, import.meta.url), 'utf8'));

/** A push-driven async iterable standing in for ctx.event.subscribe(). */
function channel({ returnRejects, returnEnds = true }) {
  const queue = [];
  let wake = null;
  let done = false;
  return {
    push(e) { queue.push(e); wake?.(); },
    returned: false,
    nexts: 0,
    [Symbol.asyncIterator]() { return this; },
    async next() {
      this.nexts++;
      while (!queue.length && !done) await new Promise((r) => { wake = r; });
      return queue.length ? { value: queue.shift(), done: false } : { value: undefined, done: true };
    },
    return() {
      this.returned = true;
      if (returnEnds) { done = true; wake?.(); }
      return returnRejects ? Promise.reject(new Error('sub.return rejected')) : Promise.resolve({ done: true });
    },
  };
}

function fakeHost({ dirs = {}, fallback = '/fallback', disposeRejects = true, returnEnds = true, subscribe } = {}) {
  const h = { transforms: [], hooks: {}, rpc: null, disposed: [], getCalls: 0, subscribed: [] };
  const reg = (name) => ({
    dispose: () => {
      h.disposed.push(name);
      return disposeRejects ? Promise.reject(new Error(`${name} dispose rejected`)) : Promise.resolve();
    },
  });
  h.sub = channel({ returnRejects: disposeRejects, returnEnds });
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
    event: { subscribe: subscribe ?? (async (filter) => { h.subscribed.push(filter); return h.sub; }) },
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
    const event = fixture('execute-after-write-ok.json');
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
  const event = fixture('execute-after-write-ok.json');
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

const projectRoot = async (h, sessionID) => {
  const e = { sessionID, system: [] };
  await h.hooks['session.context'](e);
  return JSON.parse(e.system[0].text.replace(/^Qualflare context: /, '')).project_root;
};

test('reminder for an unknown session returns an empty message', async () => {
  // The fallback directory has the reminder on and the session has edits recorded
  // there, so only the strict lookup keeps the reminder quiet.
  const fallback = project({ on: true });
  const event = fixture('execute-after-write-ok.json');
  for (const unknown of [undefined, new Error('session not found')]) {
    const h = fakeHost({ dirs: { [event.sessionID]: unknown }, fallback, disposeRejects: false });
    const cleanup = await plugin.setup(h.ctx);
    await h.hooks['tool.execute.after'](event);
    assert.deepEqual(await h.rpc.impl.reminder({ sessionID: event.sessionID }), { message: '' }, String(unknown));
    assert.deepEqual(await h.rpc.impl.reminder({ sessionID: 'ses_unknown' }), { message: '' });
    cleanup();
  }
});

test('setup twice on separate hosts works', async () => {
  const event = fixture('execute-after-write-ok.json');
  const sid = event.sessionID;
  const dirA = project({ on: true });
  const dirB = project({ on: true });
  const a = fakeHost({ dirs: { [sid]: dirA }, disposeRejects: false });
  const b = fakeHost({ dirs: { [sid]: dirB }, disposeRejects: false });
  const cleanupA = await plugin.setup(a.ctx);
  const cleanupB = await plugin.setup(b.ctx);
  for (const h of [a, b]) {
    const added = [];
    h.transforms[0]({ add: (s) => added.push(s.id) });
    assert.equal(added.length, 8);
  }
  assert.equal(await projectRoot(a, sid), dirA);
  assert.equal(await projectRoot(b, sid), dirB);

  await a.hooks['tool.execute.after'](event);
  assert.deepEqual(await b.rpc.impl.reminder({ sessionID: sid }), { message: '' }, 'edits are per setup');
  assert.match((await a.rpc.impl.reminder({ sessionID: sid })).message, /1 source file\(s\)/);

  cleanupA();
  await b.hooks['tool.execute.after'](event);
  assert.match((await b.rpc.impl.reminder({ sessionID: sid })).message, /1 source file\(s\)/, 'B still works after A is disposed');
  cleanupB();
});

test('failed execute.after fixtures record nothing', async () => {
  const dir = project({ on: true });
  const ok = fixture('execute-after-write-ok.json');
  const h = fakeHost({ dirs: { [ok.sessionID]: dir }, disposeRejects: false });
  const cleanup = await plugin.setup(h.ctx);
  for (const n of ['execute-after-edit-failed.json', 'execute-after-write-failed.json', 'execute-after-patch-failed.json']) {
    const failed = fixture(n);
    assert.equal(failed.status, 'error');
    assert.equal(failed.sessionID, ok.sessionID);
    await h.hooks['tool.execute.after'](failed);
    assert.deepEqual(await h.rpc.impl.reminder({ sessionID: failed.sessionID }), { message: '' }, n);
  }
  // The failed edit and patch name src/cart.js: had either been recorded, this would count two files.
  await h.hooks['tool.execute.after'](ok);
  assert.match((await h.rpc.impl.reminder({ sessionID: ok.sessionID })).message, /: 1 source file\(s\)/);
  cleanup();
});

test('a throwing session.get falls back to ctx.location.directory for the context line', async () => {
  const h = fakeHost({ dirs: { s1: new Error('session.get failed') }, fallback: '/fallback-dir', disposeRejects: false });
  const cleanup = await plugin.setup(h.ctx);
  assert.equal(await projectRoot(h, 's1'), '/fallback-dir');
  cleanup();
});

test('a rejecting event.subscribe leaves the hooks working', async () => {
  const dir = project({ on: true });
  const event = fixture('execute-after-write-ok.json');
  const h = fakeHost({
    dirs: { [event.sessionID]: dir },
    disposeRejects: false,
    subscribe: async () => { throw new Error('subscribe rejected'); },
  });
  const cleanup = await plugin.setup(h.ctx);
  assert.equal(typeof cleanup, 'function');
  assert.equal(await projectRoot(h, event.sessionID), dir);
  await h.hooks['tool.execute.after'](event);
  assert.match((await h.rpc.impl.reminder({ sessionID: event.sessionID })).message, /1 source file\(s\)/);
  assert.doesNotThrow(cleanup);
});

test('both session.deleted shapes forget the session', async () => {
  const dir = project({ on: true });
  const event = fixture('execute-after-write-ok.json');
  const h = fakeHost({ dirs: { s1: dir, s2: dir, s3: dir }, disposeRejects: false });
  const cleanup = await plugin.setup(h.ctx);
  for (const sessionID of ['s1', 's2', 's3']) await h.hooks['tool.execute.after']({ ...event, sessionID });
  h.sub.push({ type: 'session.deleted', data: { sessionID: 's1' } });
  h.sub.push({ type: 'session.deleted', sessionID: 's2' });
  for (let i = 0; i < 5; i++) await ticks();
  assert.deepEqual(await h.rpc.impl.reminder({ sessionID: 's1' }), { message: '' }, '{ data: { sessionID } }');
  assert.deepEqual(await h.rpc.impl.reminder({ sessionID: 's2' }), { message: '' }, '{ sessionID }');
  assert.match((await h.rpc.impl.reminder({ sessionID: 's3' })).message, /1 source file\(s\)/, 'other sessions kept');
  cleanup();
});

test('subscribes with types session.deleted', async () => {
  const h = fakeHost({ disposeRejects: false });
  const cleanup = await plugin.setup(h.ctx);
  assert.deepEqual(h.subscribed, [{ types: ['session.deleted'] }]);
  cleanup();
});

test('disposing aborts the subscription loop', async () => {
  // A host whose return() does not end the stream: only the abort flag stops the loop.
  const dir = project({ on: true });
  const event = fixture('execute-after-write-ok.json');
  const h = fakeHost({ dirs: { [event.sessionID]: dir }, disposeRejects: false, returnEnds: false });
  const cleanup = await plugin.setup(h.ctx);
  await h.hooks['tool.execute.after'](event);
  await ticks();
  cleanup();
  const pulls = h.sub.nexts;
  h.sub.push({ type: 'session.deleted', data: { sessionID: event.sessionID } });
  h.sub.push({ type: 'session.deleted', data: { sessionID: 'other' } });
  for (let i = 0; i < 5; i++) await ticks();
  assert.equal(h.sub.nexts, pulls, 'the loop stops pulling events after dispose');
  assert.match((await h.rpc.impl.reminder({ sessionID: event.sessionID })).message, /1 source file\(s\)/, 'the event was not handled');
});
