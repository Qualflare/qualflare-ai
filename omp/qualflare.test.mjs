import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import qualflare from './qualflare.mjs';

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

function stop(handlers, cwd) {
  const notes = [];
  const levels = [];
  handlers.session_stop({ messages: [write(join(cwd, 'src', 'pay.ts'))] }, { cwd, hasUI: true, ui: { notify: (m, level) => { notes.push(m); levels.push(level); } } });
  stop.levels = levels;
  return notes;
}

test('session_stop reads the toggle at the resolved project root from a subdirectory', () => {
  const on = repo({ rootOn: true, subOn: false });
  const notes = stop(load(), on.sub);
  assert.equal(notes.length, 1);
  assert.match(notes[0], /\/skill:qf-cover/);
  assert.deepEqual(stop.levels, ['warning']);

  const off = repo({ rootOn: false, subOn: true });
  assert.deepEqual(stop(load(), off.sub), []);
});

test('before_agent_start adds the context line unless reviving', () => {
  const h = load();
  const { root } = repo({ rootOn: false });
  const out = h.before_agent_start({ systemPrompt: ['base'] }, { cwd: root });
  assert.equal(out.systemPrompt.length, 2);
  assert.match(out.systemPrompt[1], /^Qualflare context: \{"host":"omp"/);
  assert.equal(h.before_agent_start({ reason: 'revive', systemPrompt: ['base'] }, { cwd: root }), undefined);
});
