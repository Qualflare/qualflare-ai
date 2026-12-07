// Codex registration: skill symlinks in ~/.agents/skills and hook groups in $CODEX_HOME/hooks.json.
// Codex keeps hook trust per positional key `<hooks.json>:<event>:<group>:<handler>` in config.toml,
// so Qualflare groups are appended after the user's on first install, replaced in place on
// upgrade, and removed alone on uninstall. A handler is ours only when its command is exactly
// `node "<data>/<semver>/codex/hooks.mjs"`; a group mixing ours with the user's handlers keeps
// the user's and loses ours. config.toml is never read or written.
import {
  existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync,
  symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { VERSION_RE, blockedDir, isOwnedLink, lstatOrNull } from './paths.mjs';

const handler = (command, timeout) => ({ type: 'command', command, timeout });

/**
 * One group per event, each with one handler running `<root>/codex/hooks.mjs`. No SessionEnd
 * (R5): state is pruned by age, and an older install's SessionEnd group is removed on upgrade
 * as a Qualflare group with no counterpart.
 */
export function codexHookGroups(root) {
  const command = `node "${join(root, 'codex', 'hooks.mjs')}"`;
  return {
    // No `resume`: Codex replays the persisted context on resume (R2).
    SessionStart: [{ matcher: 'startup|clear|compact', hooks: [handler(command, 10)] }],
    PostToolUse: [{ matcher: '^apply_patch$', hooks: [handler(command, 10)] }],
    Stop: [{ hooks: [handler(command, 10)] }],
  };
}

/** True only for the command handler an install under `data` writes: `node "<data>/<semver>/codex/hooks.mjs"`. */
export function isQualflareHandler(handler, data) {
  if (handler?.type !== 'command' || typeof handler.command !== 'string') return false;
  const root = /^node "([^"]*)\/codex\/hooks\.mjs"$/.exec(handler.command)?.[1];
  if (root === undefined) return false;
  const version = basename(root);
  return VERSION_RE.test(version) && handler.command === `node "${join(data, version, 'codex', 'hooks.mjs')}"`;
}

/** 'pure' when every handler is ours, 'mixed' when only some are, 'none' otherwise. */
function classifyGroup(group, data) {
  const list = Array.isArray(group?.hooks) ? group.hooks : [];
  const ours = list.filter((h) => isQualflareHandler(h, data)).length;
  if (!ours) return 'none';
  return ours === list.length ? 'pure' : 'mixed';
}

