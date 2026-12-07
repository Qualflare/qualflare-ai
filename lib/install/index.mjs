// Install, upgrade, uninstall and status for the native Codex and OpenCode integrations.
// Every check runs before the first write; a conflict throws InstallConflict and changes nothing.
// Only paths recorded in <data>/install.json (and owned per paths.mjs) are ever removed.
// install.json also records a sha256 per installed file, so a user-edited file is reported
// as a conflict instead of being deleted by an upgrade or uninstall (spec: Installation).
// An upgrade keeps the version it replaced (install.json `previous`) until the next upgrade or
// uninstall, because open Codex sessions and the OpenCode service still run it (R4).
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { VERSION_RE, installPaths, lstatOrNull } from './paths.mjs';
import { checkTree, copyPackage, hashTree, packageVersion, sha256 } from './package.mjs';
import { withLock } from './lock.mjs';
import { codexStatus, planCodexInstall, planCodexUninstall, skillNames } from './codex.mjs';
import { opencodeStatus, planOpencodeInstall, planOpencodeUninstall } from './opencode.mjs';

export const HOSTS = ['codex', 'opencode'];

export class InstallConflict extends Error {
  /** @param {Array<{ path: string, reason: string }>} conflicts */
  constructor(conflicts) {
    super(['Nothing was changed. Resolve these conflicts and run the installer again:',
      ...conflicts.map((c) => `  ${c.path}: ${c.reason}`)].join('\n'));
    this.name = 'InstallConflict';
    this.conflicts = conflicts;
    this.paths = conflicts.map((c) => c.path);
  }
}

function assertSupported(host, platform) {
  if (platform === 'win32') throw new Error('Windows is not supported yet');
  if (!HOSTS.includes(host)) throw new Error(`Unknown host "${host}"; use --host codex or --host opencode`);
}

const recordFile = (data) => join(data, 'install.json');
const emptyRecord = () => ({ version: 1, hosts: {} });

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const absPath = (v) => typeof v === 'string' && isAbsolute(v);
const optional = (v, ok) => v === undefined || ok(v);

/** The recorded paths drive deletes and writes, so each must be an absolute path (R7: not necessarily installPaths()). */
const HOST_FIELDS = {
  codex: (h) => optional(h.skills, (s) => Array.isArray(s) && s.every(absPath)) && optional(h.hooksFile, absPath),
  opencode: (h) => optional(h.link, absPath),
};

function validRecord(r) {
  if (!isPlainObject(r) || r.version !== 1 || !isPlainObject(r.hosts)) return false;
  if (!optional(r.previous, (p) => Array.isArray(p) && p.every((v) => typeof v === 'string' && VERSION_RE.test(v)))) return false;
  if (r.packages !== undefined && !(isPlainObject(r.packages) && Object.entries(r.packages).every(([v, files]) =>
    VERSION_RE.test(v) && isPlainObject(files) && Object.values(files).every((h) => typeof h === 'string')))) return false;
  return Object.entries(r.hosts).every(([host, h]) => HOSTS.includes(host) && isPlainObject(h)
    && typeof h.version === 'string' && VERSION_RE.test(h.version) && HOST_FIELDS[host](h));
}

const usedVersions = (hosts) => new Set(Object.values(hosts).map((h) => h.version));

/** The record for `hosts` and `previous`, keeping file hashes only for the versions they name. */
function makeRecord(hosts, packages, previous = []) {
  const keep = new Set([...usedVersions(hosts), ...previous]);
  const kept = Object.fromEntries(Object.entries(packages ?? {}).filter(([v]) => keep.has(v)));
  return {
    version: 1,
    hosts,
    ...(previous.length ? { previous } : {}),
    ...(Object.keys(kept).length ? { packages: kept } : {}),
  };
}

/** Versions `before` uses and `after` does not. */
const droppedVersions = (before, after) => {
  const used = usedVersions(after.hosts);
  return [...usedVersions(before.hosts)].filter((v) => !used.has(v));
};

/** `record.previous` without the versions `hosts` use again. */
const unusedPrevious = (record, hosts) => {
  const used = usedVersions(hosts);
  return (record.previous ?? []).filter((v) => !used.has(v));
};

const EDITED_DELETE = (verb) => `was edited after install, and ${verb} would delete its version directory; `
  + 'copy your changes elsewhere, then restore the original or remove the file, and run the installer again';
const EDITED_REUSE = 'was edited after install; restore the original or remove the file (the installer puts the original back), then run the installer again';

