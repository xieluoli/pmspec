import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { chmod, link, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  blockedDirectory, findAgentNameConflicts, isManagedTarget, journalRelative, manifestRelative, statIfPresent,
} from '../../pmspec-init/scripts/inventory.mjs';

export async function inspectTarget(workspace, path) {
  const parts = path.split('/');
  let parent = workspace;
  for (const [index, part] of parts.entries()) {
    const target = join(parent, part);
    const stat = await statIfPresent(target);
    if (!stat) return null;
    // On name-insensitive filesystems stat may succeed for another entry spelling.
    if (!(await readdir(parent)).includes(part)) {
      throw new Error(`文件系统将不同拼写解析为同一项，请先核对大小写或名称规范：${parts.slice(0, index + 1).join('/')}`);
    }
    if (index === parts.length - 1) {
      const mode = stat.mode & 0o777;
      if (stat.isDirectory()) return { kind: 'directory', mode };
      if (!stat.isFile()) throw new Error('目标不是普通文件或目录。');
      return { kind: 'file', mode, bytes: await readFile(target) };
    }
    if (stat.isFile()) return { kind: 'blocked', path: parts.slice(0, index + 1).join('/') };
    if (!stat.isDirectory()) throw new Error('上级路径不是普通目录。');
    parent = target;
  }
}

export function equalState(left, right) {
  if (left === right) return true;
  if (!left || !right || left.kind !== right.kind || left.mode !== right.mode) return false;
  return left.kind === 'directory' || (left.kind === 'file' && left.bytes.equals(right.bytes));
}

export async function hasJournal(workspace, host) {
  const path = join(workspace, journalRelative(host));
  const blocked = await blockedDirectory(dirname(path));
  if (blocked) throw new Error(`不能检查升级记录：${blocked.path}`);
  const stat = await statIfPresent(path);
  if (stat && !stat.isDirectory()) throw new Error(`升级记录不是普通目录：${path}`);
  return Boolean(stat);
}

function serialize(state) {
  if (!state) return null;
  const { kind, mode } = state;
  return kind === 'file' ? { kind, mode, bytes: state.bytes.toString('base64') } : { kind, mode };
}

function deserialize(state) {
  if (state === null) return null;
  if (!state || !Number.isInteger(state.mode) || state.mode < 0 || state.mode > 0o777) throw new Error('升级记录的文件权限无效');
  if (state.kind === 'directory') return state;
  if (state.kind !== 'file' || typeof state.bytes !== 'string') throw new Error('升级记录的文件状态无效');
  const bytes = Buffer.from(state.bytes, 'base64');
  if (bytes.toString('base64') !== state.bytes) throw new Error('升级记录的文件内容无效');
  return { ...state, bytes };
}

async function readRecord(path) {
  if (!(await statIfPresent(path))?.isFile()) throw new Error(`缺少普通升级记录文件：${path}`);
  return JSON.parse(await readFile(path, 'utf8'));
}

async function saveProgress(journal, progress) {
  const temporary = join(journal, 'progress.next');
  // Repeated recovery may find the discarded temporary from a prior interruption.
  const stat = await statIfPresent(temporary);
  if (stat && !stat.isFile()) throw new Error('异常的升级进度临时文件');
  if (stat) await unlink(temporary);
  await writeFile(temporary, JSON.stringify(progress), { flag: 'wx' });
  await rename(temporary, join(journal, 'progress.json'));
}

