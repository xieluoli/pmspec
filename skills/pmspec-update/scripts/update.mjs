import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acquireInstallLock, codexEntrypointPackage, codexGateDelivery, codexGateProbe, collectPackage, findAgentNameConflicts,
  gateOptIn, inspectInstallLock,
  isManagedTarget, manifestRelative, parseManifest, planCodexEntrypoint, xxieEntrypointName, xxieGitDirectory,
} from '../../pmspec-init/scripts/inventory.mjs';
import { hash, planFiles } from './plan.mjs';
import { applyJournaled, equalState, hasJournal, inspectTarget, recoverJournal } from './transaction.mjs';

const officialUpstream = 'https://github.com/xieluoli/pmspec.git';
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const usage = '用法：node update.mjs --host claude|codex --workspace <需求仓> [--recover | [--source <Git 工作区> | --upstream <GitHub HTTPS 仓库>] [--baseline <旧版 Git 工作区>] [--revision <提交>] [--check]]';

function parseArgs(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    const name = arg.slice(2);
    if (['--check', '--recover'].includes(arg) && !options[name]) {
      options[name] = true;
    } else if (['--host', '--workspace', '--source', '--upstream', '--baseline', '--revision'].includes(arg) &&
        !Object.hasOwn(options, name)) {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error(usage);
      options[name] = value;
    } else {
      throw new Error(usage);
    }
  }
  if (!['claude', 'codex'].includes(options.host) || !options.workspace || (options.source && options.upstream) ||
      (options.revision && !commitPattern.test(options.revision)) ||
      (options.recover && ['check', 'source', 'upstream', 'baseline', 'revision'].some(name => options[name]))) throw new Error(usage);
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

async function readPackage(directory, host, options) {
  const records = new Map();
  for (const [path, source] of await collectPackage(directory, host, options)) {
    if (!isManagedTarget(path, host)) throw new Error(`套件目标路径无效：${path}`);
    records.set(path, { kind: 'file', bytes: await readFile(source), mode: (await lstat(source)).mode & 0o777 });
  }
  return records;
}

function legacySubset(incoming, accepted) {
  const selected = new Map();
  for (const [path, digest] of Object.entries(accepted.files)) {
    const entry = incoming.get(path);
    if (!entry || hash(entry.bytes) !== digest) throw new Error(`旧版来源与已接受的迁移基线不一致：${path}`);
    selected.set(path, { ...entry, mode: accepted.modes?.[path] ?? entry.mode });
  }
  return selected;
}

