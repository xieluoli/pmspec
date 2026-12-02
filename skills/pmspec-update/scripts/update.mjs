import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { link, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  acquireInstallLock, blockedDirectory, collectPackage, isManagedTarget, manifestRelative, parseManifest, statIfPresent,
} from '../../pmspec-init/scripts/inventory.mjs';

const officialUpstream = 'https://github.com/xieluoli/pmspec.git';
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const usage = '用法：node update.mjs --host claude|codex --workspace <需求仓> [--source <Git 工作区> | --upstream <GitHub HTTPS 仓库>] [--baseline <旧版 Git 工作区>] [--revision <提交>] [--check]';

function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--check' && !options.check) {
      options.check = true;
    } else if (['--host', '--workspace', '--source', '--upstream', '--baseline', '--revision'].includes(arg) &&
        !Object.hasOwn(options, arg.slice(2))) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(usage);
      options[arg.slice(2)] = value;
    } else {
      throw new Error(usage);
    }
  }
  if (!['claude', 'codex'].includes(options.host) || !options.workspace || (options.source && options.upstream) ||
      (options.revision && !commitPattern.test(options.revision))) throw new Error(usage);
  if (options.upstream && !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/u.test(options.upstream)) {
    throw new Error('上游须为明确指定的 GitHub HTTPS 仓库地址。');
  }
  return options;
}

function git(args) {
  return execFileSync('git', args, {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  }).trim();
}

function checkout(source, target, hooksPath) {
  // Keep the source and destination workspaces untouched and do not run source hooks.
  git(['-c', `core.hooksPath=${hooksPath}`, 'clone', '--quiet', '--no-local', '--depth=1', '--', source, target]);
  const revision = git(['-C', target, 'rev-parse', 'HEAD']);
  if (!commitPattern.test(revision)) throw new Error('无法核实来源提交。');
  return revision;
}

async function localSource(path) {
  const source = await realpath(path);
  if (git(['-C', source, 'rev-parse', '--show-toplevel']) !== source) {
    throw new Error('本地来源必须是 Git 工作区根目录。');
  }
  return source;
}

function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

async function inspect(workspace, relativePath) {
  const parts = relativePath.split('/');
  let target = workspace;
  for (const part of parts.slice(0, -1)) {
    target = join(target, part);
    const stat = await statIfPresent(target);
    if (!stat) return null;
    if (!stat.isDirectory()) throw new Error('上级路径不是普通目录。');
  }
  const path = join(target, parts.at(-1));
  const stat = await statIfPresent(path);
  if (!stat) return null;
  if (!stat.isFile()) throw new Error('目标不是普通文件。');
  return { bytes: await readFile(path), mode: stat.mode & 0o777 };
}

async function readPackage(directory, host, options) {
  const records = new Map();
  for (const [path, source] of await collectPackage(directory, host, options)) {
    if (!isManagedTarget(path, host)) throw new Error(`套件目标路径无效：${path}`);
    records.set(path, { bytes: await readFile(source), mode: (await lstat(source)).mode & 0o777 });
  }
  return records;
}

function equal(left, right) {
  return left === right || (left !== null && right !== null && left.bytes.equals(right.bytes));
}

