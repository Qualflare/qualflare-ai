import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('./hooks.json', import.meta.url), 'utf8'));

const commands = Object.values(config.hooks)
  .flat()
  .flatMap((group) => group.hooks)
  .map((hook) => hook.command);

test('every hook command quotes the plugin root', () => {
  const withRoot = commands.filter((c) => c.includes('${CLAUDE_PLUGIN_ROOT}'));
  assert.ok(withRoot.length > 0, 'expected at least one command using ${CLAUDE_PLUGIN_ROOT}');
  for (const command of withRoot) {
    assert.match(command, /"\$\{CLAUDE_PLUGIN_ROOT\}[^"]*"/, command);
  }
  assert.equal(config.hooks.Stop[0].hooks[0].command, 'node "${CLAUDE_PLUGIN_ROOT}/hooks/stop-hook.mjs"');
});

test('the Stop group has no matcher', () => {
  for (const group of config.hooks.Stop) assert.equal('matcher' in group, false);
});
