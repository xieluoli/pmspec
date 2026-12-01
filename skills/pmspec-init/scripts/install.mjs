import { access, copyFile, lstat, mkdir, readFile, readdir } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const skillNames = ['pmspec-init', 'pmspec-explore', 'pmspec-propose', 'pmspec-apply-artifacts', 'pmspec-apply', 'pmspec-review'];
const skillDirectory = options.host === 'claude' ? '.claude/skills' : '.agents/skills';
const agentSource = join(skillsRoot, 'pmspec-apply/agents', options.host === 'claude' ? 'prototype-review.md' : 'prototype-review.toml');
const agentTarget = join(workspace, options.host === 'claude' ? '.claude/agents/prototype-review.md' : '.codex/agents/prototype-review.toml');
async function statIfPresent(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
// Check ancestors in order so lstat never descends through a discovered link.
async function blockedDirectory(path) {
  const parent = dirname(path);
  if (parent !== path) {
    const blocked = await blockedDirectory(parent);
    if (blocked) return blocked;
  }
  try {
    const stat = await statIfPresent(path);
    if (stat && !stat.isDirectory()) return { path, reason: '目录不是普通目录或含符号链接' };
  } catch (error) {
    if (error.code !== 'EACCES' && error.code !== 'EPERM') throw error;
    return { path, reason: `目录不可读（${error.code}）` };
  }
  return null;
}
const workspaceBlocker = await blockedDirectory(workspace);
if (workspaceBlocker) throw new Error(`${workspaceBlocker.reason}：${workspaceBlocker.path}`);
await lstat(workspace); // Both modes require an existing workspace.
const requiredFiles = [
  ...skillNames.flatMap((name) => [`${name}/SKILL.md`, `${name}/agents/openai.yaml`]),
  'pmspec-init/scripts/install.mjs',
  'pmspec-init/references/design-system.md',
  'pmspec-init/templates/design/DESIGN.md',
  'pmspec-init/templates/design/foundations.md',
  'pmspec-init/templates/design/components.md',
  'pmspec-init/templates/design/patterns.md',
  'pmspec-init/templates/design/brand.md',
  'pmspec-explore/references/mindline.md',
  'pmspec-explore/references/readiness.md',
  'pmspec-propose/references/requirement.md',
  'pmspec-propose/references/module-agents.md',
  'pmspec-propose/scripts/prepare-module-agents.mjs',
  'pmspec-propose/templates/proposal.md',
  'pmspec-apply-artifacts/assets/example.html',
  'pmspec-apply-artifacts/references/board.md',
  'pmspec-apply-artifacts/references/annotations.md',
  'pmspec-apply/agents/prototype-review.md',
  'pmspec-apply/agents/prototype-review.toml',
  'pmspec-apply/assets/example.html',
  'pmspec-apply/assets/template.html',
  'pmspec-apply/assets/theme.css',
  'pmspec-apply/assets/shared.css',
  'pmspec-apply/assets/prototype.js',
  'pmspec-apply/scripts/browser-checks.js',
  'pmspec-apply/scripts/check-review.mjs',
  'pmspec-apply/scripts/embed-assets.mjs',
  'pmspec-apply/scripts/inspect-html.mjs',
  'pmspec-apply/scripts/preview.mjs',
  'pmspec-apply/references/runtime.md',
  'pmspec-apply/references/design-context.md',
  'pmspec-apply/references/delivery.md',
  'pmspec-apply/references/incremental-review.md',
  'pmspec-apply/references/default-design.md',
  'pmspec-apply/references/prototype.md',
  'pmspec-apply/references/annotations.md',
  'pmspec-apply/references/review-checklist.md',
  'pmspec-apply/references/verification-harness.md',
];
const invalidSources = [];
for (const requiredFile of requiredFiles) {
  const path = join(skillsRoot, requiredFile);
  if (await blockedDirectory(dirname(path)) || !(await statIfPresent(path))?.isFile()) invalidSources.push(requiredFile);
}
if (invalidSources.length) throw new Error(`来源不完整：\n${invalidSources.join('\n')}`);
const copies = [];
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
    } else if (targetStat) {
      if (!(await readFile(source)).equals(await readFile(target))) conflictReasons.set(target, '内容不同');
    } else copies.push({ source, target });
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
const roots = skillNames.map(name => [join(skillsRoot, name), join(workspace, skillDirectory, name)]);
roots.push([agentSource, agentTarget]);
for (const [source, target] of roots) {
  const blocked = await blockedDirectory(dirname(target));
  if (blocked) conflictReasons.set(blocked.path, blocked.reason);
  else await compare(source, target);
}
const conflicts = [...conflictReasons].map(([path, reason]) => ({ path: relative(workspace, path), reason }));
const missing = [...missingDirectories, ...copies.map(copy => copy.target)].map(path => relative(workspace, path)).sort();
const blocked = conflicts.length > 0 || extra.length > 0;
if (!options.check && !blocked) {
  // Check the closest existing parent of every planned addition before writing.
  const parents = new Set();
  for (const path of missing) {
    let parent = dirname(join(workspace, path));
    while (!(await statIfPresent(parent))) parent = dirname(parent);
    parents.add(parent);
  }
  for (const parent of parents) await access(parent, constants.W_OK | constants.X_OK);
  for (const directory of missingDirectories) await mkdir(directory, { recursive: true });
  for (const { source, target } of copies) {
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target, constants.COPYFILE_EXCL);
  }
}
console.info(JSON.stringify({
  host: options.host,
  workspace,
  mode: options.check ? '预检，不写入' : '部署',
  skills: skillNames,
  agent: agentTarget,
  newFiles: copies.length,
  differences: { missing, conflicts, extra: extra.sort() },
  runtimeDiscovery: '未验证；需宿主技能发现与独立 Agent 冒烟',
}, null, 2));
if (blocked) {
  console.error('目标存在冲突或额外内容，未写入。请核对 differences。');
  process.exitCode = 1;
}
