import { createHash, randomUUID } from 'node:crypto';
import { link, lstat, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { dirname, join, posix, relative, resolve } from 'node:path';
import { gateOptIn, xxieEntrypointName, xxieGitDirectory } from '../../pmspec-apply/runtime/xxie-entry.mjs';
export { gateOptIn, xxieEntrypointName, xxieGitDirectory };

const legacySkills = ['pmspec-init', 'pmspec-explore', 'pmspec-propose', 'pmspec-apply-artifacts', 'pmspec-apply', 'pmspec-review'];

export function skillNames(legacy = false) {
  return legacy ? [...legacySkills] : [...legacySkills, 'pmspec-update'];
}

export function manifestRelative(host) {
  return `pmspec/.pmspec-install-${host}.json`;
}

export function journalRelative(host) {
  return `pmspec/.pmspec-update-${host}.journal`;
}

export const codexGateDelivery = '.agents/skills/pmspec-apply/references/delivery.md';

export function codexGateProbe(files, delivery) {
  const apply = '.agents/skills/pmspec-apply/';
  const filesRequired = [
    codexEntrypointPackage, codexGateDelivery, '.codex/agents/xxie.toml', '.agents/skills/pmspec-apply-artifacts/SKILL.md',
    ...['SKILL.md', 'scripts/xxie-gate.mjs', 'scripts/xxie-gate-context.mjs',
      'scripts/xxie-gate-project.mjs', 'scripts/xxie-gate-evidence.mjs', 'scripts/xxie-gate-reviewer.mjs',
      'scripts/xxie-gate-github.mjs', 'scripts/xxie-gate-hook.mjs'].map(path => apply + path),
  ];
  // The preview package's direct merge command does not meet the installed gate contract.
  if (filesRequired.every(path => files.has(path)) && delivery?.includes('node "<XXIE 项目入口>" review-pr ')) {
    return 'node "$(git rev-parse --path-format=absolute --git-common-dir)/pmspec-xxie/engine/xxie-gate.mjs" probe --workspace .';
  }
}

export const codexEntrypointPackage = '.agents/skills/pmspec-apply/runtime/xxie-entry.mjs';
export const codexEntrypointJournalName = '.pmspec-update-codex-xxie.journal';

export async function planCodexEntrypoint(workspace, bytes, { common, previousDigest } = {}) {
  if (!bytes) return null;
  if (!common) return { path: join(workspace, codexEntrypointPackage) };
  const path = join(common, xxieEntrypointName);
  const existing = await statIfPresent(path);
  if (!existing) return { path, bytes, before: null, missing: true };
  if (existing.isFile() && !(existing.mode & 0o022)) {
    const current = await readFile(path);
    if (current.equals(bytes)) return { path };
    if (previousDigest && createHash('sha256').update(current).digest('hex') === previousDigest) {
      return { path, bytes, before: { kind: 'file', mode: existing.mode & 0o777, bytes: current } };
    }
  }
  return { path, conflict: '已有 Git 私有 XXIE 入口与可信套件不同，请核对后迁移。' };
}

export async function publishCodexEntrypoint(entrypoint) {
  if (!entrypoint?.missing) return;
  const { path, bytes } = entrypoint;
  const staging = await mkdtemp(join(dirname(path), '.pmspec-xxie-entry-'));
  try {
    const temporary = join(staging, 'entry.mjs');
    await writeFile(temporary, bytes, { mode: 0o600 });
    try {
      await link(temporary, path);
    } catch (error) {
      // A second worktree can install the same launcher in the shared Git directory.
      const current = error.code === 'EEXIST' && await statIfPresent(path);
      if (!current?.isFile() || current.size !== bytes.length || current.mode & 0o022 ||
          !(await readFile(path)).equals(bytes)) throw error;
    }
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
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
  const revisionPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
  function validFiles(files, requireEntrypoint) {
    return files && typeof files === 'object' && !Array.isArray(files) &&
      Object.entries(files).every(([path, digest]) => {
        if (!isManagedTarget(path, host) || typeof digest !== 'string' || !/^[a-f0-9]{64}$/u.test(digest)) return false;
        const [directory, category, name] = path.split('/');
        return !requireEntrypoint || category !== 'skills' || Object.hasOwn(files, `${directory}/skills/${name}/SKILL.md`);
      });
  }
  const legacy = record?.legacyBaseline;
  const restoringLegacy = legacy?.revision === revision && legacy?.files && record.files &&
    Object.keys(legacy.files).length === Object.keys(record.files).length &&
    Object.entries(legacy.files).every(([path, digest]) => record.files[path] === digest);
  const modes = legacy?.modes;
  const validModes = modes === undefined || (modes && typeof modes === 'object' && !Array.isArray(modes) &&
    legacy.files && Object.entries(modes).every(([path, mode]) => Object.hasOwn(legacy.files, path) &&
      Number.isInteger(mode) && mode >= 0 && mode <= 0o777));
  if (record?.schema !== 1 || record.host !== host ||
      (revision !== null && (typeof revision !== 'string' || !revisionPattern.test(revision))) ||
      !validFiles(record.files, !restoringLegacy) ||
      (legacy !== undefined && (typeof legacy?.revision !== 'string' || !revisionPattern.test(legacy.revision) ||
        !validFiles(legacy.files, false) || !validModes))) {
    throw new Error('安装清单无效，请核对已安装版本。');
  }
  return { revision, files: record.files, ...(legacy && { legacyBaseline: legacy }) };
}

async function lockLocations(workspace, host) {
  const filename = `.pmspec-update-${host}.lock`;
  const locations = [join(workspace, filename)];
  const project = join(workspace, 'pmspec');
  if ((await statIfPresent(project))?.isDirectory()) locations.push(join(project, filename));
  return locations;
}

async function readInstallLock(path) {
  const info = await statIfPresent(path);
  if (!info) return { path, status: 'absent' };
  const unknown = { path, status: 'unknown' };
  if (!info.isDirectory()) return unknown;
  let owner;
  try {
    const entries = await readdir(path);
    if (entries.length !== 1 || entries[0] !== 'owner.json') return unknown;
    const marker = join(path, 'owner.json');
    if (!(await statIfPresent(marker))?.isFile()) return unknown;
    owner = JSON.parse(await readFile(marker, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && !(await statIfPresent(path))) return { path, status: 'absent' };
    if (error instanceof SyntaxError || ['ENOENT', 'EACCES', 'EPERM'].includes(error.code)) return unknown;
    throw error;
  }
  if (owner?.schema !== 1 || owner.machine !== hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0 ||
      owner.pid > 0x7fffffff || typeof owner.token !== 'string' || !/^[a-f0-9-]{36}$/u.test(owner.token)) return unknown;
  let status = 'active';
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') status = 'stale';
    else if (error.code !== 'EPERM') return unknown;
  }
  return { path, status, owner };
}

export async function inspectInstallLock(workspace, host) {
  const states = await Promise.all((await lockLocations(workspace, host)).map(readInstallLock));
  return states.find(({ status }) => status === 'active' || status === 'unknown') ??
    states.find(({ status }) => status === 'stale') ?? states[0];
}

export async function acquireInstallLock(workspace, host, common) {
  const release = await acquireWorkspaceLock(workspace, host);
  if (!common || common === workspace) return release;
  try {
    const releaseCommon = await acquireWorkspaceLock(common, host);
    return async () => {
      try { await releaseCommon(); }
      finally { await release(); }
    };
  } catch (error) {
    await release();
    throw error;
  }
}

async function acquireWorkspaceLock(workspace, host) {
  const owner = { schema: 1, machine: hostname(), pid: process.pid, token: randomUUID() };
  let state;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    state = await inspectInstallLock(workspace, host);
    if (state.status === 'absent') break;
    if (state.status !== 'stale') throw new Error(`已有升级锁：${state.path}`);
    // The non-empty, token-specific destination stops another reclaimer of
    // this owner from moving a new lock into the same location.
    try {
      await rename(state.path, `${state.path}.reclaimed-${state.owner.token}`);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(error.code)) throw error;
    }
  }
  if (state.status !== 'absent') throw new Error(`无法回收升级锁：${state.path}`);

  for (const path of await lockLocations(workspace, host)) {
    let staging;
    try {
      staging = await mkdtemp(join(dirname(path), '.pmspec-lock-'));
    } catch (error) {
      // A read-only workspace root can still contain a writable PMSpec directory.
      if (path === state.path && ['EACCES', 'EPERM'].includes(error.code) &&
          (await lockLocations(workspace, host)).length > 1) continue;
      throw error;
    }
    try {
      await writeFile(join(staging, 'owner.json'), JSON.stringify(owner), { flag: 'wx' });
      const latest = await inspectInstallLock(workspace, host);
      if (latest.status !== 'absent') throw new Error(`已有升级锁：${latest.path}`);
      try {
        await rename(staging, path);
      } catch (error) {
        if (['ENOTEMPTY', 'EEXIST'].includes(error.code)) throw new Error(`已有升级锁：${path}`);
        throw error;
      }
      const release = async () => {
        const current = await readInstallLock(path);
        if (current.owner?.token !== owner.token) throw new Error(`升级锁所有者已变化：${path}`);
        const released = `${path}.released-${owner.token}`;
        await rename(path, released);
        await rm(released, { recursive: true });
      };
      // Check the other location as well when two processes have different
      // write permissions on the workspace root.
      const otherLocks = (await lockLocations(workspace, host)).filter(location => location !== path);
      for (const location of otherLocks) {
        if ((await readInstallLock(location)).status === 'absent') continue;
        await release();
        throw new Error(`已有升级锁：${location}`);
      }
      return release;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }
  throw new Error(`无法写入升级锁：${state.path}`);
}

function readQuotedName(value, yaml) {
  if (value.startsWith("'")) {
    const quoted = value.match(yaml ? /^'((?:[^']|'')*)'\s*(?:#.*)?$/u : /^'([^']*)'\s*(?:#.*)?$/u);
    if (quoted) return quoted[1].replaceAll("''", "'");
  } else {
    const quoted = value.match(/^("(?:[^"\\]|\\.)*")\s*(?:#.*)?$/u);
    if (quoted) {
      const escaped = quoted[1].replace(/\\(?:\\|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2}))/gu, (escape, long, short) => {
        if (long) return JSON.stringify(String.fromCodePoint(Number.parseInt(long, 16))).slice(1, -1);
        return short && yaml ? `\\u00${short}` : escape;
      });
      return JSON.parse(escaped);
    }
  }
  throw new Error('角色名使用了无法识别的引号格式');
}