/** User-edited files in version directories that `verb` would delete. */
function editedInDropped(data, record, versions, verb) {
  return versions.flatMap((v) => {
    const manifest = record.packages?.[v];
    const dir = join(data, v);
    if (!manifest || !existsSync(dir)) return [];
    return checkTree(dir, manifest).modified.map((path) => ({ path, reason: EDITED_DELETE(verb) }));
  });
}

/** @returns {{ record: object, conflicts: Array<{ path: string, reason: string }> }} */
function loadRecord(data) {
  const conflicts = [];
  if (lstatOrNull(data) && !statSync(data).isDirectory()) {
    conflicts.push({ path: data, reason: 'is not a directory' });
    return { record: emptyRecord(), conflicts };
  }
  const file = recordFile(data);
  if (!lstatOrNull(file)) return { record: emptyRecord(), conflicts };
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    if (validRecord(record)) return { record, conflicts };
  } catch { /* below */ }
  conflicts.push({ path: file, reason: 'is not a valid Qualflare install record; fix it or move it away' });
  return { record: emptyRecord(), conflicts };
}

function writeRecord(data, record) {
  const file = recordFile(data);
  if (!Object.keys(record.hosts).length) {
    rmSync(file, { force: true });
    return;
  }
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(tmp, file);
}

/** Removes the directories of `versions` (no host uses them any more). */
function collectGarbage(data, versions) {
  const changes = [];
  for (const version of versions) {
    if (!VERSION_RE.test(version)) continue;
    const dir = join(data, version);
    if (!existsSync(dir)) continue;
    rmSync(dir, { recursive: true, force: true });
    changes.push(`removed ${dir}`);
  }
  return changes;
}

// copyPackage's temporary copy, `<version>.tmp-<pid>-<ms>`, left behind when a run was killed.
const PACKAGE_TMP = /^[^/]+\.tmp-\d+-\d+$/;

/** Removes leftover temporary package copies. Runs under the lock, so no other run's copy is in progress. */
function sweepTmp(data) {
  let names;
  try { names = readdirSync(data); } catch { return []; }
  return names.filter((n) => PACKAGE_TMP.test(n)).map((n) => {
    rmSync(join(data, n), { recursive: true, force: true });
    return `removed ${join(data, n)}`;
  });
}

function packageConflict(root, version) {
  if (!lstatOrNull(root)) return [];
  try {
    if (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version === version) return [];
  } catch { /* below */ }
  return [{ path: root, reason: `exists but is not a complete qualflare-ai ${version} install; move it away` }];
}

/** `<data>` exists but is not a directory: no lock can be taken there, so report it as a conflict first. */
function assertDataDir(data) {
  if (lstatOrNull(data) && !statSync(data).isDirectory()) throw new InstallConflict([{ path: data, reason: 'is not a directory' }]);
}

const noStep = () => {};

/**
 * Installs or upgrades `host` from the package at `sourceRoot` into `<data>/<version>/`.
 * Record-first (R3): under the install lock, plan, copy the package, write install.json, then
 * apply links and hooks, so a failure during apply leaves a record that uninstall and a re-run use.
 * `step(name)` is a test seam called immediately before the 'record', 'links' and 'hooks' stages.
 * @returns {Promise<{ version: string, changes: string[], notices: string[] }>}
 */
export async function install({
  host, sourceRoot, env = process.env, now = Date.now, platform = process.platform, lockWaitMs, step = noStep,
}) {
  assertSupported(host, platform);
  const paths = installPaths(env);
  const version = packageVersion(sourceRoot);
  assertDataDir(paths.data);
  return withLock(paths.data, () => installLocked({ host, sourceRoot, env, now, step, paths, version }), { waitMs: lockWaitMs });
}

