import { createPublicKey, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, git, gitRemote, jsonDigest, regularBytes, relativePath, safePath, safeReviewText } from './xxie-gate-context.mjs';

const engineFiles = ['xxie-gate.mjs', 'xxie-gate-context.mjs', 'xxie-gate-project.mjs', 'xxie-gate-evidence.mjs',
  'xxie-gate-reviewer.mjs', 'xxie-gate-github.mjs', 'xxie-gate-hook.mjs'];
const gateFile = 'xxie-gate.mjs';
const guide = new URL('../../pmspec-propose/references/xxie-guide.md', import.meta.url);
const maxPolicy = 65_536;
const namePattern = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]{0,127}$/u;
const readJSON = path => JSON.parse(regularBytes(path, maxPolicy));
const activation = repo => join(repo.state, 'enforced.json');
const activationRequired = repo => join(repo.state, 'activation-required');
export const privateEntrypoint = repo => join(repo.state, 'engine', gateFile);

function assertDirectory(path, privateMode = false) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isDirectory() || (privateMode && stat.mode & 0o077)) {
    throw new Error('XXIE 私有配置目录缺失、权限不正确或含符号链接。');
  }
}

function list(value, label, directories = false) {
  if (!Array.isArray(value) || value.length > 32) throw new Error(label + ' 须为最多 32 个相对路径的列表。');
  return [...new Set(value.map(path => {
    if (typeof path !== 'string' || /[{}]/u.test(path.replaceAll('{requirement}', ''))) throw new Error(label + ' 路径无效。');
    if (directories && path.endsWith('/')) return relativePath(path.slice(0, -1)) + '/';
    return relativePath(path);
  }))].sort();
}

function scopeSettings(raw = {}, fallback = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) ||
      Object.keys(raw).some(key => !['dependencies', 'deliveryPaths', 'disclosure'].includes(key))) {
    throw new Error('需求配置仅允许依赖、交付路径和披露路径。');
  }
  return {
    dependencies: list(raw.dependencies ?? fallback.dependencies ?? [], 'dependencies'),
    deliveryPaths: list(raw.deliveryPaths ?? fallback.deliveryPaths ?? ['pmspec/changes/{requirement}/'], 'deliveryPaths', true),
    disclosure: list(raw.disclosure ?? fallback.disclosure ?? [], 'disclosure'),
  };
}

function normalized(repo, userConfig, rules) {
  if (userConfig?.schema !== 1 || typeof userConfig.approverKey !== 'string') throw new Error('需要 schema 1 和可信批准者的公钥。');
  const { remote = 'origin', targetBranch = 'main', adapter = 'preflight', reviewModel = null } = userConfig;
  const repository = gitRemote(repo, remote);
  if (userConfig.repository !== undefined && userConfig.repository !== repository) throw new Error('实际远端与可信配置的仓库不匹配。');
  if (typeof targetBranch !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)*$/u.test(targetBranch)) throw new Error('目标分支配置无效。');
  git(repo.root, 'check-ref-format', 'refs/heads/' + targetBranch);
  if (!['preflight', 'github'].includes(adapter) || (adapter === 'github' && !/^github\.com\/[\w.-]+\/[\w.-]+$/u.test(repository))) {
    throw new Error('按 PR 编号读取仅支持显式配置的 github.com 适配器，自建 SCM 使用预检。');
  }
  if (reviewModel !== null && (typeof reviewModel !== 'string' || !/^[\w.-]{1,96}$/u.test(reviewModel))) {
    throw new Error('reviewModel 须为项目批准的 Codex 模型名，或 null 以使用隔离实例的默认模型。');
  }
  const key = createPublicKey(userConfig.approverKey);
  if (key.asymmetricKeyType !== 'ed25519' || !userConfig.approverKey.startsWith('-----BEGIN PUBLIC KEY-----')) {
    throw new Error('批准者公钥须为 Ed25519 PEM 公钥。');
  }
  const defaults = scopeSettings(userConfig.defaults);
  const overrides = userConfig.requirements ?? {};
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('需求覆盖配置无效。');
  const requirements = Object.fromEntries(Object.entries(overrides).map(([name, values]) => {
    if (!namePattern.test(name)) throw new Error('需求覆盖的名称须为单一目录名。');
    return [name, scopeSettings(values, defaults)];
  }));
  return { schema: 1, repository, remote, targetBranch, adapter, approverKey: userConfig.approverKey,
    reviewModel, defaults, requirements, rules };
}

