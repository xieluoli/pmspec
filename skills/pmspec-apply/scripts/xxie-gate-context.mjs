import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, lstatSync, openSync, readFileSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

export const commitPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
export const digest = value => createHash('sha256').update(value).digest('hex');
export const jsonDigest = value => digest(JSON.stringify(value));
const baseDependencies = ['AGENTS.md', 'DESIGN.md', 'pmspec/project.md'];
const maxExcerptBytes = 8192;
const sensitivePath = /(?:^|\/)(?:\.env[^/]*|\.codex|\.agents|secrets?|credentials?)(?:\/|$)|\.(?:pem|key|p12|pfx|keystore)$/iu;
const sensitiveText = /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:gh[pousr]_[\w]+|sk-(?:proj-)?[\w-]{12,}|AKIA[A-Z0-9]{16})\b|(?:password|api[_ -]?key|(?:access|refresh)[_ -]?token|secret)\s*[:=]\s*["']?[A-Za-z0-9_.$/+%-]{6,}/iu;

export function exec(command, args, cwd, { timeout = 25_000, encoding = 'utf8' } = {}) {
  return execFileSync(command, args, {
    cwd, encoding, timeout, maxBuffer: 8 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
}

export const git = (root, ...args) => exec('git', ['--no-replace-objects', ...args], root);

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
    if (stat?.isSymbolicLink()) throw new Error('关卡路径包含符号链接：' + relative);
  }
  return path;
}

export function regularBytes(path, limit = Infinity) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat?.isFile()) throw new Error('需要可读的普通文件：' + path);
  if (stat.size > limit) throw new Error('文件超过允许大小。');
  const bytes = readFileSync(path);
  if (bytes.length > limit) throw new Error('文件超过允许大小。');
  return bytes;
}

export function safeReviewText(bytes, limit = maxExcerptBytes) {
  if (bytes.length > limit) throw new Error('评审文本超过允许大小。');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch {
    throw new Error('评审摘录必须为 UTF-8 文本。');
  }
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(text) || sensitiveText.test(text)) {
    throw new Error('评审文本含二进制内容或疑似密钥。');
  }
  return text;
}

export function gitWorkspace(workspace) {
  const current = realpathSync(workspace);
  let root;
  try {
    root = realpathSync(git(current, 'rev-parse', '--show-toplevel').trim());
  } catch (error) {
    if (error.status === 128 && /not a git repository/i.test(error.stderr ?? '')) return null;
    throw error;
  }
  const common = realpathSync(resolve(root, git(root, 'rev-parse', '--git-common-dir').trim()));
  return { root, state: join(common, 'pmspec-xxie') };
}

export function gitRemote(repo, remote) {
  if (typeof remote !== 'string' || !/^[a-zA-Z0-9][\w.-]*$/u.test(remote)) throw new Error('远端名称无效。');
  const urls = git(repo.root, 'remote', 'get-url', '--all', remote).trim().split('\n');
  const [url] = urls;
  const match = /^(?:(?:https:\/\/|ssh:\/\/[\w.-]+@)([\w.-]+(?::[0-9]+)?)\/|[\w.-]+@([\w.-]+):)([\w.-]+(?:\/[\w.-]+)+)\/?$/u.exec(url);
  if (urls.length !== 1 || !match || match[3].split('/').some(part => part === '.' || part === '..')) {
    throw new Error('配置的远端须是唯一、可识别且不带凭据的 HTTPS 或 SSH 仓库。');
  }
  return (match[1] || match[2]).toLowerCase() + '/' + match[3].replace(/\.git$/u, '');
}

export function liveTarget(repo, policy) {
  const result = git(repo.root, 'ls-remote', '--exit-code', '--refs', policy.remote, policy.targetRef).trim();
  const [sha, ref] = result.split('\t');
  if (ref !== policy.targetRef || !commitPattern.test(sha)) throw new Error('无法核实配置的远端目标分支。');
  return sha;
}

function hashFile(path) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(65536);
  const fd = openSync(path, 'r');
  try {
    for (let size; (size = readSync(fd, buffer, 0, buffer.length, null)); ) hash.update(buffer.subarray(0, size));
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function workingFingerprint(root, name) {
  const path = safePath(root, name);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isFile()) return hashFile(path);
  if (stat.isDirectory()) {
    return readdirSync(path).sort().map(entry => [entry, workingFingerprint(root, name + '/' + entry)]);
  }
  throw new Error('不支持的相关输入：' + name);
}

