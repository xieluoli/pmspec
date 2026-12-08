import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { inspectTarget } from './transaction.mjs';

export function hash(content) {
  return createHash('sha256').update(content).digest('hex');
}

function parents(path) {
  const result = [];
  for (let parent = posix.dirname(path); parent !== '.'; parent = posix.dirname(parent)) result.push(parent);
  return result;
}

export async function planFiles(workspace, tracked, incoming, hasManifest) {
  const conflicts = [];
  const addConflict = (path, reason) => conflicts.push({ path, reason });
  const paths = [...new Set([...incoming.keys(), ...tracked.keys()])].sort();
  const removals = new Map();
  const writes = new Map();
  const installed = new Map();
  const replacements = [];
  const preserved = [];
  for (const path of paths) {
    try {
      const actual = await inspectTarget(workspace, path);
      const after = incoming.get(path);
      const before = actual?.kind === 'file' ? actual : null;
      const localHash = before && hash(before.bytes);
      if (localHash && localHash === tracked.get(path)) installed.set(path, { digest: localHash, mode: before.mode });
      if (actual?.kind === 'directory') {
        if (after && !tracked.has(path)) replacements.push(path);
        else if (after || hasManifest) addConflict(path, '套件文件在工作区变成了目录。');
        continue;
      }
      if (!before && hasManifest && tracked.has(path)) {
        addConflict(path, '当前缺少清单记录的文件，请先核对项目删除。');
        continue;
      }
      if (before && after && before.bytes.equals(after.bytes)) continue;
      if (path === '.codex/agents/xxie.toml' && before && after && hash(after.bytes) === tracked.get(path)) {
        preserved.push(path);
        continue;
      }
      if (before && localHash !== tracked.get(path)) {
        addConflict(path, '当前文件与上次安装或可信旧版字节不同，需保留项目改动。');
      } else if (after) {
        writes.set(path, { path, before, after: before ? { ...after, mode: before.mode } : after });
      } else if (before) {
        removals.set(path, { path, before, after: null });
      }
    } catch (error) {
      addConflict(path, error.message);
    }
  }

  const removedParents = new Set([...removals.keys()].flatMap(parents));
  const wantedParents = new Set([...incoming.keys()].flatMap(parents));
  const obsoleteDirectories = new Map();
  // A directory can disappear only if its entire remaining tree is made up of
  // verified managed deletions. Leave project-created files, links and folders alone.
  async function planEmptyDirectory(path) {
    if (obsoleteDirectories.has(path)) return true;
    if (path.split('/').length < 3 || !removedParents.has(path) || wantedParents.has(path)) return false;
    const before = await inspectTarget(workspace, path);
    if (before?.kind !== 'directory') return false;
    for (const node of await readdir(join(workspace, path), { withFileTypes: true })) {
      const child = `${path}/${node.name}`;
      if (node.isFile() && removals.has(child)) continue;
      if (node.isDirectory() && await planEmptyDirectory(child)) continue;
      return false;
    }
    obsoleteDirectories.set(path, { path, before, after: null });
    return true;
  }
  for (const path of replacements) {
    try {
      if (await planEmptyDirectory(path)) writes.set(path, { path, before: null, after: incoming.get(path) });
      else addConflict(path, '目标目录含未获准移除的项目内容。');
    } catch (error) {
      addConflict(path, error.message);
    }
  }
  for (const path of new Set([...removals.keys()].flatMap(parents))) {
    try {
      await planEmptyDirectory(path);
    } catch {
      // Pruning an obsolete directory is optional unless the new source needs
      // that exact path as a file. Required paths are checked above.
    }
  }

  const newDirectories = new Map();
  for (const path of new Set([...writes.keys()].flatMap(parents))) {
    try {
      const state = await inspectTarget(workspace, path);
      if (state?.kind === 'directory') continue;
      if (state && !removals.has(state.kind === 'blocked' ? state.path : path)) {
        addConflict(path, '上级路径不是可移除的套件文件。');
        continue;
      }
      newDirectories.set(path, { path, before: null, after: { kind: 'directory', mode: 0o777 & ~process.umask() } });
    } catch (error) {
      addConflict(path, error.message);
    }
  }

  const depthOrder = (a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path);
  return {
    installed,
    preserved,
    conflicts,
    entries: [
      ...removals.values(),
      ...[...obsoleteDirectories.values()].sort((a, b) => depthOrder(b, a)),
      ...[...newDirectories.values()].sort(depthOrder),
      ...writes.values(),
    ],
    differences: [...removals.values(), ...writes.values()].map(({ path, before, after }) => ({
      path, change: before ? (after ? 'update' : 'remove') : 'add',
    })),
  };
}