// A command that still looks like a Qualflare Codex hook after merging (another data dir):
// `.../qualflare-ai/<semver>/codex/hooks.mjs`. A checkout path has no version segment and is the
// user's own hook (AI-019), so it is never reported.
const QUALFLARE_COMMAND = /qualflare-ai\/([^/"]+)\/codex\/hooks\.mjs/;
const looksQualflare = (command) => {
  const m = QUALFLARE_COMMAND.exec(command);
  return !!m && VERSION_RE.test(m[1]);
};

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * `text` is the raw file (BOM included): the backup and the pre-rename comparison use it. A
 * leading BOM is ignored for parsing, and a whitespace-only file counts as `{}` (no hooks).
 * @returns {{ exists: boolean, text?: string, doc?: object, error?: string }}
 */
export function readHooksFile(file) {
  if (!lstatOrNull(file)) return { exists: false, doc: { hooks: {} } };
  let text;
  let doc;
  try {
    text = readFileSync(file, 'utf8');
    const json = text.replace(/^\uFEFF/, '');
    doc = json.trim() === '' ? {} : JSON.parse(json);
  } catch (err) {
    return { exists: true, error: err instanceof SyntaxError ? 'is not valid JSON; fix it or move it away' : `cannot be read (${err.code ?? err.message})` };
  }
  const valid = isPlainObject(doc) && (doc.hooks === undefined || (isPlainObject(doc.hooks) && Object.values(doc.hooks).every(Array.isArray)));
  if (!valid) return { exists: true, error: 'does not have the Codex shape {"hooks": {"<Event>": [...]}}; fix it or move it away' };
  return { exists: true, text, doc };
}

/**
 * Replaces pure Qualflare groups in place (pairwise per event), strips our handlers from mixed
 * groups (the group stays), appends missing groups after all existing ones, and removes surplus
 * pure ones. User groups are never moved before ours.
 * @returns {{ doc: object, changed: boolean, events: string[], mixed: string[], leftovers: string[] }}
 *   `events`: desired events added or changed; `mixed`: events where a mixed group was stripped;
 *   `leftovers`: remaining commands of the form `.../qualflare-ai/<semver>/codex/hooks.mjs` that
 *   are not this install's.
 */
export function mergeHooks(doc, desired, data) {
  const hooks = { ...(doc.hooks ?? {}) };
  const events = [];
  const mixed = [];
  let changed = false;
  for (const event of new Set([...Object.keys(hooks), ...Object.keys(desired)])) {
    const list = hooks[event] ?? [];
    const want = desired[event] ?? [];
    const next = [...list];
    let eventChanged = false;
    let k = 0;
    list.forEach((group, i) => {
      const kind = classifyGroup(group, data);
      if (kind === 'none') return;
      if (kind === 'mixed') {
        next[i] = { ...group, hooks: group.hooks.filter((h) => !isQualflareHandler(h, data)) };
        eventChanged = true;
        if (!mixed.includes(event)) mixed.push(event);
        return;
      }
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
  const leftovers = [];
  for (const list of Object.values(hooks)) {
    for (const group of list) {
      for (const h of Array.isArray(group?.hooks) ? group.hooks : []) {
        if (typeof h?.command === 'string' && looksQualflare(h.command) && !isQualflareHandler(h, data)
          && !leftovers.includes(h.command)) leftovers.push(h.command);
      }
    }
  }
  return { doc: { ...doc, hooks }, changed, events, mixed, leftovers };
}

/**
 * `doc` serialized the way `text` (the current file) is: its indentation (none for a
 * one-line file) and its trailing newline. A new file is 2-space JSON with a newline.
 */
export function formatLike(text, doc) {
  if (text === undefined) return `${JSON.stringify(doc, null, 2)}\n`;
  const indent = text.trimEnd().includes('\n') ? (/^([ \t]+)\S/m.exec(text)?.[1] ?? '  ') : '';
  return JSON.stringify(doc, null, indent) + (text.endsWith('\n') ? '\n' : '');
}

/** True when some other group comes after a pure Qualflare group in the same event (removal shifts its trust key). */
export function userGroupsFollowOurs(doc, data) {
  return Object.values(doc?.hooks ?? {}).some((list) => {
    const pure = list.map((g) => classifyGroup(g, data) === 'pure');
    const first = pure.indexOf(true);
    return first >= 0 && pure.slice(first + 1).includes(false);
  });
}

// `<file>.qualflare-backup-<ISO time>[-<n>]`, the names writeHooks gives its backups.
const BACKUP_SUFFIX = /^\.qualflare-backup-(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)(?:-(\d+))?$/;

/** The backups writeHooks made of `file`, oldest first. */
function listBackups(file) {
  const dir = dirname(file);
  const name = basename(file);
  let entries;
  try { entries = readdirSync(dir); } catch { return []; }
  return entries
    .filter((n) => n.startsWith(name))
    .map((n) => ({ n, m: BACKUP_SUFFIX.exec(n.slice(name.length)) }))
    .filter(({ m }) => m)
    .sort((a, b) => (a.m[1] === b.m[1] ? Number(a.m[2] ?? 0) - Number(b.m[2] ?? 0) : (a.m[1] < b.m[1] ? -1 : 1)))
    .map(({ n }) => join(dir, n));
}

/** Removes all but the newest `keep` backups of `file`. @returns {string[]} the paths removed */
export function pruneBackups(file, keep = 2) {
  const backups = listBackups(file);
  const removed = backups.slice(0, Math.max(0, backups.length - keep));
  for (const path of removed) rmSync(path, { force: true });
  return removed;
}

/**
 * Backs up the current file (with its mode), then writes `doc` atomically through any symlink,
 * and keeps only the newest two backups (AI-013).
 * Aborts when the file changed since `read` (the plan), so a concurrent edit is never lost.
 */
function writeHooks(file, read, doc, now) {
  const changes = [];
  const target = read.exists ? realpathSync(file) : file;
  if (read.exists) {
    const stamp = new Date(now()).toISOString();
    const mode = statSync(target).mode & 0o777;
    for (let n = 0; ; n++) {
      const backup = `${file}.qualflare-backup-${stamp}${n ? `-${n}` : ''}`;
      try {
        writeFileSync(backup, read.text, { flag: 'wx', mode });
        changes.push(`backed up ${file} to ${backup}`);
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }
  mkdirSync(dirname(target), { recursive: true });
  const tmp = `${target}.qualflare-tmp-${process.pid}-${randomUUID()}`;
  writeFileSync(tmp, formatLike(read.exists ? read.text : undefined, doc), { flag: 'wx', mode: read.exists ? statSync(target).mode & 0o777 : 0o644 });
  if (changedSince(target, read)) {
    unlinkSync(tmp);
    throw new Error(`${file} changed while the installer was running; run it again`);
  }
  renameSync(tmp, target);
  changes.push(`updated ${file}`);
  changes.push(...pruneBackups(file).map((path) => `removed ${path}`));
  return changes;
}

/** True when `file` no longer holds the text `read` saw (or exists now and did not then). */
function changedSince(file, read) {
  if (!read.exists) return !!lstatOrNull(file);
  try { return readFileSync(file, 'utf8') !== read.text; } catch { return true; }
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

export const CODEX_NOTICE_HEADER = 'Added or changed Codex hooks (not trusted yet):';
export const CODEX_NOTICE_FOOTER = 'Open Codex and run /hooks to review and trust each Qualflare hook listed above.';
export const CODEX_UNINSTALL_NOTICE = 'Removing the Qualflare hooks moved hook groups that came after them, so Codex may ask you to review those hooks again in /hooks.';
export const CODEX_RESTART_NOTICE = 'Restart any open Codex session: it keeps running the previous hook command until you do. The previous version stays installed until your next install.';
export const CODEX_MIXED_NOTICE = 'A hook group you edited contained a Qualflare hook; only the Qualflare hook was removed or replaced. Your hooks stay, but Codex may ask you to review them again in /hooks.';

export function codexLeftoverNotice(commands) {
  return [
    'Could not remove these Qualflare hook commands (they point at a different install location); delete them by hand:',
    ...commands.map((c) => `  ${c}`),
  ].join('\n');
}

/** The mixed-group and leftover notices for one or more merge results. */
function mergeNotices(...results) {
  const notices = [];
  if (results.some((r) => r.mixed.length)) notices.push(CODEX_MIXED_NOTICE);
  const leftovers = [...new Set(results.flatMap((r) => r.leftovers))];
  if (leftovers.length) notices.push(codexLeftoverNotice(leftovers));
  return notices;
}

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
  for (const dir of [paths.codexSkills, dirname(paths.codexHooks)]) {
    const blocked = blockedDir(dir);
    if (blocked && !conflicts.some((c) => c.path === blocked.path)) conflicts.push(blocked);
  }
  const links = skills.map((name) => join(paths.codexSkills, name));
  for (const link of links) {
    if (lstatOrNull(link) && !isOwnedLink(link, paths.data)) {
      conflicts.push({ path: link, reason: 'already exists and is not a Qualflare install link; move it away to install' });
    }
  }
  const read = readHooksFile(paths.codexHooks);
  if (read.error) conflicts.push({ path: paths.codexHooks, reason: read.error });
  // CODEX_HOME changed since the last install: the old file's Qualflare groups would run a
  // version directory this install garbage-collects, so they are removed (user groups kept).
  const oldFile = prev?.hooksFile && prev.hooksFile !== paths.codexHooks && !sameFile(prev.hooksFile, paths.codexHooks)
    ? prev.hooksFile : null;
  const oldRead = oldFile ? readHooksFile(oldFile) : null;

  const groups = codexHookGroups(root);
  const record = { version, skills: links, hooksFile: paths.codexHooks };
  const apply = (now, step = () => {}) => {
    const changes = [];
    step('links');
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
    step('hooks');
    const merged = mergeHooks(read.doc, groups, paths.data);
    if (merged.changed) changes.push(...writeHooks(paths.codexHooks, read, merged.doc, now));
    const notices = codexNotices(merged.events, groups);
    const results = [merged];
    if (oldRead?.error) {
      notices.push(`Could not remove the old Qualflare hooks from ${oldFile} (it ${oldRead.error}); delete the groups whose command runs qualflare-ai/<version>/codex/hooks.mjs by hand.`);
    } else if (oldRead?.exists) {
      const stripped = mergeHooks(oldRead.doc, {}, paths.data);
      results.push(stripped);
      if (stripped.changed) {
        changes.push(...writeHooks(oldFile, oldRead, stripped.doc, now));
        if (userGroupsFollowOurs(oldRead.doc, paths.data)) notices.push(CODEX_UNINSTALL_NOTICE);
      }
    }
    notices.push(...mergeNotices(...results));
    // Open sessions keep the old command until restarted; index.mjs keeps its directory (R4).
    if (prev && prev.version !== version) notices.push(CODEX_RESTART_NOTICE);
    return { changes, notices };
  };
  return { conflicts, apply, record };
}

function sameFile(a, b) {
  try { return realpathSync(a) === realpathSync(b); } catch { return false; }
}

export function planCodexUninstall({ paths, prev }) {
  const conflicts = [];
  const hooksFile = prev.hooksFile ?? paths.codexHooks;
  const read = readHooksFile(hooksFile);
  if (read.error) conflicts.push({ path: hooksFile, reason: read.error });
  const apply = (now, step = () => {}) => {
    const changes = [];
    step('links');
    for (const link of prev.skills ?? []) {
      if (isOwnedLink(link, paths.data)) {
        unlinkSync(link);
        changes.push(`removed ${link}`);
      }
    }
    step('hooks');
    const merged = mergeHooks(read.doc, {}, paths.data);
    const notices = [];
    if (merged.changed) {
      changes.push(...writeHooks(hooksFile, read, merged.doc, now));
      if (userGroupsFollowOurs(read.doc, paths.data)) notices.push(CODEX_UNINSTALL_NOTICE);
    }
    notices.push(...mergeNotices(merged));
    changes.push(...listBackups(hooksFile).map((path) => `kept backup ${path}`));
    return { changes, notices };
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
