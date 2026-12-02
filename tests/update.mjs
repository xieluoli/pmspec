import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const scriptRelative = 'skills/pmspec-update/scripts/update.mjs';
const temporary = await mkdtemp(join(await realpath(tmpdir()), 'pmspec-update-test-'));

function git(directory, ...args) {
  const result = spawnSync('git', ['-C', directory, ...args], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

async function snapshot(name, mutate) {
  const directory = join(temporary, name);
  await mkdir(directory);
  await cp(join(root, 'skills'), join(directory, 'skills'), { recursive: true });
  await mutate(directory);
  git(directory, 'init', '--quiet');
  git(directory, 'add', 'skills');
  git(directory, '-c', 'user.name=PMSpec Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', name);
  return { directory, revision: git(directory, 'rev-parse', 'HEAD') };
}

function update(script, workspace, host, { directory }, ...flags) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [
    script, '--host', host, '--workspace', workspace, '--source', directory, ...flags,
  ], { encoding: 'utf8' });
  return { status, stderr, report: stdout ? JSON.parse(stdout) : null };
}

async function write(path, content) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

try {
  const skill = 'pmspec-explore/SKILL.md';
  const obsolete = 'pmspec-explore/references/old-example/example.md';
  const text = await readFile(join(root, 'skills', skill), 'utf8');
  const changed = text + '\n新版已提交的版本说明。\n';
  const previous = await snapshot('previous', async directory => {
    await write(join(directory, 'skills', obsolete), '# 旧版示例\n');
  });
  const next = await snapshot('next', async directory => {
    await write(join(directory, 'skills', skill), changed);
    await write(join(directory, 'skills/pmspec-example/SKILL.md'), '# 新增示例技能\n');
  });
  // The local checkout is a transfer source. Its uncommitted files are not published.
  await write(join(next.directory, 'skills', skill), '# 本地草稿\n');
  const newScript = join(root, scriptRelative);

  for (const host of ['codex', 'claude']) {
    const workspace = join(temporary, host);
    const skillRoot = host === 'codex' ? '.agents/skills' : '.claude/skills';
    const agentRoot = host === 'codex' ? '.codex/agents' : '.claude/agents';
    const extension = host === 'codex' ? 'toml' : 'md';
    const installedScript = join(workspace, skillRoot, 'pmspec-update/scripts/update.mjs');
    const projectAgent = join(workspace, agentRoot, `workspace-module.${extension}`);
    const installedSkill = join(workspace, skillRoot, skill);
    const installedObsolete = join(workspace, skillRoot, obsolete);
    const installedExample = join(workspace, skillRoot, 'pmspec-example/SKILL.md');
    const manifest = join(workspace, `pmspec/.pmspec-install-${host}.json`);
    await write(projectAgent, '项目定制角色\n');
    const planned = update(newScript, workspace, host, previous, '--check');
    assert.equal(planned.status, 0, planned.stderr);
    assert.equal(planned.report.revision, previous.revision);
    assert.equal(planned.report.applied, false);
    assert.equal(planned.report.differences.some(change => change.path.endsWith(`xxie.${extension}`)), true);
    await assert.rejects(access(manifest), { code: 'ENOENT' });
    await assert.rejects(access(installedScript), { code: 'ENOENT' });

    const installed = update(newScript, workspace, host, previous);
    assert.equal(installed.status, 0, installed.stderr);
    const initialManifest = JSON.parse(await readFile(manifest, 'utf8'));
    assert.equal(initialManifest.revision, previous.revision);
    assert.equal(initialManifest.files[`${skillRoot}/${skill}`], createHash('sha256').update(text).digest('hex'));

    await write(installedSkill, '# 项目局部定制\n');
    const blocked = update(installedScript, workspace, host, next);
    assert.equal(blocked.status, 1, blocked.stderr);
    assert.equal(blocked.report.applied, false);
    assert.deepEqual(blocked.report.conflicts.map(({ path }) => path), [`${skillRoot}/${skill}`]);
    assert.equal(await readFile(installedObsolete, 'utf8'), '# 旧版示例\n');
    assert.equal(await readFile(installedSkill, 'utf8'), '# 项目局部定制\n');
    assert.deepEqual(JSON.parse(await readFile(manifest, 'utf8')), initialManifest);
    await unlink(installedSkill);
    const removedLocally = update(installedScript, workspace, host, next);
    assert.equal(removedLocally.status, 1, removedLocally.stderr);
    assert.match(removedLocally.report.conflicts[0].reason, /缺少清单记录的文件/u);
    await assert.rejects(access(installedSkill), { code: 'ENOENT' });
    await write(installedSkill, text);

    const mismatched = update(installedScript, workspace, host, next, '--revision', previous.revision);
    assert.equal(mismatched.status, 1);
    assert.match(mismatched.stderr, /来源提交已变化/);
    const upgrade = update(installedScript, workspace, host, next, '--revision', next.revision);
    assert.equal(upgrade.status, 0, upgrade.stderr);
    assert.equal(upgrade.report.previousRevision, previous.revision);
    assert.equal(upgrade.report.revision, next.revision);
    assert.equal(await readFile(installedSkill, 'utf8'), changed);
    assert.equal(await readFile(projectAgent, 'utf8'), '项目定制角色\n');
    assert.equal(await readFile(installedExample, 'utf8'), '# 新增示例技能\n');
    await assert.rejects(access(installedObsolete), { code: 'ENOENT' });
    await assert.rejects(access(dirname(installedObsolete)), { code: 'ENOENT' });
    const repeated = update(installedScript, workspace, host, next);
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.deepEqual(repeated.report.differences, []);
    assert.equal(repeated.report.manifestChanged, false);

    const rolledBack = update(installedScript, workspace, host, previous, '--revision', previous.revision);
    assert.equal(rolledBack.status, 0, rolledBack.stderr);
    assert.equal(await readFile(installedSkill, 'utf8'), text);
    assert.equal(await readFile(installedObsolete, 'utf8'), '# 旧版示例\n');
    assert.equal(await readFile(projectAgent, 'utf8'), '项目定制角色\n');
    await assert.rejects(access(installedExample), { code: 'ENOENT' });
    await assert.rejects(access(dirname(installedExample)), { code: 'ENOENT' });
    assert.deepEqual(JSON.parse(await readFile(manifest, 'utf8')), initialManifest);
  }

  const legacyText = '# 受信的旧提案入口\n';
  const legacy = await snapshot('legacy', async directory => {
    await write(join(directory, 'skills/pmspec-propose/SKILL.md'), legacyText);
    await rm(join(directory, 'skills/pmspec-update'), { recursive: true });
    await rm(join(directory, 'skills/pmspec-init/agents/xxie.md'));
    await rm(join(directory, 'skills/pmspec-init/agents/xxie.toml'));
    await rm(join(directory, 'skills/pmspec-init/scripts/inventory.mjs'));
    await rm(join(directory, 'skills/pmspec-propose/references/xxie.md'));
    await rm(join(directory, 'skills/pmspec-propose/references/project-learning.md'));
  });
  const legacyWorkspace = join(temporary, 'legacy-workspace');
  const legacyTarget = join(legacyWorkspace, '.agents/skills/pmspec-propose/SKILL.md');
  await write(legacyTarget, legacyText);
  const unmanaged = update(newScript, legacyWorkspace, 'codex', next, '--check');
  assert.equal(unmanaged.status, 1);
  assert.equal(unmanaged.report.conflicts[0].path, '.agents/skills/pmspec-propose/SKILL.md');
  const migrated = update(newScript, legacyWorkspace, 'codex', next, '--baseline', legacy.directory);
  assert.equal(migrated.status, 0, migrated.stderr);
  assert.equal(migrated.report.previousRevision, legacy.revision);
  assert.notEqual(await readFile(legacyTarget, 'utf8'), legacyText);
  const legacyRollback = update(newScript, legacyWorkspace, 'codex', legacy, '--revision', legacy.revision);
  assert.equal(legacyRollback.status, 0, legacyRollback.stderr);
  assert.equal(await readFile(legacyTarget, 'utf8'), legacyText);
  await assert.rejects(access(join(legacyWorkspace, '.agents/skills/pmspec-update')), { code: 'ENOENT' });
  await assert.rejects(access(join(legacyWorkspace, '.codex/agents/xxie.toml')), { code: 'ENOENT' });
  const afterLegacy = update(newScript, legacyWorkspace, 'codex', next);
  assert.equal(afterLegacy.status, 0, afterLegacy.stderr);

  const malformed = await snapshot('incomplete-modern', async directory => {
    await rm(join(directory, 'skills/pmspec-update'), { recursive: true });
  });
  const malformedUpdate = update(newScript, legacyWorkspace, 'codex', malformed);
  assert.equal(malformedUpdate.status, 1);
  assert.match(malformedUpdate.stderr, /来源/u);
  assert.equal(JSON.parse(await readFile(join(legacyWorkspace, 'pmspec/.pmspec-install-codex.json'), 'utf8')).revision, next.revision);

  const linkedWorkspace = join(temporary, 'linked-workspace');
  const external = join(temporary, 'other-directory');
  await mkdir(linkedWorkspace);
  await mkdir(external);
  await symlink(external, join(linkedWorkspace, '.agents'), 'dir');
  const linked = update(newScript, linkedWorkspace, 'codex', next);
  assert.equal(linked.status, 1);
  assert.match(linked.report.conflicts[0].reason, /不是普通目录/);
  await assert.rejects(access(join(external, 'skills')), { code: 'ENOENT' });

  const lockedWorkspace = join(temporary, 'locked-workspace');
  await mkdir(join(lockedWorkspace, '.pmspec-update-codex.lock'), { recursive: true });
  const locked = update(newScript, lockedWorkspace, 'codex', next);
  assert.equal(locked.status, 1);
  assert.match(locked.stderr, /已有升级锁/);
  await assert.rejects(access(join(lockedWorkspace, 'pmspec')), { code: 'ENOENT' });
} finally {
  await rm(temporary, { recursive: true, force: true });
}

console.info('通过：双宿主升级预检、来源固定、冲突保护、旧版迁移、重复执行与回退');
