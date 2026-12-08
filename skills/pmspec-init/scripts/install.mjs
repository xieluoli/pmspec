import { access, link, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  acquireInstallLock, blockedDirectory, codexEntrypointJournalName, codexEntrypointPackage, codexGateDelivery, codexGateProbe, collectSkills,
  findAgentNameConflicts, journalRelative, manifestRelative, packageRoots, parseManifest, planCodexEntrypoint,
  publishCodexEntrypoint, skillNames, statIfPresent, xxieGitDirectory,
} from './inventory.mjs';

const argumentsList = process.argv.slice(2);
const options = {};
for (let index = 0; index < argumentsList.length; index += 1) {
  const argument = argumentsList[index];
  if (argument === '--check' && !options.check) options.check = true;
  else if (['--host', '--workspace'].includes(argument) && !options[argument.slice(2)]) {
    const value = argumentsList[++index];
    if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${argument}`);
    options[argument.slice(2)] = value;
  } else throw new Error(`未知或重复参数：${argument}`);
}
if (!['claude', 'codex'].includes(options.host) || !options.workspace) {
  throw new Error('用法：node install.mjs --host claude|codex --workspace <现有目录> [--check]');
}
const workspace = resolve(options.workspace);
const skillsRoot = fileURLToPath(new URL('../../', import.meta.url));
const roots = packageRoots(skillsRoot, options.host);
const packageFiles = await collectSkills(skillsRoot, options.host);
const workspaceBlocker = await blockedDirectory(workspace);
if (workspaceBlocker) throw new Error(`${workspaceBlocker.reason}：${workspaceBlocker.path}`);
await lstat(workspace); // Both modes require an existing workspace.
const manifestPath = join(workspace, manifestRelative(options.host));
const delivery = packageFiles.get(codexGateDelivery);
const probe = codexGateProbe(packageFiles, delivery && await readFile(delivery, 'utf8'));
const launcher = probe && packageFiles.get(codexEntrypointPackage);
const launcherBytes = launcher && await readFile(launcher);
const common = launcherBytes && xxieGitDirectory(workspace);

function sourceRevision() {
  const sourceRoot = dirname(skillsRoot);
  const git = (...args) => spawnSync('git', ['--no-optional-locks', '-C', sourceRoot, ...args], { encoding: 'utf8' });
  const root = git('rev-parse', '--show-toplevel');
  if (root.status !== 0 || resolve(root.stdout.trim()) !== sourceRoot) return null;
  const status = git('status', '--porcelain', '--untracked-files=all', '--', 'skills');
  if (status.status !== 0 || status.stdout.trim()) return null;
  const head = git('rev-parse', '--verify', 'HEAD');
  return head.status === 0 ? head.stdout.trim() : null;
}

async function planInstallation() {
  const copies = [];
  const sourceHashes = new Map();
  const missingDirectories = new Set();
  const conflictReasons = new Map();
  const extra = [];
  async function compareEntries(source, target) {
    const sourceStat = await lstat(source);
    const targetStat = await statIfPresent(target);
    if (sourceStat.isSymbolicLink() || targetStat?.isSymbolicLink()) {
      conflictReasons.set(target, '不处理符号链接');
      return;
    }
    if (sourceStat.isDirectory()) {
      if (targetStat && !targetStat.isDirectory()) {
        conflictReasons.set(target, '应为目录');
        return;
      }
      if (!targetStat) missingDirectories.add(target);
      const sourceEntries = (await readdir(source)).sort();
      if (targetStat) {
        for (const entry of await readdir(target)) {
          if (!sourceEntries.includes(entry)) extra.push(relative(workspace, join(target, entry)));
        }
      }
      for (const entry of sourceEntries) await compare(join(source, entry), join(target, entry));
    } else {
      if (!sourceStat.isFile() || (targetStat && !targetStat.isFile())) {
        conflictReasons.set(target, '文件类型冲突');
      } else {
        const bytes = await readFile(source);
        const checksum = createHash('sha256').update(bytes).digest('hex');
        sourceHashes.set(relative(workspace, target).split('\\').join('/'), checksum);
        if (targetStat) {
          if (!bytes.equals(await readFile(target))) conflictReasons.set(target, '内容不同');
        } else copies.push({ target, bytes, checksum, mode: sourceStat.mode & 0o777 });
      }
    }
  }
  async function compare(source, target) {
    try {
      await compareEntries(source, target);
    } catch (error) {
      if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
      conflictReasons.set(target, `缺少读取权限（${error.code}）`);
    }
  }
  for (const [source, relativeTarget] of roots) {
    const target = join(workspace, relativeTarget);
    const blocked = await blockedDirectory(dirname(target));
    if (blocked) conflictReasons.set(blocked.path, blocked.reason);
    else await compare(source, target);
  }
  const roleConflicts = await findAgentNameConflicts(workspace, options.host, roots.map(([, target]) => target));
  for (const { path, reason } of roleConflicts) conflictReasons.set(join(workspace, path), reason);
  let manifestMissing = false;
  const blockedManifest = await blockedDirectory(dirname(manifestPath));
  if (blockedManifest) {
    conflictReasons.set(blockedManifest.path, blockedManifest.reason);
  } else {
    const journal = join(workspace, journalRelative(options.host));
    if (await statIfPresent(journal)) conflictReasons.set(journal, '存在未完成的升级事务，请执行 pmspec-update 恢复');
    const stat = await statIfPresent(manifestPath);
    if (!stat) manifestMissing = true;
    else if (!stat.isFile()) conflictReasons.set(manifestPath, '安装记录应为普通文件');
    else {
      try {
        const manifest = parseManifest(await readFile(manifestPath, 'utf8'), options.host);
        for (const { target, checksum } of copies) {
          const key = relative(workspace, target).split('\\').join('/');
          if (manifest.files[key] !== checksum) {
            conflictReasons.set(target, '补缺内容与已安装版本不符，请使用 pmspec-update 更新套件');
          }
        }
      } catch (error) {
        conflictReasons.set(manifestPath, error instanceof SyntaxError ? '安装记录不是有效 JSON' : error.message);
      }
    }
  }
  if (common) {
    const journal = join(common, codexEntrypointJournalName);
    if (await statIfPresent(journal)) conflictReasons.set(journal, '存在未完成的 Git 私有升级事务，请执行 pmspec-update 恢复');
  }
  const entrypoint = await planCodexEntrypoint(workspace, launcherBytes, { common });
  if (entrypoint?.conflict) conflictReasons.set(entrypoint.path, entrypoint.conflict);
  const conflicts = [...conflictReasons].map(([path, reason]) => ({ path: relative(workspace, path), reason }));
  const missing = [...missingDirectories, ...copies.map(copy => copy.target), ...(manifestMissing ? [manifestPath] : [])]
    .map(path => relative(workspace, path)).sort();
  if (entrypoint?.missing) missing.push(entrypoint.path);
  const blocked = conflicts.length > 0 || extra.length > 0;
  return {
    copies, sourceHashes, missingDirectories, manifestMissing, missing, conflicts, extra, blocked, entrypoint,
    newFiles: copies.length + Number(manifestMissing) + Number(Boolean(entrypoint?.missing)),
  };
}

async function publishFile(target, bytes, mode) {
  const parent = dirname(target);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.pmspec-install-'));
  try {
    const temporary = join(staging, 'file');
    await writeFile(temporary, bytes, { mode });
    await link(temporary, target);
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function install({ copies, sourceHashes, missingDirectories, manifestMissing, missing, entrypoint }) {
  // Check the closest existing parent of every planned addition before writing.
  const parents = new Set();
  for (const path of missing) {
    let parent = dirname(resolve(workspace, path));
    while (!(await statIfPresent(parent))) parent = dirname(parent);
    parents.add(parent);
  }
  for (const parent of parents) await access(parent, constants.W_OK | constants.X_OK);
  const manifest = manifestMissing ? {
    schema: 1,
    host: options.host,
    revision: sourceRevision(),
    files: Object.fromEntries(sourceHashes),
  } : null;
  for (const directory of missingDirectories) await mkdir(directory, { recursive: true });
  for (const { target, bytes, mode } of copies) await publishFile(target, bytes, mode);
  await publishCodexEntrypoint(entrypoint);
  if (manifest) await publishFile(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 0o644);
}
let plan = await planInstallation();
if (!options.check && !plan.blocked && plan.newFiles) {
  const release = await acquireInstallLock(workspace, options.host, common);
  try {
    plan = await planInstallation();
    if (!plan.blocked && plan.newFiles) await install(plan);
  } finally {
    await release();
  }
}

const { missing, conflicts, extra, blocked, newFiles } = plan;
const agentTargets = roots.filter(([, target]) => !target.includes('/skills/')).map(([, target]) => join(workspace, target));
console.info(JSON.stringify({
  host: options.host,
  workspace,
  mode: options.check ? '预检，不写入' : '部署',
  skills: skillNames(),
  agent: agentTargets[0],
  agents: agentTargets,
  manifest: manifestPath,
  newFiles,
  differences: { missing, conflicts, extra: extra.sort() },
  xxieEntrypoint: plan.entrypoint?.path,
  xxieGateProbe: probe,
  runtimeDiscovery: '未验证；需宿主技能发现与独立 Agent 冒烟',
}, null, 2));
if (blocked) {
  console.error('目标存在冲突或额外内容，未写入。请核对 differences。');
  process.exitCode = 1;
}
