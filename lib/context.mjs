import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const CODEX_INVOKE = '$qualflare:<name>';
export const OPENCODE_INVOKE = '@<name>';
export const OPENCODE_REMINDER_INVOKE = '@qf-cover (pick it from the @ list)';

export const HOSTS = {
  claude: { invoke: '/<name>', instructions: 'CLAUDE.md' },
  omp: { invoke: '/skill:<name>', instructions: 'CLAUDE.md' },
  codex: { invoke: CODEX_INVOKE, instructions: 'AGENTS.md' },
  opencode: { invoke: OPENCODE_INVOKE, instructions: 'AGENTS.md' },
};

export const QUALFLARE_ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));

export function invocation(host, name) {
  return HOSTS[host].invoke.replace('<name>', () => name);
}

const hasState = (dir) => existsSync(join(dir, '.qualflare', 'test-state.md'));

/** Nearest initialized dir between cwd and the enclosing Git root (inclusive); cwd only outside Git. */
export function resolveProjectRoot(cwd) {
  const dirs = [];
  let dir = cwd;
  let bounded = false;
  for (;;) {
    dirs.push(dir);
    if (existsSync(join(dir, '.git'))) { bounded = true; break; }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  const candidates = bounded ? dirs : [cwd];
  const found = candidates.find(hasState);
  return found ? { projectRoot: found, initialized: true } : { projectRoot: cwd, initialized: false };
}

export function contextLine({ host, cwd, qualflareRoot = QUALFLARE_ROOT }) {
  const { projectRoot, initialized } = resolveProjectRoot(cwd);
  return `Qualflare context: ${JSON.stringify({
    host,
    project_root: projectRoot,
    qualflare_root: qualflareRoot,
    instructions_file: HOSTS[host].instructions,
    invoke: HOSTS[host].invoke,
    initialized,
  })}`;
}

export function sessionStartOutput(host, cwd) {
  return {
    hookSpecificOutput: {
      hookEventName: 'SessionStart',
      additionalContext: contextLine({ host, cwd }),
    },
  };
}