function yamlAgentName(source) {
  const content = source.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  if (!/^---[ \t]*$/u.test(content[0])) return null;
  const end = content.findIndex((line, index) => index > 0 && /^---[ \t]*$/u.test(line));
  if (end < 0) return null;
  const lines = content.slice(1, end);
  const meaningful = lines.filter(line => line.trim() && !line.trimStart().startsWith('#'));
  if (!meaningful.length) return null;
  if (meaningful[0].trimStart().startsWith('{')) throw new Error('无法安全检查流式 YAML 角色声明');
  const indent = Math.min(...meaningful.map(line => line.length - line.trimStart().length));
  const top = lines.map((line, index) => ({ line: line.slice(indent), index }))
    .filter(({ line }) => !/^\s/u.test(line));
  if (top.some(({ line }) => /^\?\s/u.test(line))) throw new Error('无法安全检查显式 YAML 角色键');
  const fields = top.flatMap(({ line, index }) => {
    const property = line.replace(/^!!str\s+/u, '').match(/^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s:][^:]*?)\s*:\s*(.*)$/u);
    if (!property) return [];
    const [, key, value] = property;
    if (/^[!&*]/u.test(key)) throw new Error('无法安全检查间接 YAML 角色键');
    return [{ key: /^['"]/u.test(key) ? readQuotedName(key, true) : key, value, index }];
  });
  const named = fields.filter(({ key }) => key === 'name');
  if (!named.length && fields.some(({ key }) => key === '<<')) {
    throw new Error('无法安全检查合并的 YAML 角色声明');
  }
  if (!named.length) return null;
  if (named.length !== 1) throw new Error('存在多项角色名声明');
  const { value: raw, index } = named[0];
  let value = raw.trim().replace(/^&[\w-]+\s+/u, '').replace(/^!!str\s+/u, '');
  const block = /^[|>][+\d-]{0,2}\s*(?:#.*)?$/u.test(value);
  if (block || !value || value.startsWith('#')) {
    const continuation = [];
    for (const following of lines.slice(index + 1)) {
      if (following.trim() && following.length - following.trimStart().length <= indent) break;
      if (block || !following.trimStart().startsWith('#')) continuation.push(following.trim());
    }
    if (block) return continuation.join(value[0] === '>' ? ' ' : '\n').trim();
    value = continuation.filter(Boolean).join(' ');
  }
  if (/^['"]/u.test(value)) return readQuotedName(value, true);
  if (/^[*![{]/u.test(value)) throw new Error('无法安全检查间接 YAML 角色声明');
  return value.replace(/\s+#.*$/u, '').trim();
}

function tomlAgentName(source) {
  const lines = source.replace(/^\uFEFF/u, '').split(/\r?\n/u);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (/^\[{1,2}\s*[\w'"](?:(?![\[\],]).)*\]{1,2}\s*(?:#.*)?$/u.test(line)) break; // Top-level keys only.
    const assignment = line.match(/^("(?:[^"\\]|\\.)*"|'[^']*'|[A-Za-z0-9_-]+)\s*=\s*(.*)$/u);
    if (!assignment) continue;
    const [, key, value] = assignment;
    const named = (/^['"]/u.test(key) ? readQuotedName(key, false) : key) === 'name';
    const delimiter = value.match(/^("""|''')/u)?.[1];
    if (delimiter) {
      let remainder = value.slice(3);
      const content = [];
      while (!remainder.includes(delimiter) && index + 1 < lines.length) {
        content.push(remainder);
        index += 1;
        remainder = lines[index];
      }
      if (named) {
        if (!remainder.includes(delimiter)) throw new Error('角色名的多行 TOML 字符串未闭合');
        content.push(remainder.slice(0, remainder.indexOf(delimiter)));
        const name = content.join('\n').replace(/^\n/u, '');
        return delimiter === '"""' ? readQuotedName(`"${name}"`, false) : name;
      }
    } else if (named) {
      return readQuotedName(value, false);
    }
  }
  return null;
}

export async function findAgentNameConflicts(workspace, host, targets) {
  const extension = host === 'claude' ? '.md' : '.toml';
  const agents = host === 'claude' ? '.claude/agents' : '.codex/agents';
  const expected = new Map();
  for (const target of targets) {
    const basename = posix.basename(target);
    if (posix.dirname(target) === agents && basename.endsWith(extension)) {
      expected.set(basename.slice(0, -extension.length), target);
    }
  }
  const conflicts = [];
  if (!expected.size) return conflicts;
  const directory = join(workspace, agents);
  if (await blockedDirectory(directory) || !(await statIfPresent(directory))) return conflicts;
  function uncertain(path, reason) {
    for (const target of expected.values()) conflicts.push({ path, target, reason });
  }
  async function scan(folder) {
    for (const entry of (await readdir(join(workspace, folder), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
      const path = posix.join(folder, entry.name);
      if (entry.isDirectory()) {
        await scan(path);
      } else if (entry.isSymbolicLink()) {
        // An unrelated leaf link is ignored by the host, while an agent file
        // link or a directory link could expose a differently named role.
        let linkedDirectory = false;
        if (!entry.name.endsWith(extension)) {
          try {
            linkedDirectory = (await stat(join(workspace, path))).isDirectory();
          } catch (error) {
            if (error.code !== 'ENOENT') uncertain(path, '无法确认角色目录中的链接类型');
          }
        }
        if (entry.name.endsWith(extension) || linkedDirectory) {
          uncertain(path, '角色目录包含可能被加载的符号链接，无法确认实际角色名');
        }
      } else if (entry.isFile() && entry.name.endsWith(extension)) {
        try {
          const text = await readFile(join(workspace, path), 'utf8');
          const name = host === 'claude' ? yamlAgentName(text) : tomlAgentName(text);
          const target = expected.get(name);
          if (target && path !== target) conflicts.push({ path, target, reason: `已在其他配置中声明角色 ${name}` });
        } catch (error) {
          uncertain(path, `无法核对角色名：${error.message}`);
        }
      }
    }
  }
  await scan(agents);
  return conflicts;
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
  if (!legacy && !invalidSources.length) {
    const directory = join(skillsRoot, 'pmspec-update/scripts');
    const script = await readFile(join(directory, 'update.mjs'), 'utf8');
    // Earlier releases shipped a standalone updater. A source needs these
    // helpers only when its own updater imports them.
    for (const helper of ['plan.mjs', 'transaction.mjs']) {
      if ((script.includes("'./" + helper + "'") || script.includes('"./' + helper + '"')) &&
          !(await statIfPresent(join(directory, helper)))?.isFile()) {
        invalidSources.push('pmspec-update/scripts/' + helper);
      }
    }
    const gateDirectory = join(skillsRoot, 'pmspec-apply/scripts');
    const gate = join(gateDirectory, 'xxie-gate.mjs');
    if ((await statIfPresent(gate))?.isFile()) {
      const contents = await readFile(gate, 'utf8');
      for (const helper of ['context', 'evidence', 'reviewer', 'project', 'github']) {
        const name = `xxie-gate-${helper}.mjs`;
        if (contents.includes(`./${name}`) && !(await statIfPresent(join(gateDirectory, name)))?.isFile()) {
          invalidSources.push('pmspec-apply/scripts/' + name);
        }
      }
    }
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
