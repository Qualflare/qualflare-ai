// Minimal YAML-frontmatter helpers shared by scripts/ and the OpenCode plugin.
// Top-level `key: value` pairs only: plain and quoted scalars, plus the block
// scalars SKILL.md descriptions use (`>` folded, `|` literal, with an optional
// indentation digit and -/+ chomping), following YAML 1.2 semantics.

const KEY = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*?))?[ \t]*$/;
const BLOCK = /^([>|])(?:([1-9])([-+])?|([-+])([1-9])?)?(?:[ \t]+#.*)?$/;

function unquote(v) {
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replaceAll("''", "'");
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\(["\\nt])/g, (_, c) => ({ n: '\n', t: '\t' })[c] ?? c);
  }
  return v;
}

const indentOf = (line) => /^ */.exec(line)[0].length;
const blank = (line) => /^[ \t]*$/.test(line);

/**
 * Parses the block scalar whose header is `header` from `lines` (the lines after it).
 * @returns {{ value: string, used: number }} `used`: how many lines belong to the scalar
 */
function blockScalar(header, lines) {
  const [, style, d1, c1, c2, d2] = BLOCK.exec(header);
  const chomp = c1 ?? c2 ?? '';
  let indent = Number(d1 ?? d2 ?? 0);
  let used = 0;
  for (const line of lines) {
    if (!blank(line)) {
      if (!indent) indent = indentOf(line);
      if (indent === 0 || indentOf(line) < indent) break;
    }
    used++;
  }
  // Trailing blank lines after the last content line belong to the scalar only for chomping.
  const content = lines.slice(0, used).map((l) => (blank(l) ? '' : l.slice(indent)));
  let end = content.length;
  while (end > 0 && content[end - 1] === '') end--;
  const trailing = content.length - end;
  const kept = content.slice(0, end);

  let text;
  if (style === '|') {
    text = kept.join('\n');
  } else {
    text = '';
    let breaks = 0;
    let prevMore = false;
    let first = true;
    for (const line of kept) {
      if (line === '') { breaks++; continue; }
      const more = /^[ \t]/.test(line); // more-indented lines are never folded
      if (first) text += '\n'.repeat(breaks);
      else if (more || prevMore) text += '\n'.repeat(breaks + 1);
      else text += breaks ? '\n'.repeat(breaks) : ' ';
      text += line;
      breaks = 0;
      prevMore = more;
      first = false;
    }
  }
  if (!kept.length) return { value: chomp === '+' ? '\n'.repeat(trailing) : '', used };
  if (chomp === '-') return { value: text, used };
  return { value: `${text}\n${chomp === '+' ? '\n'.repeat(trailing) : ''}`, used };
}

// CRLF files (a Windows checkout without .gitattributes) parse like LF ones.
const lf = (text) => text.replaceAll('\r\n', '\n');

export function frontmatter(text) {
  text = lf(text);
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return {};
  const fm = {};
  const lines = m[1].split('\n');
  for (let i = 0; i < lines.length; i++) {
    const kv = KEY.exec(lines[i]);
    if (!kv) continue;
    const raw = kv[2] ?? '';
    if (BLOCK.test(raw)) {
      const { value, used } = blockScalar(raw, lines.slice(i + 1));
      fm[kv[1]] = value;
      i += used;
    } else {
      fm[kv[1]] = unquote(raw);
    }
  }
  return fm;
}

/** Text after the closing `---` of a leading frontmatter block, leading blank lines removed; line endings become LF. */
export function body(text) {
  text = lf(text);
  const m = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(text);
  return m ? text.slice(m[0].length).replace(/^(?:[ \t]*\n)+/, '') : text;
}