async function prepareJournal(workspace, host, entries) {
  const path = join(workspace, journalRelative(host));
  const parent = dirname(path);
  const blocked = await blockedDirectory(parent);
  if (blocked) throw new Error(`无法记录升级事务：${blocked.path}`);
  await mkdir(parent, { recursive: true });
  const staging = await mkdtemp(join(parent, '.pmspec-journal-'));
  try {
    const token = randomUUID();
    const record = entries.map(({ path, before, after }) => ({ path, before: serialize(before), after: serialize(after) }));
    await writeFile(join(staging, 'plan.json'), JSON.stringify({ schema: 1, host, token, entries: record }));
    await writeFile(join(staging, 'progress.json'), JSON.stringify({ phase: 'forward', applied: 0 }));
    if (await statIfPresent(path)) throw new Error('已有升级记录，请先恢复。');
    await rename(staging, path);
    return { path, token, entries };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

async function discardJournal(path) {
  const staging = await mkdtemp(join(dirname(path), '.pmspec-journal-'));
  await rename(path, join(staging, 'completed'));
  await rm(staging, { recursive: true, force: true });
}

async function readJournal(workspace, host) {
  const path = join(workspace, journalRelative(host));
  const record = await readRecord(join(path, 'plan.json'));
  if (record.schema !== 1 || record.host !== host || !/^[a-f0-9-]{36}$/u.test(record.token) || !Array.isArray(record.entries)) {
    throw new Error('升级记录无效，请保留现场以便核对');
  }
  const entries = record.entries.map(entry => ({
    path: entry.path, before: deserialize(entry.before), after: deserialize(entry.after),
  }));
  const manifest = manifestRelative(host);
  const files = entries.filter(({ before, after }) => before?.kind === 'file' || after?.kind === 'file');
  if (files.some(({ path }) => typeof path !== 'string' || (!isManagedTarget(path, host) && path !== manifest))) {
    throw new Error('升级记录含非套件文件');
  }
  for (const entry of entries) {
    const directory = entry.before?.kind === 'directory' || entry.after?.kind === 'directory';
    if (entry.before && entry.after && (directory || entry.before.kind !== entry.after.kind)) throw new Error('升级记录混合文件与目录操作');
    if (directory && !files.some(({ path }) => path.startsWith(`${entry.path}/`))) throw new Error('升级记录含非套件目录');
    if (!entry.before && !entry.after) throw new Error('升级记录含空操作');
  }
  const progress = await readRecord(join(path, 'progress.json'));
  if (!['forward', 'rollback'].includes(progress.phase) || !Number.isInteger(progress.applied) || progress.applied < 0 || progress.applied > entries.length) {
    throw new Error('升级进度记录无效');
  }
  return { path, token: record.token, entries, progress };
}

function stagePath(workspace, journal, index) {
  const entry = journal.entries[index];
  return join(dirname(join(workspace, entry.path)), `.pmspec-write-${journal.token}-${index}`);
}

async function clearStage(path) {
  const stat = await statIfPresent(path).catch(error => {
    if (error.code === 'ENOTDIR') return null;
    throw error;
  });
  if (stat && !stat.isFile()) throw new Error(`升级临时文件发生变化：${path}`);
  if (stat) await unlink(path);
}

async function transition(workspace, journal, index, before, after) {
  const { path } = journal.entries[index];
  const destination = join(workspace, path);
  if (!equalState(await inspectTarget(workspace, path), before)) throw new Error(`项目路径发生变化：${path}`);
  if (!after) {
    if (before.kind === 'directory') await rmdir(destination);
    else await unlink(destination);
  } else if (after.kind === 'directory') {
    // Publish the exact mode with mkdir so interruption cannot leave an intermediate mode.
    const mask = process.umask(0);
    try {
      mkdirSync(destination, { mode: after.mode });
    } finally {
      process.umask(mask);
    }
  } else {
    const staging = stagePath(workspace, journal, index);
    await writeFile(staging, after.bytes, { mode: 0o600, flag: 'wx' });
    await chmod(staging, after.mode);
    if (!equalState(await inspectTarget(workspace, path), before)) throw new Error(`项目路径发生变化：${path}`);
    if (before) await rename(staging, destination);
    else {
      await link(staging, destination);
      await clearStage(staging);
    }
  }
}

export async function recoverJournal(workspace, host) {
  if (!(await hasJournal(workspace, host))) return false;
  const journal = await readJournal(workspace, host);
  const progress = journal.progress;
  if (progress.phase === 'forward') {
    if (progress.applied === journal.entries.length) {
      await discardJournal(journal.path);
      return true;
    }
    const index = progress.applied;
    const { path, before, after } = journal.entries[index];
    const current = await inspectTarget(workspace, path);
    if (equalState(current, after)) progress.applied++;
    else if (!equalState(current, before)) throw new Error(`中断后项目路径发生变化，已保留现场：${path}`);
    await clearStage(stagePath(workspace, journal, index));
    progress.phase = 'rollback';
    await saveProgress(journal.path, progress);
  }
  while (progress.applied) {
    const index = progress.applied - 1;
    const { path, before, after } = journal.entries[index];
    const current = await inspectTarget(workspace, path);
    if (!equalState(current, before)) {
      if (!equalState(current, after)) throw new Error(`中断后项目路径发生变化，已保留现场：${path}`);
      if (before?.kind === 'file' && path.split('/')[1] === 'agents') {
        const [conflict] = await findAgentNameConflicts(workspace, host, [path]);
        if (conflict) throw new Error(`恢复角色会与项目配置冲突：${conflict.path} · ${conflict.reason}`);
      }
      await clearStage(stagePath(workspace, journal, index));
      await transition(workspace, journal, index, after, before);
    }
    await clearStage(stagePath(workspace, journal, index));
    progress.applied--;
    await saveProgress(journal.path, progress);
  }
  await discardJournal(journal.path);
  return true;
}

export async function applyJournaled(workspace, host, entries) {
  if (!entries.length) return;
  const journal = await prepareJournal(workspace, host, entries);
  try {
    for (const [index, { before, after }] of entries.entries()) {
      await transition(workspace, journal, index, before, after);
      await saveProgress(journal.path, { phase: 'forward', applied: index + 1 });
    }
  } catch (error) {
    try {
      await recoverJournal(workspace, host);
    } catch (recoverError) {
      throw new Error(`${error.message}\n未完成更新恢复：${recoverError.message}`);
    }
    throw error;
  }
  await discardJournal(journal.path);
}