async function replace(workspace, path, before, after) {
  if (!equal(await inspect(workspace, path), before)) throw new Error(`并发改动：${path}`);
  const destination = join(workspace, path);
  if (!after) {
    await unlink(destination);
    return;
  }
  const parent = dirname(destination);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.pmspec-write-'));
  try {
    const file = join(staging, 'file');
    await writeFile(file, after.bytes, { mode: after.mode });
    if (!equal(await inspect(workspace, path), before)) throw new Error(`并发改动：${path}`);
    if (before) await rename(file, destination);
    else await link(file, destination);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function applyChanges(workspace, entries) {
  const written = [];
  try {
    for (const entry of entries) {
      await replace(workspace, entry.path, entry.before, entry.after);
      written.push(entry);
    }
  } catch (error) {
    const incomplete = [];
    for (const { path, before, after } of written.reverse()) {
      try {
        await replace(workspace, path, after, before);
      } catch {
        incomplete.push(path);
      }
    }
    if (incomplete.length) throw new Error(`${error.message}\n未恢复路径：${incomplete.join('、')}`);
    throw error;
  }
}

async function pruneEmptySkillDirectories(workspace, changes) {
  const warnings = [];
  for (const { path, after } of changes) {
    const parts = path.split('/');
    if (after || parts[1] !== 'skills') continue;
    while (parts.length > 3) {
      parts.pop();
      const directory = join(workspace, ...parts);
      try {
        if (await blockedDirectory(directory)) break;
        await rmdir(directory);
      } catch (error) {
        if (error.code === 'ENOENT') continue;
        if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') warnings.push(parts.join('/'));
        break;
      }
    }
  }
  return [...new Set(warnings)];
}

async function reconcile(workspace, options, incoming, revision, getBaseline) {
  const { host } = options;
  const manifestPath = manifestRelative(host);
  const manifest = await inspect(workspace, manifestPath);
  const current = manifest ? parseManifest(manifest.bytes.toString('utf8'), host) : {};
  if (manifest && options.baseline) throw new Error('已存在安装清单，无需指定旧版来源。');
  const tracked = new Map(Object.entries(current.files ?? {}));
  const baseline = !manifest && options.baseline ? await getBaseline() : null;
  if (baseline) for (const [path, record] of baseline.files) tracked.set(path, hash(record.bytes));
  const changes = [];
  const conflicts = [];
  const paths = [...new Set([...incoming.keys(), ...tracked.keys()])].sort();
  for (const path of paths) {
    try {
      const before = await inspect(workspace, path);
      const after = incoming.get(path) ?? null;
      if (!before && manifest && tracked.has(path)) {
        conflicts.push({ path, reason: '当前缺少清单记录的文件，请先核对项目删除。' });
        continue;
      }
      if (equal(before, after)) continue;
      if (before && hash(before.bytes) !== tracked.get(path)) {
        conflicts.push({ path, reason: '当前文件与上次安装或可信旧版字节不同，需保留项目改动。' });
      } else {
        changes.push({ path, before, after });
      }
    } catch (error) {
      conflicts.push({ path, reason: error.message });
    }
  }
  const files = Object.fromEntries([...incoming.keys()].sort().map(path => [path, hash(incoming.get(path).bytes)]));
  const nextManifest = { bytes: Buffer.from(JSON.stringify({ schema: 1, host, revision, files }, null, 2) + '\n'), mode: 0o644 };
  const manifestChanged = !equal(manifest, nextManifest);
  let directoryWarnings = [];
  if (!options.check && !conflicts.length) {
    if (manifestChanged) changes.push({ path: manifestPath, before: manifest, after: nextManifest });
    await applyChanges(workspace, changes);
    directoryWarnings = await pruneEmptySkillDirectories(workspace, changes);
  }
  console.info(JSON.stringify({
    host, workspace, check: Boolean(options.check), previousRevision: current.revision ?? baseline?.revision ?? null, revision,
    applied: !options.check && !conflicts.length,
    differences: changes.filter(({ path }) => path !== manifestPath).map(({ path, before, after }) => ({
      path, change: before ? (after ? 'update' : 'remove') : 'add',
    })),
    manifestChanged, conflicts, directoryWarnings,
  }, null, 2));
  if (conflicts.length) process.exitCode = 1;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const workspace = await realpath(options.workspace);
  if (!(await lstat(workspace)).isDirectory()) throw new Error('目标必须是现有目录。');
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'pmspec-update-'));
  try {
    const source = options.source ? await localSource(options.source) : options.upstream ?? officialUpstream;
    const hooksPath = join(temp, 'hooks');
    await mkdir(hooksPath);
    const snapshot = join(temp, 'source');
    const revision = checkout(source, snapshot, hooksPath);
    if (options.revision && options.revision !== revision) throw new Error('来源提交已变化，请重新预检。');
    const incoming = await readPackage(snapshot, options.host, { legacy: Boolean(options.source), strictLegacy: true });
    const getBaseline = async () => {
      const baseline = join(temp, 'baseline');
      const revision = checkout(await localSource(options.baseline), baseline, hooksPath);
      return { revision, files: await readPackage(baseline, options.host, { legacy: true }) };
    };
    if (options.check) {
      await reconcile(workspace, options, incoming, revision, getBaseline);
    } else {
      const releaseLock = await acquireInstallLock(workspace, options.host);
      try {
        await reconcile(workspace, options, incoming, revision, getBaseline);
      } finally {
        await releaseLock();
      }
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