async function reconcile(workspace, options, temp, common) {
  const { host } = options;
  const manifestPath = manifestRelative(host);
  const manifest = await inspectTarget(workspace, manifestPath);
  if (manifest && manifest.kind !== 'file') throw new Error('安装清单须为普通文件。');
  const current = manifest ? parseManifest(manifest.bytes.toString('utf8'), host) : {};
  if (manifest && options.baseline) throw new Error('已存在安装清单，无需指定旧版来源。');
  const source = options.source ? await localSource(options.source) : options.upstream ?? officialUpstream;
  const hooksPath = join(temp, 'hooks');
  await mkdir(hooksPath);
  const snapshot = join(temp, 'source');
  const revision = checkout(source, snapshot, hooksPath);
  if (options.revision && options.revision !== revision) throw new Error('来源提交已变化，请重新预检。');
  const acceptedLegacy = options.source && current.legacyBaseline?.revision === revision ? current.legacyBaseline : null;
  let incoming = await readPackage(snapshot, host, { legacy: Boolean(options.source), strictLegacy: !acceptedLegacy });
  if (acceptedLegacy) incoming = legacySubset(incoming, acceptedLegacy);
  const probe = codexGateProbe(incoming, incoming.get(codexGateDelivery)?.bytes.toString('utf8'));
  if (!probe && gateOptIn(common)) {
    throw new Error('已启用或预览版已选择启用 XXIE。请使用包含完整阶段入口的套件。');
  }

  let baselineRevision;
  const tracked = new Map(Object.entries(current.files ?? {}));
  if (!manifest && options.baseline) {
    const previous = join(temp, 'baseline');
    baselineRevision = checkout(await localSource(options.baseline), previous, hooksPath);
    for (const [path, record] of await readPackage(previous, host, { legacy: true })) tracked.set(path, hash(record.bytes));
  }
  const { installed, preserved, conflicts, entries, differences } = await planFiles(workspace, tracked, incoming, Boolean(manifest));
  conflicts.push(...await findAgentNameConflicts(workspace, host, incoming.keys()));
  const entrypoint = await planCodexEntrypoint(workspace, probe ? incoming.get(codexEntrypointPackage)?.bytes : undefined, {
    common, previousDigest: tracked.get(codexEntrypointPackage),
  });
  if (entrypoint?.conflict) conflicts.push({ path: entrypoint.path, reason: entrypoint.conflict });
  if (entrypoint?.bytes) {
    const { before, bytes } = entrypoint;
    differences.push({ path: entrypoint.path, change: before ? 'update' : 'add' });
    entries.push({ path: xxieEntrypointName, before, after: { kind: 'file', bytes, mode: before?.mode ?? 0o600 } });
  }
  const files = Object.fromEntries([...incoming.keys()].sort().map(path => [path, hash(incoming.get(path).bytes)]));
  const legacyBaseline = current.legacyBaseline ?? (baselineRevision ? {
    revision: baselineRevision,
    files: Object.fromEntries([...installed].map(([path, { digest }]) => [path, digest])),
    modes: Object.fromEntries([...installed].map(([path, { mode }]) => [path, mode])),
  } : undefined);
  const nextManifest = {
    kind: 'file',
    bytes: Buffer.from(JSON.stringify({ schema: 1, host, revision, files, legacyBaseline }, null, 2) + '\n'),
    mode: manifest?.mode ?? (0o666 & ~process.umask()),
  };
  const manifestChanged = !equalState(manifest, nextManifest);
  if (options.check) await checkMaintenanceState(workspace, host, common);
  if (!options.check && !conflicts.length) {
    if (manifestChanged) entries.push({ path: manifestPath, before: manifest, after: nextManifest });
    await applyJournaled(workspace, host, entries, common);
  }
  console.info(JSON.stringify({
    host, workspace, check: Boolean(options.check), previousRevision: current.revision ?? baselineRevision ?? null, revision,
    applied: !options.check && !conflicts.length,
    differences, manifestChanged, conflicts, preserved, xxieEntrypoint: entrypoint?.path, xxieGateProbe: probe,
  }, null, 2));
  if (conflicts.length) process.exitCode = 1;
}

async function checkMaintenanceState(workspace, host, common) {
  for (const directory of new Set([workspace, ...(common ? [common] : [])])) {
    const lock = await inspectInstallLock(directory, host);
    if (lock.status === 'active' || lock.status === 'unknown') throw new Error(`已有升级锁，暂不能预检：${lock.path}`);
  }
  if (await hasJournal(workspace, host, common)) throw new Error('发现未处理的升级记录。先运行 --recover 恢复，预检没有写入项目。');
}

async function runUpdate(workspace, options, common) {
  const temp = await mkdtemp(join(await realpath(tmpdir()), 'pmspec-update-'));
  try {
    await reconcile(workspace, options, temp, common);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const workspace = await realpath(options.workspace);
  if (!(await lstat(workspace)).isDirectory()) throw new Error('目标必须是现有目录。');
  const common = options.host === 'codex' ? xxieGitDirectory(workspace) : null;
  if (options.check) {
    await checkMaintenanceState(workspace, options.host, common);
    await runUpdate(workspace, options, common);
    return;
  }
  const release = await acquireInstallLock(workspace, options.host, common);
  try {
    const recovered = await recoverJournal(workspace, options.host, common);
    if (options.recover) console.info(JSON.stringify({ host: options.host, workspace, recovered }));
    else await runUpdate(workspace, options, common);
  } finally {
    await release();
  }
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
