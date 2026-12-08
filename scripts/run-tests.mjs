// `npm test`: finds every *.test.mjs itself and runs them with `node --test`, so no
// shell or Node version has to expand globs and no test directory can be forgotten.
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../lib/main.mjs';

// Directory names skipped at any depth; .superpowers holds scratch work, never tests.
const SKIP_NAMES = new Set(['node_modules', '.git', '.worktrees', '.superpowers']);
// Paths skipped relative to the root.
const SKIP_PATHS = new Set(['tests/fixtures']);

/** Every *.test.mjs under root as a sorted, '/'-separated path relative to root. */
export function testFiles(root) {
  const found = [];
  const walk = (rel) => {
    for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
      const path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_NAMES.has(entry.name) && !SKIP_PATHS.has(path)) walk(path);
      } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
        found.push(path);
      }
    }
  };
  walk('');
  return found.sort();
}

if (isMain(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const files = testFiles(root);
  // With no file arguments, node --test would fall back to its own discovery.
  if (files.length === 0) {
    console.error(`No *.test.mjs files under ${root}`);
    process.exit(1);
  }
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
  if (r.error) console.error(r.error.message);
  process.exit(r.status ?? 1);
}