function snapshot(directory) {
  assertDirectory(directory);
  return jsonDigest(engineFiles.map(name => digest(regularBytes(safePath(directory, name), maxPolicy))));
}

function atomicWrite(repo, name, data) {
  const temporary = join(repo.state, '.xxie-' + randomBytes(10).toString('hex'));
  try {
    writeFileSync(temporary, data, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(repo.state, name));
  } finally {
    rmSync(temporary, { force: true });
  }
}

function withSetupLock(repo, action) {
  mkdirSync(repo.state, { mode: 0o700, recursive: true });
  assertDirectory(repo.state, true);
  const lock = join(repo.state, 'setup.lock');
  mkdirSync(lock, { mode: 0o700 });
  try { return action(); } finally { rmSync(lock, { recursive: true }); }
}

function activeStamp(repo) {
  const path = activation(repo);
  if (!lstatSync(path, { throwIfNoEntry: false })) return null;
  assertDirectory(repo.state, true);
  const marker = readJSON(path);
  if (marker.schema !== 1 || !/^[a-f0-9]{64}$/u.test(marker.policy ?? '') || !/^[a-f0-9]{64}$/u.test(marker.engine ?? '')) {
    throw new Error('已启用项目的强制标记无效。');
  }
  return marker;
}

export function preparedProject(repo) {
  assertDirectory(repo.state, true);
  const bytes = regularBytes(join(repo.state, 'policy.json'), maxPolicy);
  const parsed = JSON.parse(bytes);
  const rules = safeReviewText(Buffer.from(typeof parsed.rules === 'string' ? parsed.rules : ''), 16_384);
  if (!rules.trim()) throw new Error('可信项目 XXIE 规则缺失。');
  const config = normalized(repo, parsed, rules);
  const engine = snapshot(join(repo.state, 'engine'));
  const fingerprint = digest(bytes);
  const marker = activeStamp(repo);
  if (marker && (marker.policy !== fingerprint || marker.engine !== engine)) {
    throw new Error('已启用项目的可信配置或执行文件发生变化。');
  }
  return { config, engine, fingerprint, enforced: Boolean(marker) };
}

export function managedProject(repo) {
  if (!repo) return null;
  const state = lstatSync(repo.state, { throwIfNoEntry: false });
  if (!state) return null;
  assertDirectory(repo.state, true);
  if (activeStamp(repo)) return preparedProject(repo);
  if (lstatSync(activationRequired(repo), { throwIfNoEntry: false })) {
    throw new Error('XXIE 启用标记缺失，请由维护者恢复或显式停用。');
  }

  // A preview installation with an explicit opt-in needs a verified migration.
  let legacy;
  try { legacy = readJSON(join(repo.state, 'policy.json')); } catch { /* No enforced marker. */ }
  if (legacy?.enabled === true) throw new Error('项目已有预览版启用选择，请用可信来源重新准备及验证。');
  return null;
}

export function effectivePolicy(config, name) {
  if (!namePattern.test(name ?? '')) throw new Error('需求名必须是单一目录名。');
  const scope = Object.hasOwn(config.requirements, name) ? config.requirements[name] : config.defaults;
  const expand = key => scope[key].map(path => path.replaceAll('{requirement}', name));
  return {
    name, directory: 'pmspec/changes/' + name, approverKey: config.approverKey, rules: config.rules,
    reviewModel: config.reviewModel, remote: config.remote, targetBranch: config.targetBranch,
    targetRef: 'refs/heads/' + config.targetBranch, adapter: config.adapter,
    dependencies: expand('dependencies'), deliveryPaths: expand('deliveryPaths'), disclosure: expand('disclosure'),
  };
}

