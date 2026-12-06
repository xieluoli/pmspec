import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const mainRef = 'refs/heads/main';
const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
export const digest = value => createHash('sha256').update(value).digest('hex');
export const jsonDigest = value => digest(JSON.stringify(value));

export function exec(command, args, cwd, { timeout = 25_000 } = {}) {
  return execFileSync(command, args, {
    cwd, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

export const git = (root, ...args) => exec('git', args, root);

export function relativePath(path) {
  if (typeof path !== 'string' || !path || isAbsolute(path) || /[\\\u0000-\u001f]/u.test(path) ||
      path.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git')) {
    throw new Error('使用项目内的明确相对路径。');
  }
  return path;
}

export function safePath(root, relative) {
  let path = root;
  for (const part of relativePath(relative).split('/')) {
    path = join(path, part);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`关卡路径包含符号链接：${relative}`);
  }
  return path;
}

export function regularBytes(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`需要可读的普通文件：${path}`);
  }
  return readFileSync(path);
}

function repositoryId(url) {
  const match = url.match(/^(?:(?:https:\/\/|ssh:\/\/git@)([\w.-]+)\/|git@([\w.-]+):)([\w.-]+\/[\w.-]+)\/?$/u);
  if (!match) throw new Error('关卡需要可识别的 HTTPS 或 SSH origin 仓库。');
  return `${(match[1] || match[2]).toLowerCase()}/${match[3].replace(/\.git$/u, '')}`;
}

export function repository(workspace) {
  const root = realpathSync(git(realpathSync(workspace), 'rev-parse', '--show-toplevel').trim());
  const common = realpathSync(resolve(root, git(root, 'rev-parse', '--git-common-dir').trim()));
  const id = repositoryId(git(root, 'remote', 'get-url', 'origin').trim());
  return { root, id, state: join(common, 'pmspec-xxie') };
}

export function projectPolicy(repo, name, { optional = false } = {}) {
  if (!/^[\p{L}\p{N}][\p{L}\p{N}\p{M}._-]{0,127}$/u.test(name ?? '')) {
    throw new Error('需求名必须是单一目录名。');
  }
  const state = lstatSync(repo.state, { throwIfNoEntry: false });
  if (!state && optional) return { name, directory: `pmspec/changes/${name}`, dependencies: [] };
  if (!state?.isDirectory() || state.mode & 0o077) {
    throw new Error('项目 Git 私有目录的 pmspec-xxie 信任配置缺失或权限不正确。');
  }
  const config = JSON.parse(regularBytes(join(repo.state, 'policy.json')));
  if (config?.repository !== repo.id ||
      (config.enabled !== undefined && typeof config.enabled !== 'boolean')) {
    throw new Error('可信关卡配置与仓库不匹配，或 enabled 无效。');
  }
  if (config.enabled === false) return { name, disabled: true };
  const requirement = Object.hasOwn(config.requirements ?? {}, name) ? config.requirements[name] : null;
  if (typeof config.approverKey !== 'string' || !requirement) {
    throw new Error('可信关卡配置与仓库或需求不匹配。');
  }
  const dependencies = requirement.dependencies ?? [];
  if (!Array.isArray(dependencies)) throw new Error('dependencies 必须是相关文件或目录的列表。');
  if (config.reviewModel !== undefined &&
      (typeof config.reviewModel !== 'string' || !/^[\w.-]+$/u.test(config.reviewModel))) {
    throw new Error('reviewModel 须为当前 Codex 账号可用的模型名称。');
  }
  return {
    name, directory: `pmspec/changes/${name}`, approverKey: config.approverKey,
    reviewModel: config.reviewModel ?? null,
    dependencies: [...new Set(dependencies.map(relativePath))].sort(),
  };
}

const baseDependencies = ['AGENTS.md', 'DESIGN.md', 'pmspec/project.md'];

function workingFingerprint(root, name, readInputs) {
  const path = safePath(root, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isFile()) {
    const bytes = readFileSync(path);
    const hash = digest(bytes);
    readInputs.push({ path: name, hash, text: bytes.includes(0) ? null : bytes.toString('utf8') });
    return hash;
  }
  if (stat.isDirectory()) {
    return readdirSync(path).sort().map(entry => [entry, workingFingerprint(root, `${name}/${entry}`, readInputs)]);
  }
  throw new Error(`不支持的相关输入：${name}`);
}

