// Minimal YAML-frontmatter helpers shared by scripts/ and the OpenCode plugin.

export function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!m) return {};
  const fm = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z-]+):\s*(.*)$/.exec(line);
    if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '');
  }
  return fm;
}

/** Text after the closing `---` of a leading frontmatter block, leading blank lines removed. */
export function body(text) {
  const m = /^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(text);
  return m ? text.slice(m[0].length).replace(/^(?:[ \t]*\n)+/, '') : text;
}