const dependencies = policy => [...new Set([...baseDependencies, ...policy.dependencies])].sort();
const scopeFiles = policy => ['proposal.md', 'mindline.md'].map(name => policy.directory + '/' + name);

function selectedExcerpts(paths, read) {
  let size = 0;
  return paths.map(path => {
    if (sensitivePath.test(path)) throw new Error('评审披露路径涉及凭据或工具配置。');
    const bytes = read(path);
    size += bytes.length;
    if (size > 16_384) throw new Error('评审摘录合计超过 16 KiB。');
    return { path, text: safeReviewText(bytes), hash: digest(bytes) };
  });
}

export function applyContext(repo, policy) {
  const paths = scopeFiles(policy);
  const inputs = paths.map(path => {
    const file = safePath(repo.root, path);
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) throw new Error('缺少普通的范围文件：' + path);
    return [path, hashFile(file)];
  });
  const deps = dependencies(policy).map(path => [path, workingFingerprint(repo.root, path)]);
  const excerpts = selectedExcerpts(policy.disclosure, path => regularBytes(safePath(repo.root, path), maxExcerptBytes));
  return {
    claim: {
      stage: 'apply', repository: repo.id, requirement: policy.name,
      scope: jsonDigest([inputs, deps]), disclosure: excerpts.map(({ path, hash }) => [path, hash]),
    },
    excerpts,
  };
}

function exactCommit(repo, value) {
  if (!commitPattern.test(value ?? '')) throw new Error('需要完整的 Git 提交 SHA。');
  try {
    if (git(repo.root, 'rev-parse', '--verify', value + '^{commit}').trim() === value) return value;
  } catch (error) {
    if (error.status !== 128) throw error;
  }
  throw new Error('本机缺少对应 Git 提交对象。先从可信远端取回，再运行关卡。');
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

export function gitScope(repo, policy, target) {
  const paths = [...new Set([...scopeFiles(policy), ...policy.deliveryPaths.map(path => path.replace(/\/$/u, '')), ...dependencies(policy), ...policy.disclosure])].sort();
  return jsonDigest([paths, git(repo.root, '--literal-pathspecs', 'ls-tree', '-z', exactCommit(repo, target), '--', ...paths)]);
}

function requireBlob(repo, commit, path) {
  const treeEntry = git(repo.root, '--literal-pathspecs', 'ls-tree', commit, '--', path);
  if (!/^100(?:644|755) blob /u.test(treeEntry)) throw new Error('评审稿缺少普通文件：' + path);
  return commit + ':' + path;
}

function excerptAt(repo, commit, path) {
  const blob = requireBlob(repo, commit, path);
  if (Number(git(repo.root, 'cat-file', '-s', blob).trim()) > maxExcerptBytes) throw new Error('评审摘录超过允许大小。');
  return exec('git', ['--no-replace-objects', 'cat-file', 'blob', blob], repo.root, { encoding: 'buffer' });
}

export function mergeContext(repo, policy, review, target) {
  exactCommit(repo, review);
  exactCommit(repo, target);
  const ancestor = git(repo.root, 'merge-base', target, review).trim();
  const changes = git(repo.root, 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--name-only', '-z',
    ancestor, review).split('\0').filter(Boolean);
  const allowed = path => policy.deliveryPaths.some(rule => rule.endsWith('/') ? path.startsWith(rule) : path === rule);
  if (!changes.length || changes.some(path => !allowed(path))) {
    throw new Error('评审提交必须有改动，且仅涉及可信配置允许的交付路径。');
  }
  for (const path of scopeFiles(policy)) requireBlob(repo, review, path);
  const excerpts = selectedExcerpts(policy.disclosure, path => excerptAt(repo, review, path));
  return {
    claim: {
      stage: 'merge', repository: repo.id, requirement: policy.name, review,
      target: { ref: policy.targetRef, commit: target, scope: gitScope(repo, policy, target) },
      disclosure: excerpts.map(({ path, hash }) => [path, hash]),
    },
    excerpts,
  };
}
