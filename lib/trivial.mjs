// The one rule for "this edit is too small to nudge about", shared by every
// host adapter (Claude Code, Codex, OpenCode, omp).

const MAX_DELTA = 40;

const oneLine = (text) => !text.includes('\n');

/**
 * An edit is trivial when, ignoring trailing whitespace, the old and new text
 * are each at most one line and their lengths differ by at most 40
 * characters. A replace-all edit is never trivial. `oldText: null` means the
 * host does not report the old text (omp hashline): only the new text's line
 * count is checked. Any other non-string text is not trivial.
 * @param {{ oldText: string | null, newText: string, replaceAll?: boolean }} change
 * @returns {boolean}
 */
export function isTrivialChange({ oldText, newText, replaceAll } = {}) {
  if (replaceAll) return false;
  if (typeof newText !== 'string') return false;
  const next = newText.trimEnd();
  if (!oneLine(next)) return false;
  if (oldText === null) return true;
  if (typeof oldText !== 'string') return false;
  const prev = oldText.trimEnd();
  return oneLine(prev) && Math.abs(next.length - prev.length) <= MAX_DELTA;
}
