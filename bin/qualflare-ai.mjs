#!/usr/bin/env node
// qualflare-ai install|uninstall --host codex|opencode, qualflare-ai status
// e.g. npx --yes github:Qualflare/qualflare-ai#v0.23.0 install --host codex
import { realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InstallConflict, install, status, uninstall } from '../lib/install/index.mjs';

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'Usage: qualflare-ai install --host codex|opencode\n       qualflare-ai uninstall --host codex|opencode\n       qualflare-ai status\n';

function parse(argv) {
  const [command, ...rest] = argv;
  let host;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--host') host = rest[++i];
    else if (rest[i].startsWith('--host=')) host = rest[i].slice('--host='.length);
    else return null;
  }
  if (command === 'status' && host === undefined) return { command };
  if ((command === 'install' || command === 'uninstall') && (host === 'codex' || host === 'opencode')) return { command, host };
  return null;
}

/** @returns {Promise<number>} exit code */
export async function main(argv, {
  env = process.env, platform = process.platform, stdout = process.stdout, stderr = process.stderr,
  sourceRoot = PACKAGE_ROOT, now = Date.now,
} = {}) {
  if (platform === 'win32') {
    stderr.write('Windows is not supported yet\n');
    return 1;
  }
  const args = parse(argv);
  if (!args) {
    stderr.write(USAGE);
    return 1;
  }
  const print = (lines) => { for (const line of lines) stdout.write(`${line}\n`); };
  try {
    if (args.command === 'status') {
      stdout.write(`${JSON.stringify(await status({ env }), null, 2)}\n`);
    } else if (args.command === 'install') {
      const { version, changes, notices } = await install({ host: args.host, sourceRoot, env, now, platform });
      print(changes);
      print([changes.length
        ? `Installed qualflare-ai ${version} for ${args.host}.`
        : `qualflare-ai ${version} is already installed for ${args.host}; nothing changed.`]);
      print(notices);
    } else {
      const { changes } = await uninstall({ host: args.host, env, now, platform });
      print(changes);
      print([changes.length ? `Uninstalled qualflare-ai from ${args.host}.` : `qualflare-ai is not installed for ${args.host}; nothing changed.`]);
    }
    return 0;
  } catch (err) {
    stderr.write(err instanceof InstallConflict ? `${err.message}\n` : `qualflare-ai: ${err.message}\n`);
    return 1;
  }
}

const invoked = (() => {
  try { return process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (invoked) process.exitCode = await main(process.argv.slice(2));