export function applyContext(repo, policy) {
  const docs = ['proposal.md', 'mindline.md'].map(name => {
    const path = `${policy.directory}/${name}`;
    const bytes = regularBytes(safePath(repo.root, path));
    return { path, hash: digest(bytes), text: bytes.toString('utf8') };
  });
  const paths = [...new Set([...baseDependencies, ...policy.dependencies])].sort();
  const readInputs = [];
  const inputs = paths.map(path => [path, workingFingerprint(repo.root, path, readInputs)]);
  const scope = jsonDigest([docs.map(({ path, hash }) => [path, hash]), inputs]);
  return {
    claim: { stage: 'apply', repository: repo.id, requirement: policy.name, scope },
    packet: { docs: docs.map(({ path, text }) => ({ path, text })), inputs: readInputs },
  };
}

function exactCommit(repo, value) {
  if (!commitPattern.test(value ?? '') || git(repo.root, 'rev-parse', '--verify', `${value}^{commit}`).trim() !== value) {
    throw new Error('需要完整且可读的 Git 提交 SHA。');
  }
  return value;
}

export function isAncestor(repo, ancestor, descendant) {
  try {
    git(repo.root, 'merge-base', '--is-ancestor', exactCommit(repo, ancestor), exactCommit(repo, descendant));
    return true;
  } catch (error) {
    if (error.status === 1) return false;
    throw error;
  }
}

export function liveMain(repo) {
  const result = git(repo.root, 'ls-remote', '--exit-code', '--refs', 'origin', mainRef).trim();
  const [sha, ref] = result.split('\t');
  if (ref !== mainRef || !commitPattern.test(sha)) throw new Error('无法核实远端 main。');
  return sha;
}

export function gitScope(repo, policy, target) {
  const paths = [...new Set([policy.directory, ...baseDependencies, ...policy.dependencies])].sort();
  return jsonDigest([paths, git(repo.root, '--literal-pathspecs', 'ls-tree', '-z', exactCommit(repo, target), '--', ...paths)]);
}

export function mergeContext(repo, policy, review, target) {
  exactCommit(repo, review);
  exactCommit(repo, target);
  const ancestor = git(repo.root, 'merge-base', target, review).trim();
  const changes = git(repo.root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z',
    ancestor, review).split('\0').filter(Boolean);
  if (!changes.length || changes.some(path => !path.startsWith(`${policy.directory}/`))) {
    throw new Error('评审提交须有改动，且改动必须属于当前需求目录。');
  }
  const patch = git(repo.root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', ancestor, review);
  const docs = ['proposal.md', 'mindline.md'].map(name => {
    const path = `${policy.directory}/${name}`;
    const treeEntry = git(repo.root, '--literal-pathspecs', 'ls-tree', review, '--', path);
    if (!/^100(?:644|755) blob /u.test(treeEntry)) throw new Error(`评审稿缺少普通文件：${path}`);
    return { path, text: git(repo.root, 'show', `${review}:${path}`) };
  });
  return {
    claim: {
      stage: 'merge', repository: repo.id, requirement: policy.name, review,
      target: { ref: mainRef, commit: target, scope: gitScope(repo, policy, target) },
    },
    packet: { docs, changes, patch },
  };
}

export function ghRepository(repo) {
  if (!repo.id.startsWith('github.com/')) throw new Error('此合入入口需要 GitHub origin。');
  return repo.id.slice('github.com/'.length);
}

export function pullRequest(repo, number) {
  if (!/^[1-9]\d*$/u.test(number ?? '')) throw new Error('使用明确的 GitHub PR 编号。');
  const fields = 'state,isDraft,baseRefName,headRefOid';
  const result = JSON.parse(exec('gh', ['pr', 'view', number, '--repo', ghRepository(repo), '--json', fields], repo.root));
  if (result.state !== 'OPEN' || result.isDraft || result.baseRefName !== 'main' || !commitPattern.test(result.headRefOid)) {
    throw new Error('PR 必须可审阅并以 main 为目标分支。');
  }
  return result.headRefOid;
}

export function fetchObjects(repo, target, review, number) {
  const hasCommit = sha => {
    try { return exactCommit(repo, sha) === sha; } catch { return false; }
  };
  const refs = [];
  if (!hasCommit(target)) refs.push(mainRef);
  if (number && !hasCommit(review)) refs.push(`refs/pull/${number}/head`);
  if (refs.length) git(repo.root, 'fetch', '--no-tags', '--no-write-fetch-head', '--refmap=', 'origin', ...refs);
}
