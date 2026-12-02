// Install, upgrade, uninstall and status for the native Codex and OpenCode integrations.
// Every check runs before the first write; a conflict throws InstallConflict and changes nothing.
// Only paths recorded in <data>/install.json (and owned per paths.mjs) are ever removed.
import { existsSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { VERSION_RE, installPaths, lstatOrNull } from './paths.mjs';
import { copyPackage, packageVersion } from './package.mjs';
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

function validRecord(r) {
  if (r === null || typeof r !== 'object' || r.version !== 1 || r.hosts === null || typeof r.hosts !== 'object') return false;
  return Object.entries(r.hosts).every(([host, h]) => HOSTS.includes(host) && typeof h?.version === 'string' && VERSION_RE.test(h.version));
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

/** Removes version directories that `before` referenced and `after` no longer does. */
function collectGarbage(data, before, after) {
  const used = new Set(Object.values(after.hosts).map((h) => h.version));
  const changes = [];
  for (const version of new Set(Object.values(before.hosts).map((h) => h.version))) {
    if (used.has(version) || !VERSION_RE.test(version)) continue;
    const dir = join(data, version);
    if (!existsSync(dir)) continue;
    rmSync(dir, { recursive: true, force: true });
    changes.push(`removed ${dir}`);
  }
  return changes;
}

function packageConflict(root, version) {
  if (!lstatOrNull(root)) return [];
  try {
    if (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version === version) return [];
  } catch { /* below */ }
  return [{ path: root, reason: `exists but is not a complete qualflare-ai ${version} install; move it away` }];
}

/**
 * Installs or upgrades `host` from the package at `sourceRoot` into `<data>/<version>/`.
 * @returns {Promise<{ version: string, changes: string[], notices: string[] }>}
 */
export async function install({ host, sourceRoot, env = process.env, now = Date.now, platform = process.platform }) {
  assertSupported(host, platform);
  const paths = installPaths(env);
  const version = packageVersion(sourceRoot);
  const root = join(paths.data, version);

  const { record, conflicts } = loadRecord(paths.data);
  conflicts.push(...packageConflict(root, version));
  const prev = record.hosts[host];
  const plan = host === 'codex'
    ? planCodexInstall({ paths, root, version, skills: skillNames(sourceRoot), prev })
    : planOpencodeInstall({ paths, root, version });
  conflicts.push(...plan.conflicts);
  if (conflicts.length) throw new InstallConflict(conflicts);

  const changes = [];
  if (!existsSync(root)) {
    copyPackage(sourceRoot, root);
    changes.push(`installed ${root}`);
  }
  const applied = plan.apply(now);
  changes.push(...applied.changes);
  const next = { version: 1, hosts: { ...record.hosts, [host]: plan.record } };
  if (!isDeepStrictEqual(next, record)) {
    writeRecord(paths.data, next);
    changes.push(`recorded ${recordFile(paths.data)}`);
  }
  changes.push(...collectGarbage(paths.data, record, next));
  return { version, changes, notices: applied.notices };
}

/** Removes `host`'s recorded registration, and version directories no other host uses. */
export async function uninstall({ host, env = process.env, now = Date.now, platform = process.platform }) {
  assertSupported(host, platform);
  const paths = installPaths(env);
  const { record, conflicts } = loadRecord(paths.data);
  if (conflicts.length) throw new InstallConflict(conflicts);
  const prev = record.hosts[host];
  if (!prev) return { changes: [] };
  const plan = host === 'codex' ? planCodexUninstall({ paths, prev }) : planOpencodeUninstall({ paths, prev });
  if (plan.conflicts.length) throw new InstallConflict(plan.conflicts);

  const changes = [...plan.apply(now).changes];
  const hosts = { ...record.hosts };
  delete hosts[host];
  const next = { version: 1, hosts };
  writeRecord(paths.data, next);
  changes.push(Object.keys(hosts).length ? `recorded ${recordFile(paths.data)}` : `removed ${recordFile(paths.data)}`);
  changes.push(...collectGarbage(paths.data, record, next));
  if (!Object.keys(hosts).length) {
    try { rmdirSync(paths.data); } catch { /* not empty or absent: leave it */ }
  }
  return { changes };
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