function installLocked({ host, sourceRoot, env, now, step, paths, version }) {
  const root = join(paths.data, version);
  const { record, conflicts } = loadRecord(paths.data);
  const pkgConflicts = packageConflict(root, version);
  conflicts.push(...pkgConflicts);
  const prev = record.hosts[host];
  const plan = host === 'codex'
    ? planCodexInstall({ paths, root, version, skills: skillNames(sourceRoot), prev })
    : planOpencodeInstall({ paths, root, version, env });
  conflicts.push(...plan.conflicts);
  const hosts = { ...record.hosts, [host]: plan.record };
  // An upgrade keeps the versions it replaces as `previous` and deletes the ones the last upgrade
  // kept (R4); a run that replaces nothing (a reinstall, another host) leaves `previous` alone.
  const dropped = droppedVersions(record, { hosts });
  const oldPrevious = unusedPrevious(record, hosts).filter((v) => !dropped.includes(v));
  const remove = dropped.length ? oldPrevious : [];
  const previous = dropped.length ? dropped : oldPrevious;
  conflicts.push(...editedInDropped(paths.data, record, remove, 'this upgrade'));
  const reused = !pkgConflicts.length && existsSync(root) ? record.packages?.[version] : undefined;
  const reuseCheck = reused ? checkTree(root, reused) : { modified: [], missing: [] };
  conflicts.push(...reuseCheck.modified.map((path) => ({ path, reason: EDITED_REUSE })));
  if (conflicts.length) throw new InstallConflict(conflicts);

  const changes = sweepTmp(paths.data);
  if (!existsSync(root)) {
    copyPackage(sourceRoot, root);
    changes.push(`installed ${root}`);
  }
  // Put back installed files the user deleted, when the source has the same content.
  for (const rel of reuseCheck.missing) {
    const from = join(sourceRoot, rel);
    if (!existsSync(from) || sha256(from) !== reused[rel]) continue;
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    copyFileSync(from, join(root, rel));
    changes.push(`restored ${join(root, rel)}`);
  }
  const next = makeRecord(hosts, { ...record.packages, [version]: reused ?? hashTree(root) }, previous);
  // Before the record that stops naming them: a failure here leaves them recorded for a re-run.
  changes.push(...collectGarbage(paths.data, remove));
  step('record');
  if (!isDeepStrictEqual(next, record)) {
    writeRecord(paths.data, next);
    changes.push(`recorded ${recordFile(paths.data)}`);
  }
  const applied = plan.apply(now, step);
  changes.push(...applied.changes);
  return { version, changes, notices: applied.notices };
}

/**
 * Removes `host`'s recorded registration, and version directories no other host uses
 * (the dropped version and every previous one).
 * The record is rewritten only after apply succeeds, so a failed uninstall can be re-run.
 */
export async function uninstall({ host, env = process.env, now = Date.now, platform = process.platform, lockWaitMs, step = noStep }) {
  assertSupported(host, platform);
  const paths = installPaths(env);
  if (!lstatOrNull(paths.data)) return { changes: [], notices: [] };
  assertDataDir(paths.data);
  const result = withLock(paths.data, () => uninstallLocked({ host, now, step, paths }), { waitMs: lockWaitMs });
  if (result.empty) {
    try { rmdirSync(paths.data); } catch { /* not empty or absent: leave it */ }
  }
  return { changes: result.changes, notices: result.notices };
}

function uninstallLocked({ host, now, step, paths }) {
  const { record, conflicts } = loadRecord(paths.data);
  if (conflicts.length) throw new InstallConflict(conflicts);
  const prev = record.hosts[host];
  if (!prev) return { changes: [], notices: [], empty: false };
  const plan = host === 'codex' ? planCodexUninstall({ paths, prev }) : planOpencodeUninstall({ paths, prev });
  const hosts = { ...record.hosts };
  delete hosts[host];
  const next = makeRecord(hosts, record.packages);
  const remove = [...new Set([...droppedVersions(record, next), ...unusedPrevious(record, hosts)])];
  const blocking = [...plan.conflicts, ...editedInDropped(paths.data, record, remove, 'uninstall')];
  if (blocking.length) throw new InstallConflict(blocking);

  const changes = sweepTmp(paths.data);
  const applied = plan.apply(now, step);
  changes.push(...applied.changes);
  step('record');
  writeRecord(paths.data, next);
  changes.push(Object.keys(hosts).length ? `recorded ${recordFile(paths.data)}` : `removed ${recordFile(paths.data)}`);
  changes.push(...collectGarbage(paths.data, remove));
  return { changes, notices: applied.notices, empty: !Object.keys(hosts).length };
}

export async function status({ env = process.env } = {}) {
  const paths = installPaths(env);
  const { record, conflicts } = loadRecord(paths.data);
  const hosts = {};
  for (const [host, rec] of Object.entries(record.hosts)) {
    const root = join(paths.data, rec.version);
    hosts[host] = host === 'codex' ? codexStatus({ paths, record: rec, root }) : opencodeStatus({ paths, record: rec, root });
  }
  return { data: paths.data, hosts, ...(conflicts.length ? { errors: conflicts } : {}) };
}
