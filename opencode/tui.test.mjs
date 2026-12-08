// tui.mjs driven by a synthetic OpenCode TUI context. The context is hand-written;
// its shapes come from docs/host-contracts.md O3 (routing by location), O5 (the
// session.execution.succeeded event) and O9 (ui.toast.show).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import tui from './tui.mjs';
import { QualflareRpc } from './rpc.mjs';

const EVENT = 'session.execution.succeeded';
const fixture = JSON.parse(readFileSync(new URL('../tests/fixtures/hosts/opencode/execution-succeeded.json', import.meta.url), 'utf8'));
const SID = fixture.data.sessionID;
const PROJECT = { directory: '/home/dev/shop' };

function fakeTui({ sessions = { [SID]: { id: SID, location: PROJECT } }, reminder = async () => ({ message: '' }) } = {}) {
  const t = { handlers: {}, calls: [], defs: [], toasts: [], off: () => {} };
  t.context = {
    data: {
      on: (type, fn) => { t.handlers[type] = fn; return t.off; },
      session: { get: (sessionID) => sessions[sessionID] },
    },
    client: {
      rpc: (def) => {
        t.defs.push(def);
        return { reminder: (...args) => { t.calls.push(args); return reminder(...args); } };
      },
    },
    ui: { toast: { show: (options) => { t.toasts.push(options); } } },
  };
  t.returned = tui.setup(t.context);
  t.fire = (event) => t.handlers[EVENT](event);
  return t;
}

test('routes the reminder RPC with the session location', async () => {
  assert.equal(fixture.location, undefined, 'the live event carries no location (O5)');
  const t = fakeTui();
  await t.fire(fixture);
  assert.deepEqual(t.defs, [QualflareRpc]);
  assert.deepEqual(t.calls, [[{ sessionID: SID }, { location: PROJECT }]]);
});

test('event.location wins over the session lookup', async () => {
  const t = fakeTui();
  const location = { directory: '/home/dev/other' };
  await t.fire({ ...fixture, location });
  assert.deepEqual(t.calls, [[{ sessionID: SID }, { location }]]);
});

test('with no location the RPC is called without a second argument', async () => {
  const t = fakeTui({ sessions: {} });
  await t.fire(fixture);
  assert.equal(t.calls.length, 1);
  assert.deepEqual(t.calls[0][0], { sessionID: SID });
  assert.equal(t.calls[0][1], undefined);
});

test('a non-empty message shows an info toast with the sessionID', async () => {
  const message = 'Qualflare: 1 source file(s) changed without test updates.';
  const t = fakeTui({ reminder: async () => ({ message }) });
  await t.fire(fixture);
  assert.deepEqual(t.toasts, [{ message, variant: 'info', sessionID: SID }]);
});

test('an empty message shows no toast', async () => {
  const t = fakeTui({ reminder: async () => ({ message: '' }) });
  await t.fire(fixture);
  assert.equal(t.calls.length, 1);
  assert.deepEqual(t.toasts, []);
});

test('an RPC rejection is swallowed', async () => {
  // "RPC is unavailable: qualflare" (O3) when the server part did not load.
  const t = fakeTui({ reminder: async () => { throw new Error('RPC is unavailable: qualflare'); } });
  await assert.doesNotReject(t.fire(fixture));
  assert.equal(t.calls.length, 1);
  assert.deepEqual(t.toasts, []);
});

test('an event without sessionID makes no RPC call', async () => {
  const t = fakeTui();
  for (const event of [
    { ...fixture, data: {} },
    { ...fixture, data: undefined },
    { ...fixture, sessionID: SID, data: {} }, // the ID lives at event.data.sessionID only (O5)
    undefined,
  ]) {
    await assert.doesNotReject(t.fire(event));
  }
  assert.deepEqual(t.calls, []);
  assert.deepEqual(t.toasts, []);
});

test('setup returns the unsubscribe from data.on', () => {
  const t = fakeTui();
  assert.equal(tui.id, 'qualflare.tui');
  assert.deepEqual(Object.keys(t.handlers), [EVENT]);
  assert.equal(t.returned, t.off);
});
