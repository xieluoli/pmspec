import { lstat, mkdir, readdir, rmdir } from 'node:fs/promises';
import { dirname, join, posix, relative, resolve } from 'node:path';

const legacySkills = ['pmspec-init', 'pmspec-explore', 'pmspec-propose', 'pmspec-apply-artifacts', 'pmspec-apply', 'pmspec-review'];

export function skillNames(legacy = false) {
  return legacy ? [...legacySkills] : [...legacySkills, 'pmspec-update'];
}

export function manifestRelative(host) {
  return `pmspec/.pmspec-install-${host}.json`;
}

export function isManagedTarget(path, host) {
  if (path.includes('\\') || path.includes('\0')) return false;
  const parts = path.split('/');
  if (parts.some(part => ['', '.', '..'].includes(part))) return false;
  const [root, kind, name] = parts;
  if (parts.length >= 4 && root === (host === 'claude' ? '.claude' : '.agents') &&
      kind === 'skills' && /^pmspec-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) return true;
  const extension = host === 'claude' ? 'md' : 'toml';
  return parts.length === 3 && root === (host === 'claude' ? '.claude' : '.codex') && kind === 'agents' &&
    [`xxie.${extension}`, `prototype-review.${extension}`].includes(name);
}

export function parseManifest(content, host) {
  const record = JSON.parse(content);
  const revision = record?.revision;
  if (record?.schema !== 1 || record.host !== host ||
      (revision !== null && (typeof revision !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(revision))) ||
      !record.files || typeof record.files !== 'object' || Array.isArray(record.files) ||
      Object.entries(record.files).some(([path, digest]) => {
        if (!isManagedTarget(path, host) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest)) return true;
        const [directory, category, name] = path.split('/');
        return category === 'skills' && !Object.hasOwn(record.files, `${directory}/skills/${name}/SKILL.md`);
      })) {
    throw new Error('安装清单无效，请核对已安装版本。');
  }
  return { revision, files: record.files };
}

export async function acquireInstallLock(workspace, host) {
  const filename = `.pmspec-update-${host}.lock`;
  const lock = join(workspace, filename);
  async function take(path) {
    try {
      await mkdir(path);
    } catch (error) {
      if (error.code === 'EEXIST') throw new Error(`已有升级锁：${path}`);
      throw error;
    }
    return () => rmdir(path);
  }
  try {
    return await take(lock);
  } catch (error) {
    if (!['EACCES', 'EPERM'].includes(error.code)) throw error;
    // Existing files can be repaired inside a writable project directory whose root is read-only.
    const parent = join(workspace, 'pmspec');
    if (!(await statIfPresent(parent))?.isDirectory()) throw error;
    return take(join(parent, filename));
  }
}

export function packageRoots(skillsRoot, host, { legacy = false } = {}) {
  if (!['claude', 'codex'].includes(host)) throw new Error(`未知宿主：${host}`);
  const skillDirectory = host === 'claude' ? '.claude/skills' : '.agents/skills';
  const agentDirectory = host === 'claude' ? '.claude/agents' : '.codex/agents';
  const extension = host === 'claude' ? 'md' : 'toml';
  const roots = skillNames(legacy).map(name => [join(skillsRoot, name), posix.join(skillDirectory, name)]);
  roots.push([join(skillsRoot, 'pmspec-apply/agents', `prototype-review.${extension}`), posix.join(agentDirectory, `prototype-review.${extension}`)]);
  if (!legacy) roots.push([join(skillsRoot, 'pmspec-init/agents', `xxie.${extension}`), posix.join(agentDirectory, `xxie.${extension}`)]);
  return roots;
}

export async function statIfPresent(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
// Check ancestors in order so lstat never descends through a discovered link.
export async function blockedDirectory(path) {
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
const coreResources = [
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
const currentResources = [
  'pmspec-init/agents/xxie.md',
  'pmspec-init/agents/xxie.toml',
  'pmspec-init/scripts/inventory.mjs',
  'pmspec-propose/references/xxie.md',
  'pmspec-propose/references/project-learning.md',
  'pmspec-update/scripts/update.mjs',
];

async function validateSources(skillsRoot, legacy) {
  const requiredFiles = [
    ...skillNames(legacy).flatMap((name) => [`${name}/SKILL.md`, `${name}/agents/openai.yaml`]),
    ...coreResources,
    ...(legacy ? [] : currentResources),
  ];
  const invalidSources = [];
  for (const requiredFile of requiredFiles) {
    const path = join(skillsRoot, requiredFile);
    if (await blockedDirectory(dirname(path)) || !(await statIfPresent(path))?.isFile()) invalidSources.push(requiredFile);
  }
  if (invalidSources.length) throw new Error(`来源不完整：\n${invalidSources.join('\n')}`);
}

async function collectRoots(skillsRoot, roots) {
  const files = new Map();
  async function collect(source, target) {
    const stat = await lstat(source);
    if (stat.isDirectory()) {
      for (const child of (await readdir(source)).sort()) await collect(join(source, child), posix.join(target, child));
    } else if (stat.isFile()) {
      files.set(target, source);
    } else {
      throw new Error(`来源含符号链接或非普通文件：${relative(skillsRoot, source)}`);
    }
  }
  for (const [source, target] of roots) await collect(source, target);
  return files;
}

export async function collectSkills(skillsRoot, host) {
  await validateSources(skillsRoot);
  return collectRoots(skillsRoot, packageRoots(skillsRoot, host));
}

export async function collectPackage(sourceRoot, host, { legacy = false, strictLegacy = false } = {}) {
  const skillsRoot = resolve(sourceRoot, 'skills');
  const blocked = await blockedDirectory(skillsRoot);
  if (blocked) throw new Error(`${blocked.reason}：${blocked.path}`);
  const installedUpdate = await statIfPresent(join(skillsRoot, 'pmspec-update/SKILL.md'));
  const useLegacy = legacy && !installedUpdate;
  const roots = packageRoots(skillsRoot, host, { legacy: useLegacy });
  const presentRoots = [];
  for (const root of roots) {
    if (await statIfPresent(root[0])) presentRoots.push(root);
  }
  if (useLegacy) {
    for (const marker of ['pmspec-update', 'pmspec-init/scripts/inventory.mjs', 'pmspec-init/agents/xxie.md', 'pmspec-init/agents/xxie.toml']) {
      if (await statIfPresent(join(skillsRoot, marker))) throw new Error('现代来源不完整，缺少 pmspec-update/SKILL.md');
    }
    if (strictLegacy) await validateSources(skillsRoot, true);
    else if (!(await statIfPresent(join(skillsRoot, 'pmspec-init/SKILL.md')))?.isFile()) {
      throw new Error('旧版来源缺少 pmspec-init/SKILL.md');
    }
  } else await validateSources(skillsRoot);
  const skillDirectory = host === 'claude' ? '.claude/skills' : '.agents/skills';
  for (const name of (await readdir(skillsRoot)).sort()) {
    if (!/^pmspec-[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) continue;
    const source = join(skillsRoot, name);
    const entry = await lstat(source);
    if (!entry.isDirectory() || !(await statIfPresent(join(source, 'SKILL.md')))?.isFile()) {
      throw new Error(`来源技能目录不完整：${name}`);
    }
    if (!presentRoots.some(([root]) => root === source)) presentRoots.push([source, posix.join(skillDirectory, name)]);
  }
  return collectRoots(skillsRoot, presentRoots);
}
