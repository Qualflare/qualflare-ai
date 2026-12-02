// Codex registration: skill symlinks in ~/.agents/skills and hook groups in $CODEX_HOME/hooks.json.
// Codex keeps hook trust per positional key `<hooks.json>:<event>:<group>:<handler>` in config.toml,
// so Qualflare groups are appended after the user's on first install, replaced in place on
// upgrade, and removed alone on uninstall. config.toml is never read or written.
import {
  existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, statSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { isOwnedLink, lstatOrNull } from './paths.mjs';

const handler = (command, timeout) => ({ type: 'command', command, timeout });

/** One group per event, each with one handler running `<root>/codex/hooks.mjs`. */
export function codexHookGroups(root) {
  const command = `node "${join(root, 'codex', 'hooks.mjs')}"`;
  return {
    // No `resume`: Codex replays the persisted context on resume (R2).
    SessionStart: [{ matcher: 'startup|clear|compact', hooks: [handler(command, 10)] }],
    PostToolUse: [{ matcher: '^apply_patch$', hooks: [handler(command, 10)] }],
    Stop: [{ hooks: [handler(command, 10)] }],
    // Codex clamps SessionEnd timeouts to 3 s.
    SessionEnd: [{ hooks: [handler(command, 3)] }],
  };
}

export function isQualflareGroup(group) {
  return Array.isArray(group?.hooks) && group.hooks.length > 0 && group.hooks.every((h) =>
    typeof h?.command === 'string' && h.command.includes('/qualflare-ai/') && h.command.endsWith('codex/hooks.mjs"'));
}

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** @returns {{ exists: boolean, text?: string, doc?: object, error?: string }} */
export function readHooksFile(file) {
  if (!lstatOrNull(file)) return { exists: false, doc: { hooks: {} } };
  let text;
  let doc;
  try {
    text = readFileSync(file, 'utf8');
    doc = JSON.parse(text);
  } catch (err) {
    return { exists: true, error: err instanceof SyntaxError ? 'is not valid JSON; fix it or move it away' : `cannot be read (${err.code ?? err.message})` };
  }
  const valid = isPlainObject(doc) && (doc.hooks === undefined || (isPlainObject(doc.hooks) && Object.values(doc.hooks).every(Array.isArray)));
  if (!valid) return { exists: true, error: 'does not have the Codex shape {"hooks": {"<Event>": [...]}}; fix it or move it away' };
  return { exists: true, text, doc };
}

/**
 * Replaces Qualflare groups in place (pairwise per event), appends missing ones after all
 * existing groups, and removes surplus ones. User groups are never moved before ours.
 * @returns {{ doc: object, changed: boolean, events: string[] }} `events`: desired events added or changed
 */
export function mergeHooks(doc, desired) {
  const hooks = { ...(doc.hooks ?? {}) };
  const events = [];
  let changed = false;
  for (const event of new Set([...Object.keys(hooks), ...Object.keys(desired)])) {
    const list = hooks[event] ?? [];
    const want = desired[event] ?? [];
    const next = [...list];
    let eventChanged = false;
    let k = 0;
    list.forEach((group, i) => {
      if (!isQualflareGroup(group)) return;
      if (k < want.length) {
        if (!isDeepStrictEqual(group, want[k])) { next[i] = want[k]; eventChanged = true; }
      } else {
        next[i] = undefined;
        eventChanged = true;
      }
      k++;
    });
    for (; k < want.length; k++) { next.push(want[k]); eventChanged = true; }
    if (!eventChanged) continue;
    changed = true;
    const kept = next.filter((g) => g !== undefined);
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
    if (want.length) events.push(event);
  }
  const order = Object.keys(desired);
  events.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { doc: { ...doc, hooks }, changed, events };
}

/** Backs up the current file, then writes `doc` atomically through any symlink. */
function writeHooks(file, read, doc, now) {
  const changes = [];
  const target = read.exists ? realpathSync(file) : file;
  if (read.exists) {
    const stamp = new Date(now()).toISOString();
    for (let n = 0; ; n++) {
      const backup = `${file}.qualflare-backup-${stamp}${n ? `-${n}` : ''}`;
      try {
        writeFileSync(backup, read.text, { flag: 'wx' });
        changes.push(`backed up ${file} to ${backup}`);
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.qualflare-tmp-${process.pid}-${randomUUID()}`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { flag: 'wx', mode: read.exists ? statSync(target).mode & 0o777 : 0o644 });
  renameSync(tmp, target);
  changes.push(`updated ${file}`);
  return changes;
}

/** Points `link` at `target`, replacing an owned link atomically. @returns {boolean} changed */
export function setLink(link, target) {
  const st = lstatOrNull(link);
  if (st?.isSymbolicLink() && readlinkSync(link) === target) return false;
  mkdirSync(dirname(link), { recursive: true });
  const tmp = `${link}.qualflare-tmp-${process.pid}-${randomUUID()}`;
  symlinkSync(target, tmp);
  renameSync(tmp, link);
  return true;
}

export function skillNames(sourceRoot) {
  const dir = join(sourceRoot, 'skills');
  return readdirSync(dir).filter((n) => existsSync(join(dir, n, 'SKILL.md'))).sort();
}

const notDirectory = (path) => {
  try { return !statSync(path).isDirectory(); } catch { return false; }
};

export const CODEX_NOTICE_HEADER = 'Added or changed Codex hooks (not trusted yet):';
export const CODEX_NOTICE_FOOTER = 'Open Codex and run /hooks to review and trust each Qualflare hook listed above.';

export function codexNotices(events, groups) {
  if (!events.length) return [];
  return [
    CODEX_NOTICE_HEADER,
    ...events.map((e) => `  ${e.padEnd(14)}${groups[e][0].hooks[0].command}`),
    CODEX_NOTICE_FOOTER,
  ];
}

/** Checks everything first; `apply` performs the writes. */
export function planCodexInstall({ paths, root, version, skills, prev }) {
  const conflicts = [];
  if (/["$`\\\n]/.test(root)) conflicts.push({ path: root, reason: 'contains a character that cannot be quoted in a hook command' });
  if (notDirectory(paths.codexSkills)) conflicts.push({ path: paths.codexSkills, reason: 'is not a directory' });
  if (notDirectory(dirname(paths.codexHooks))) conflicts.push({ path: dirname(paths.codexHooks), reason: 'is not a directory' });
  const links = skills.map((name) => join(paths.codexSkills, name));
  for (const link of links) {
    if (lstatOrNull(link) && !isOwnedLink(link, paths.data)) {
      conflicts.push({ path: link, reason: 'already exists and is not a Qualflare install link; move it away to install' });
    }
  }
  const read = readHooksFile(paths.codexHooks);
  if (read.error) conflicts.push({ path: paths.codexHooks, reason: read.error });

  const groups = codexHookGroups(root);
  const record = { version, skills: links, hooksFile: paths.codexHooks };
  const apply = (now) => {
    const changes = [];
    for (const [i, link] of links.entries()) {
      const target = join(root, 'skills', skills[i]);
      if (setLink(link, target)) changes.push(`linked ${link} -> ${target}`);
    }
    for (const link of prev?.skills ?? []) {
      if (!links.includes(link) && isOwnedLink(link, paths.data)) {
        unlinkSync(link);
        changes.push(`removed ${link}`);
      }
    }
    const merged = mergeHooks(read.doc, groups);
    if (merged.changed) changes.push(...writeHooks(paths.codexHooks, read, merged.doc, now));
    return { changes, notices: codexNotices(merged.events, groups) };
  };
  return { conflicts, apply, record };
}

export function planCodexUninstall({ paths, prev }) {
  const conflicts = [];
  const hooksFile = prev.hooksFile ?? paths.codexHooks;
  const read = readHooksFile(hooksFile);
  if (read.error) conflicts.push({ path: hooksFile, reason: read.error });
  const apply = (now) => {
    const changes = [];
    for (const link of prev.skills ?? []) {
      if (isOwnedLink(link, paths.data)) {
        unlinkSync(link);
        changes.push(`removed ${link}`);
      }
    }
    const merged = mergeHooks(read.doc, {});
    if (merged.changed) changes.push(...writeHooks(hooksFile, read, merged.doc, now));
    return { changes };
  };
  return { conflicts, apply };
}

/** Installed state of the Codex registration, for `status`. */
export function codexStatus({ paths, record, root }) {
  const read = readHooksFile(record.hooksFile ?? paths.codexHooks);
  const want = codexHookGroups(root);
  const hooksOk = !read.error && Object.entries(want).every(([e, gs]) =>
    gs.every((g) => (read.doc.hooks?.[e] ?? []).some((have) => isDeepStrictEqual(have, g))));
  const skillsOk = (record.skills ?? []).every((link) => isOwnedLink(link, paths.data) && existsSync(link));
  return {
    version: record.version,
    skills: record.skills ?? [],
    hooksFile: record.hooksFile,
    ok: existsSync(root) && skillsOk && hooksOk,
  };
}
