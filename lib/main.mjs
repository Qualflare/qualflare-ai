// "Is this module the script Node was started with?" for CLI entry points.
// Node realpaths the main module's import.meta.url but only path.resolve()s
// process.argv[1], so both sides must be realpath'd or a symlink anywhere in
// the path (a symlinked $HOME, XDG_DATA_HOME, /tmp on macOS) makes the script
// silently do nothing.
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** @param {string} metaUrl the caller's import.meta.url */
export function isMain(metaUrl, argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