export function prepareProject(repo, policy, rulesPath) {
  const userConfig = readJSON(policy);
  const rules = safeReviewText(regularBytes(rulesPath ?? fileURLToPath(guide), 16_384), 16_384);
  if (!rules.trim()) throw new Error('请提供可读的项目 XXIE 规则。');
  const config = normalized(repo, userConfig, rules);
  const bytes = Buffer.from(JSON.stringify(config, null, 2) + '\n');
  if (bytes.length > maxPolicy) throw new Error('配置超过允许大小。');
  return withSetupLock(repo, () => {
    const source = fileURLToPath(new URL('./', import.meta.url));
    const requestedEngine = snapshot(source);
    const path = join(repo.state, 'engine');
    const current = activeStamp(repo);
    if (current) {
      const { fingerprint, engine } = preparedProject(repo);
      if (fingerprint === digest(bytes) && engine === requestedEngine) return { result: 'enabled', changed: false };
      throw new Error('已启用项目先保留现有版本。维护者显式停用后才能重新准备配置或执行文件。');
    }
    if (lstatSync(path, { throwIfNoEntry: false })) assertDirectory(path);
    else mkdirSync(path, { mode: 0o700 });
    const before = lstatSync(join(repo.state, 'policy.json'), { throwIfNoEntry: false });
    const sameEngine = engineFiles.every(name => {
      const file = join(path, name);
      return lstatSync(file, { throwIfNoEntry: false })?.isFile() &&
        regularBytes(file, maxPolicy).equals(regularBytes(join(source, name), maxPolicy));
    });
    const samePolicy = Boolean(before?.isFile() && regularBytes(join(repo.state, 'policy.json'), maxPolicy).equals(bytes));
    if (!sameEngine) {
      for (const name of engineFiles) {
        const target = safePath(path, name);
        const contents = regularBytes(join(source, name), maxPolicy);
        const next = join(path, '.next-' + randomBytes(8).toString('hex'));
        try {
          writeFileSync(next, contents, { flag: 'wx', mode: 0o600 });
          renameSync(next, target);
        } finally { rmSync(next, { force: true }); }
      }
    }
    if (snapshot(path) !== requestedEngine) throw new Error('可信执行文件准备不完整。');
    if (!samePolicy) atomicWrite(repo, 'policy.json', bytes);
    return { result: 'prepared', changed: !samePolicy || !sameEngine };
  });
}

function installedEntrypoints(repo) {
  const common = dirname(repo.state);
  for (const directory of [common, join(common, 'pmspec')]) {
    if (lstatSync(join(directory, '.pmspec-update-codex.lock'), { throwIfNoEntry: false })) {
      throw new Error('项目正在升级，请完成或恢复更新后再启用。');
    }
  }
  const path = join(common, 'pmspec-xxie-entry.mjs');
  const launcher = lstatSync(path, { throwIfNoEntry: false });
  if (!launcher?.isFile() || launcher.mode & 0o022) {
    throw new Error('启用前须从可信套件安装 Git 私有 XXIE 入口。');
  }
  const stageFiles = [
    ['pmspec-apply/SKILL.md', 'apply'],
    ['pmspec-apply-artifacts/SKILL.md', 'apply'],
    ['pmspec-apply/references/delivery.md', 'review-pr'],
  ];
  const stageFingerprints = stageFiles.map(([relative, command]) => {
    const file = safePath(repo.root, '.agents/skills/' + relative);
    const bytes = regularBytes(file, maxPolicy);
    if (!bytes.toString('utf8').includes('node "<XXIE 项目入口>" ' + command + ' ')) {
      throw new Error('启用前须从可信套件安装完整的 XXIE 阶段入口。');
    }
    return digest(bytes);
  });
  return jsonDigest([digest(regularBytes(path, maxPolicy)), ...stageFingerprints]);
}

export function enableProject(repo, check) {
  return withSetupLock(repo, () => {
    const current = preparedProject(repo);
    const installed = installedEntrypoints(repo);
    if (current.enforced) return { result: 'enabled', changed: false };
    check(current.config);
    const latest = preparedProject(repo);
    if (latest.fingerprint !== current.fingerprint || latest.engine !== current.engine || installedEntrypoints(repo) !== installed) {
      throw new Error('能力验证期间可信配置或执行文件发生变化。');
    }
    atomicWrite(repo, 'activation-required', '1\n');
    atomicWrite(repo, 'enforced.json', JSON.stringify({ schema: 1, policy: current.fingerprint, engine: current.engine }));
    return { result: 'enabled', changed: true };
  });
}

export function disableProject(repo) {
  if (!repo || !lstatSync(repo.state, { throwIfNoEntry: false })) return { result: 'unmanaged', changed: false };
  return withSetupLock(repo, () => {
    const changed = Boolean(lstatSync(activation(repo), { throwIfNoEntry: false }) ||
      lstatSync(activationRequired(repo), { throwIfNoEntry: false }));
    if (!changed) managedProject(repo);
    rmSync(activation(repo), { force: true });
    rmSync(activationRequired(repo), { force: true });
    return { result: 'unmanaged', changed };
  });
}
