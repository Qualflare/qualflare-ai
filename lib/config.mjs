// Reads the project's .qualflare/config.json from the resolved project root.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveProjectRoot } from './context.mjs';

/** True only when the Stop-hook reminder is explicitly enabled; never throws. */
export function stopHookEnabled(cwd) {
  try {
    const config = JSON.parse(readFileSync(resolve(resolveProjectRoot(cwd).projectRoot, '.qualflare', 'config.json'), 'utf8'));
    return config?.stopHookEnabled === true;
  } catch {
    return false;
  }
}
