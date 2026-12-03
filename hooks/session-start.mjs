#!/usr/bin/env node
// SessionStart hook: injects the shared "Qualflare context: {json}" line.
import { sessionStartOutput, HOSTS } from '../lib/context.mjs';

try {
  const i = process.argv.indexOf('--host');
  const host = i >= 0 ? process.argv[i + 1] : undefined;
  if (!host || !Object.hasOwn(HOSTS, host)) process.exit(0);
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const input = JSON.parse(raw);
  if (typeof input?.cwd !== 'string' || !input.cwd) process.exit(0);
  process.stdout.write(JSON.stringify(sessionStartOutput(host, input.cwd)));
} catch {
  // never block session start
}
process.exit(0);
