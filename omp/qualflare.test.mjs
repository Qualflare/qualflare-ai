import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import qualflare from './qualflare.mjs';

// Event and tool-call shapes rendered from the omp 19.4.8 bundle (docs/host-contracts.md M1, M3-M6).
const fx = (file) => JSON.parse(readFileSync(new URL(`../tests/fixtures/hosts/omp/${file}`, import.meta.url), 'utf8'));

function load() {
  const handlers = {};
  qualflare({ on: (name, fn) => { handlers[name] = fn; } });
  return handlers;
}

const write = (path) => ({ role: 'assistant', content: [{ type: 'toolCall', id: 'w', name: 'write', arguments: { path, content: 'x' } }] });

function repo({ rootOn, subOn }) {
  const root = mkdtempSync(join(tmpdir(), 'qf-omp-'));
  mkdirSync(join(root, '.git'));
  mkdirSync(join(root, '.qualflare'));
  writeFileSync(join(root, '.qualflare', 'test-state.md'), '# state\n');
  writeFileSync(join(root, '.qualflare', 'config.json'), JSON.stringify({ version: 1, stopHookEnabled: rootOn }));
  const sub = join(root, 'packages', 'api');
  mkdirSync(join(sub, '.qualflare'), { recursive: true });
  if (subOn !== undefined) writeFileSync(join(sub, '.qualflare', 'config.json'), JSON.stringify({ version: 1, stopHookEnabled: subOn }));
  return { root, sub };
}

/**
 * Fires session_stop and returns what was shown. By default the session wrote
 * src/pay.ts under `cwd`.
 */
function stop(handlers, cwd, { messages, hasUI = true, notify, sessionId = 's1' } = {}) {
  const notes = [];
  const levels = [];
  const ui = { notify: notify ?? ((m, level) => { notes.push(m); levels.push(level); }) };
  handlers.session_stop(
    { type: 'session_stop', messages: messages ?? [write(join(cwd, 'src', 'pay.ts'))], session_id: sessionId },
    { cwd, hasUI, ui },
  );
  return { notes, levels };
}

test('session_stop reads the toggle at the resolved project root from a subdirectory', () => {
  const on = repo({ rootOn: true, subOn: false });
  const { notes, levels } = stop(load(), on.sub);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /\/skill:qf-cover/);
  assert.deepEqual(levels, ['warning']);

  const off = repo({ rootOn: false, subOn: true });
  assert.deepEqual(stop(load(), off.sub).notes, []);
});

test('a second stop with the same edits is quiet', () => {
  const h = load();
  const { root } = repo({ rootOn: true });
  assert.equal(stop(h, root).notes.length, 1);
  assert.deepEqual(stop(h, root), { notes: [], levels: [] });
});

test('a new source edit nudges again', () => {
  const h = load();
  const { root } = repo({ rootOn: true });
  const first = [write(join(root, 'src', 'pay.ts'))];
  assert.match(stop(h, root, { messages: first }).notes[0], /1 source file\(s\)/);
  const { notes, levels } = stop(h, root, { messages: [...first, write(join(root, 'src', 'cart.ts'))] });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /2 source file\(s\)/);
  assert.deepEqual(levels, ['warning']);
});

test('ctx.hasUI false stays quiet', () => {
  const { root } = repo({ rootOn: true });
  assert.deepEqual(stop(load(), root, { hasUI: false }), { notes: [], levels: [] });
});

test('a throwing ctx.ui.notify does not propagate', () => {
  const { root } = repo({ rootOn: true });
  let calls = 0;
  assert.doesNotThrow(() => stop(load(), root, { notify: () => { calls++; throw new Error('ui gone'); } }));
  assert.equal(calls, 1);
});

test('before_agent_start adds the context line to a string and to an array systemPrompt', () => {
  const h = load();
  const { root } = repo({ rootOn: false });
  const event = fx('before-agent-start.json');
  const arr = h.before_agent_start(event, { cwd: root }).systemPrompt;
  assert.deepEqual(arr.slice(0, -1), event.systemPrompt);
  assert.match(arr.at(-1), /^Qualflare context: \{"host":"omp"/);

  const str = h.before_agent_start({ ...event, systemPrompt: 'base' }, { cwd: root }).systemPrompt;
  assert.match(str, /^base\n\nQualflare context: \{"host":"omp"/);
});

test('reason revive returns undefined', () => {
  const { root } = repo({ rootOn: false });
  const event = { ...fx('before-agent-start.json'), reason: 'revive', prompt: '' };
  assert.equal(load().before_agent_start(event, { cwd: root }), undefined);
});

test('session_stop fixture with an apply_patch edit nudges', () => {
  const { root } = repo({ rootOn: true });
  const event = fx('session-stop.json');
  // The agent's tool-using turn also applied the patch.
  event.messages[1].content.push(fx('edit-apply-patch.json'));
  const notes = [];
  const levels = [];
  load().session_stop(event, { cwd: root, hasUI: true, ui: { notify: (m, level) => { notes.push(m); levels.push(level); } } });
  assert.equal(notes.length, 1);
  assert.match(notes[0], /1 source file\(s\) changed without test updates\. Run \/skill:qf-cover/);
  assert.deepEqual(levels, ['warning']);

  // The same session without the edit stays quiet.
  const quiet = [];
  load().session_stop(fx('session-stop.json'), { cwd: root, hasUI: true, ui: { notify: (m) => quiet.push(m) } });
  assert.deepEqual(quiet, []);
});

test('an edit call that parses to zero files warns once that the reminder may be missing', () => {
  const unreadable = { role: 'assistant', content: [{ type: 'toolCall', id: 'e', name: 'edit', arguments: { input: '*** Edit File: src/pay.ts\nsomething' } }] };
  const h = load();
  const { root } = repo({ rootOn: true });
  const first = stop(h, root, { messages: [unreadable] });
  assert.equal(first.notes.length, 1);
  assert.match(first.notes[0], /may be missing/);
  assert.match(first.notes[0], /\/skill:qf-cover/);
  assert.deepEqual(first.levels, ['warning']);
  // Once per session, even after more unreadable edits.
  assert.deepEqual(stop(h, root, { messages: [unreadable, unreadable] }), { notes: [], levels: [] });
  // A new session warns again.
  assert.equal(stop(h, root, { messages: [unreadable], sessionId: 's2' }).notes.length, 1);

  // Only when the reminder is on.
  const off = repo({ rootOn: false });
  assert.deepEqual(stop(load(), off.root, { messages: [unreadable] }), { notes: [], levels: [] });
});
