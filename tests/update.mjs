import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { access, chmod, cp, link, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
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

function argsFor(script, workspace, host, source, ...flags) {
  return [script, '--host', host, '--workspace', workspace, ...(source ? ['--source', source.directory] : []), ...flags];
}

function update(script, workspace, host, source, ...flags) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [
    ...argsFor(script, workspace, host, source, ...flags),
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
  const toDirectory = 'pmspec-explore/references/from-file';
  const toFile = 'pmspec-explore/references/from-folder';
  const text = await readFile(join(root, 'skills', skill), 'utf8');
  const changed = text + '\n新版已提交的版本说明。\n';
  const previous = await snapshot('previous', async directory => {
    await write(join(directory, 'skills', obsolete), '# 旧版示例\n');
    await write(join(directory, 'skills', toDirectory), '原始文件\n');
    await write(join(directory, 'skills', toFile, 'subdirectory', 'previous.md'), '原始目录内容\n');
    await rm(join(directory, 'skills/pmspec-apply/scripts/xxie-gate.mjs'));
    await rm(join(directory, 'skills/pmspec-apply/scripts/xxie-gate-reviewer.mjs'));
  });
  const next = await snapshot('next', async directory => {
    await write(join(directory, 'skills', skill), changed);
    await write(join(directory, 'skills/pmspec-example/SKILL.md'), '# 新增示例技能\n');
    await write(join(directory, 'skills', toFile), '新版文件\n');
    await write(join(directory, 'skills', toDirectory, 'next.md'), '新版目录内容\n');
  });
  const oldPreview = await snapshot('old-preview', async directory => {
    const delivery = join(directory, 'skills/pmspec-apply/references/delivery.md');
    await write(delivery, (await readFile(delivery, 'utf8')).replace(' review-pr ', ' merge-pr '));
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
    const installedToFile = join(workspace, skillRoot, toFile);
    const installedToDirectory = join(workspace, skillRoot, toDirectory);
    const manifest = join(workspace, `pmspec/.pmspec-install-${host}.json`);
    await write(projectAgent, '项目定制角色\n');
    const projectHooks = join(workspace, '.codex/hooks.json');
    const projectConfig = join(workspace, '.codex/config.toml');
    const optOut = join(workspace, '.git/pmspec-xxie/policy.json');
    const enabledChoice = join(workspace, '.git/pmspec-xxie/enforced.json');
    const privateEntry = join(workspace, '.git/pmspec-xxie-entry.mjs');
    const customXXIE = join(workspace, '.codex/agents/xxie.toml');
    const customRole = 'name = "xxie"\ndescription = "音序隔离样本"\ndeveloper_instructions = "保留既有试听路径。"\n';
    if (host === 'codex') {
      git(workspace, 'init', '--quiet');
      await write(projectHooks, '{"hooks":{"SessionStart":[]}}\n');
      await write(projectConfig, '[features]\nhooks = false\n');
      await write(optOut, '{"repository":"github.com/example/fixture","enabled":false}\n');
    }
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
    assert.equal(installed.report.xxieGateProbe, undefined);
    assert.equal(installed.report.xxieEntrypoint, undefined);
    assert.equal(initialManifest.files[`${skillRoot}/${skill}`], createHash('sha256').update(text).digest('hex'));
    if (host === 'codex') {
      await write(customXXIE, customRole);
      await write(enabledChoice, '{"fixture":"existing activation bytes"}\n');
    }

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
    const projectAddition = join(installedToFile, 'subdirectory', 'local.md');
    await write(projectAddition, '项目目录内容\n');
    const blockedTopology = update(installedScript, workspace, host, next);
    assert.equal(blockedTopology.status, 1);
    assert(blockedTopology.report.conflicts.some(({ reason }) => /项目内容/u.test(reason)));
    assert.equal(await readFile(projectAddition, 'utf8'), '项目目录内容\n');
    assert.equal(await readFile(installedToDirectory, 'utf8'), '原始文件\n');
    await unlink(projectAddition);
    await chmod(installedSkill, 0o600);
    if (host === 'codex') {
      await symlink(installedSkill, privateEntry);
      const conflict = update(installedScript, workspace, host, next, '--check');
      assert.equal(conflict.status, 1);
      assert.ok(conflict.report.conflicts.some(({ path }) => path === privateEntry));
      await unlink(privateEntry);
      const preview = update(installedScript, workspace, host, next, '--check');
      assert.equal(preview.status, 0, preview.stderr);
      assert.equal(preview.report.xxieEntrypoint, privateEntry);
      await assert.rejects(access(privateEntry), { code: 'ENOENT' });
    }
    const upgrade = update(installedScript, workspace, host, next, '--revision', next.revision);
    assert.equal(upgrade.status, 0, upgrade.stderr);
    assert.equal(upgrade.report.previousRevision, previous.revision);
    assert.equal(upgrade.report.revision, next.revision);
    if (host === 'codex') {
      assert.match(upgrade.report.xxieGateProbe, /pmspec-xxie\/engine\/xxie-gate\.mjs" probe --workspace \./u);
      assert.equal(upgrade.report.xxieEntrypoint, privateEntry);
      assert.deepEqual(await readFile(privateEntry), await readFile(join(workspace, skillRoot, 'pmspec-apply/runtime/xxie-entry.mjs')));
      assert.ok(upgrade.report.differences.some(change => change.path.endsWith('/xxie-gate-reviewer.mjs')));
      assert.ok(upgrade.report.preserved.includes('.codex/agents/xxie.toml'));
      assert.equal(await readFile(customXXIE, 'utf8'), customRole);
      assert.equal(await readFile(projectHooks, 'utf8'), '{"hooks":{"SessionStart":[]}}\n');
      assert.equal(await readFile(projectConfig, 'utf8'), '[features]\nhooks = false\n');
      assert.equal(await readFile(optOut, 'utf8'), '{"repository":"github.com/example/fixture","enabled":false}\n');
      assert.equal(await readFile(enabledChoice, 'utf8'), '{"fixture":"existing activation bytes"}\n');
    } else {
      assert.equal(upgrade.report.xxieGateProbe, undefined);
      assert.equal(upgrade.report.xxieEntrypoint, undefined);
    }
    assert.equal(await readFile(installedSkill, 'utf8'), changed);
    assert.equal((await stat(installedSkill)).mode & 0o777, 0o600);
    assert.equal(await readFile(installedToFile, 'utf8'), '新版文件\n');
    assert.equal(await readFile(join(installedToDirectory, 'next.md'), 'utf8'), '新版目录内容\n');
    assert.equal(await readFile(projectAgent, 'utf8'), '项目定制角色\n');
    assert.equal(await readFile(installedExample, 'utf8'), '# 新增示例技能\n');
    await assert.rejects(access(installedObsolete), { code: 'ENOENT' });
    await assert.rejects(access(dirname(installedObsolete)), { code: 'ENOENT' });
    const repeated = update(installedScript, workspace, host, next);
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.deepEqual(repeated.report.differences, []);
    assert.equal(repeated.report.manifestChanged, false);

    if (host === 'codex') {
      const receipt = await readFile(manifest);
      const delivery = join(workspace, skillRoot, 'pmspec-apply/references/delivery.md');
      const entryDocs = await readFile(delivery);
      for (const extra of [['--check'], []]) {
        const blocked = update(installedScript, workspace, host, previous, ...extra);
        assert.equal(blocked.status, 1);
        assert.match(blocked.stderr, /已选择启用 XXIE.*完整阶段入口/u);
        assert.deepEqual(await readFile(manifest), receipt);
        assert.deepEqual(await readFile(delivery), entryDocs);
        assert.equal(await readFile(installedSkill, 'utf8'), changed);
      }
      const previewDowngrade = update(installedScript, workspace, host, oldPreview);
      assert.equal(previewDowngrade.status, 1);
      assert.match(previewDowngrade.stderr, /完整阶段入口/u);
      assert.deepEqual(await readFile(manifest), receipt);
      assert.deepEqual(await readFile(delivery), entryDocs);
      await unlink(enabledChoice);
      await write(optOut, '{"enabled":true}\n');
      const legacyOptIn = update(installedScript, workspace, host, previous);
      assert.equal(legacyOptIn.status, 1);
      assert.match(legacyOptIn.stderr, /完整阶段入口/u);
      assert.deepEqual(await readFile(manifest), receipt);
      await write(optOut, '{"enabled":false}\n');
    }
    const rolledBack = update(installedScript, workspace, host, previous, '--revision', previous.revision);
    assert.equal(rolledBack.status, 0, rolledBack.stderr);
    assert.equal(await readFile(installedSkill, 'utf8'), text);
    assert.equal((await stat(installedSkill)).mode & 0o777, 0o600);
    assert.equal(await readFile(installedToDirectory, 'utf8'), '原始文件\n');
    assert.equal(await readFile(join(installedToFile, 'subdirectory', 'previous.md'), 'utf8'), '原始目录内容\n');
    assert.equal(await readFile(installedObsolete, 'utf8'), '# 旧版示例\n');
    assert.equal(await readFile(projectAgent, 'utf8'), '项目定制角色\n');
    await assert.rejects(access(installedExample), { code: 'ENOENT' });
    await assert.rejects(access(dirname(installedExample)), { code: 'ENOENT' });
    assert.deepEqual(JSON.parse(await readFile(manifest, 'utf8')), initialManifest);
  }

  const launcher = 'pmspec-apply/runtime/xxie-entry.mjs';
  const launcherA = await readFile(join(root, 'skills', launcher), 'utf8');
  const launcherB = launcherA + '\n// Release B fixture\n';
  const releaseA = await snapshot('launcher-release-a', async () => {});
  const releaseB = await snapshot('launcher-release-b', async directory => {
    await write(join(directory, 'skills', launcher), launcherB);
    await write(join(directory, 'skills', skill), changed);
  });
  const commonCheckout = join(temporary, 'launcher-repository');
  const launcherWorktree = join(temporary, 'launcher-worktree');
  await mkdir(commonCheckout);
  git(commonCheckout, 'init', '--quiet');
  git(commonCheckout, '-c', 'user.name=PMSpec Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '--quiet', '--allow-empty', '-m', 'product');
  git(commonCheckout, 'worktree', 'add', '--detach', launcherWorktree);
  const installA = spawnSync(process.execPath, [
    join(releaseA.directory, 'skills/pmspec-init/scripts/install.mjs'), '--host', 'codex', '--workspace', launcherWorktree,
  ], { encoding: 'utf8' });
  assert.equal(installA.status, 0, installA.stderr);
  const gitPrivate = join(commonCheckout, '.git');
  const launcherPath = join(gitPrivate, 'pmspec-xxie-entry.mjs');
  const privateJournal = join(gitPrivate, '.pmspec-update-codex-xxie.journal');
  assert.equal(JSON.parse(installA.stdout).xxieEntrypoint, launcherPath);
  const installedUpdater = join(launcherWorktree, '.agents/skills/pmspec-update/scripts/update.mjs');
  const regularSkill = join(launcherWorktree, '.agents/skills', skill);
  const launcherManifest = join(launcherWorktree, 'pmspec/.pmspec-install-codex.json');
  const beforeManifest = await readFile(launcherManifest);
  const settings = new Map([
    [join(gitPrivate, 'pmspec-xxie/enforced.json'), '{"fixture":"previously enabled"}\n'],
    [join(gitPrivate, 'pmspec-xxie/policy.json'), '{"fixture":"private policy"}\n'],
    [join(gitPrivate, 'pmspec-xxie/engine/xxie-gate.mjs'), '// Existing trusted engine fixture\n'],
  ]);
  for (const [file, content] of settings) await write(file, content);
  const preservedA = async () => {
    assert.equal(await readFile(launcherPath, 'utf8'), launcherA);
    assert.equal(await readFile(regularSkill, 'utf8'), text);
    assert.deepEqual(await readFile(launcherManifest), beforeManifest);
    await assert.rejects(access(privateJournal), { code: 'ENOENT' });
    for (const [file, content] of settings) assert.equal(await readFile(file, 'utf8'), content);
  };
  await preservedA();
  const stagedUpdate = update(installedUpdater, launcherWorktree, 'codex', releaseB, '--check');
  assert.equal(stagedUpdate.status, 0, stagedUpdate.stderr);
  assert.ok(stagedUpdate.report.differences.some(({ path, change }) => path === launcherPath && change === 'update'));
  await preservedA();

  await writeFile(launcherPath, launcherA + '\n// Project edit\n');
  const modified = update(installedUpdater, launcherWorktree, 'codex', releaseB);
  assert.equal(modified.status, 1);
  assert.ok(modified.report.conflicts.some(({ path }) => path === launcherPath));
  assert.match(await readFile(launcherPath, 'utf8'), /Project edit/u);
  assert.equal(await readFile(regularSkill, 'utf8'), text);
  await unlink(launcherPath);
  await symlink(join(releaseA.directory, 'skills', launcher), launcherPath);
  const linkedLauncher = update(installedUpdater, launcherWorktree, 'codex', releaseB);
  assert.equal(linkedLauncher.status, 1);
  assert.ok(linkedLauncher.report.conflicts.some(({ path }) => path === launcherPath));
  await unlink(launcherPath);
  await writeFile(launcherPath, launcherA, { mode: 0o600 });

  const checkoutJournal = join(launcherWorktree, 'pmspec/.pmspec-update-codex.journal');
  await write(join(checkoutJournal, 'plan.json'), JSON.stringify({
    schema: 1, host: 'codex', token: '00000000-0000-0000-0000-000000000000',
    entries: [{ path: 'pmspec-xxie-entry.mjs', before: null, after: { kind: 'file', mode: 0o600, bytes: 'Zml4dHVyZQ==' } }],
  }));
  const invalidRecovery = update(installedUpdater, launcherWorktree, 'codex', null, '--recover');
  assert.equal(invalidRecovery.status, 1);
  assert.match(invalidRecovery.stderr, /升级记录含非套件文件/u);
  await rm(checkoutJournal, { recursive: true });
  await preservedA();

  const failManifest = join(temporary, 'fail-launcher-manifest.cjs');
  await write(failManifest, `
    const assert = require('node:assert/strict');
    const fs = require('node:fs/promises');
    const rename = fs.rename;
    fs.rename = async (from, to) => {
      if (to === ${JSON.stringify(launcherManifest)}) {
        assert.equal(await fs.readFile(${JSON.stringify(launcherPath)}, 'utf8'), ${JSON.stringify(launcherB)});
        assert.equal(await fs.readFile(${JSON.stringify(regularSkill)}, 'utf8'), ${JSON.stringify(changed)});
        if (process.env.PMSPEC_TEST_INTERRUPT_LAUNCHER) process.kill(process.pid, 'SIGTERM');
        throw new Error('fixture: manifest publication failed after the launcher and ordinary skill changed');
      }
      return rename(from, to);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const failedUpdate = spawnSync(process.execPath, [
    '--require', failManifest, ...argsFor(installedUpdater, launcherWorktree, 'codex', releaseB),
  ], { encoding: 'utf8' });
  assert.equal(failedUpdate.status, 1);
  assert.match(failedUpdate.stderr, /fixture: manifest publication failed/u);
  await preservedA();

  const stoppedUpdate = spawnSync(process.execPath, [
    '--require', failManifest, ...argsFor(installedUpdater, launcherWorktree, 'codex', releaseB),
  ], { encoding: 'utf8', env: { ...process.env, PMSPEC_TEST_INTERRUPT_LAUNCHER: '1' } });
  assert.equal(stoppedUpdate.signal, 'SIGTERM');
  assert.equal(await readFile(launcherPath, 'utf8'), launcherB);
  assert.equal(await readFile(regularSkill, 'utf8'), changed);
  const otherRecovery = update(newScript, commonCheckout, 'codex', null, '--recover');
  assert.equal(otherRecovery.status, 1);
  assert.match(otherRecovery.stderr, /另一工作树/u);
  const ownRecovery = update(newScript, launcherWorktree, 'codex', null, '--recover');
  assert.equal(ownRecovery.status, 0, ownRecovery.stderr);
  assert.equal(ownRecovery.report.recovered, true);
  await preservedA();

  const launchedB = update(installedUpdater, launcherWorktree, 'codex', releaseB);
  assert.equal(launchedB.status, 0, launchedB.stderr);
  assert.equal(await readFile(launcherPath, 'utf8'), launcherB);
  assert.equal(await readFile(regularSkill, 'utf8'), changed);
  for (const [file, content] of settings) assert.equal(await readFile(file, 'utf8'), content);
  const settled = update(installedUpdater, launcherWorktree, 'codex', releaseB);
  assert.equal(settled.status, 0, settled.stderr);
  assert.deepEqual(settled.report.differences, []);
  assert.equal(settled.report.manifestChanged, false);
  await assert.rejects(access(privateJournal), { code: 'ENOENT' });
  console.info('通过：Git 私有 XXIE 入口换版、手改与符号链接拒绝、整笔回滚、工作树隔离恢复和幂等');

  const legacyText = '# 受信的旧提案入口\n';
  const legacyPartial = 'pmspec-review/references/old-rule.md';
  const legacyUninstalled = 'pmspec-review/references/not-installed.md';
  const legacy = await snapshot('legacy', async directory => {
    await write(join(directory, 'skills/pmspec-propose/SKILL.md'), legacyText);
    await write(join(directory, 'skills', legacyPartial), '保留旧项目已装资料\n');
    await write(join(directory, 'skills', legacyUninstalled), '未安装旧项目资料\n');
    await rm(join(directory, 'skills/pmspec-apply-artifacts'), { recursive: true });
    await rm(join(directory, 'skills/pmspec-update'), { recursive: true });
    await rm(join(directory, 'skills/pmspec-init/agents/xxie.md'));
    await rm(join(directory, 'skills/pmspec-init/agents/xxie.toml'));
    await rm(join(directory, 'skills/pmspec-init/scripts/inventory.mjs'));
    await rm(join(directory, 'skills/pmspec-propose/references/xxie.md'));
    await rm(join(directory, 'skills/pmspec-propose/references/project-learning.md'));
  });
  const legacyWorkspace = join(temporary, 'legacy-workspace');
  const legacyTarget = join(legacyWorkspace, '.agents/skills/pmspec-propose/SKILL.md');
  const legacyPartialTarget = join(legacyWorkspace, '.agents/skills', legacyPartial);
  await write(legacyTarget, legacyText);
  await write(legacyPartialTarget, '保留旧项目已装资料\n');
  await chmod(legacyPartialTarget, 0o600);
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
  assert.equal(await readFile(legacyPartialTarget, 'utf8'), '保留旧项目已装资料\n');
  assert.equal((await stat(legacyPartialTarget)).mode & 0o777, 0o600);
  await assert.rejects(access(join(legacyWorkspace, '.agents/skills', legacyUninstalled)), { code: 'ENOENT' });
  await assert.rejects(access(join(legacyWorkspace, '.agents/skills/pmspec-review/SKILL.md')), { code: 'ENOENT' });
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

  for (const host of ['codex', 'claude']) {
    const workspace = join(temporary, `${host}-alias`);
    const aliasPath = host === 'codex' ? '.codex/agents/custom-lead.toml' : '.claude/agents/custom-lead.md';
    const alias = host === 'codex' ? 'name = "xxie"\n' : '---\nname: xxie\ntools: Read\n---\n';
    await write(join(workspace, aliasPath), alias);
    const result = update(newScript, workspace, host, next);
    assert.equal(result.status, 1);
    assert(result.report.conflicts.some(({ path }) => path === aliasPath));
    assert.equal(await readFile(join(workspace, aliasPath), 'utf8'), alias);
    await assert.rejects(access(join(workspace, 'pmspec')), { code: 'ENOENT' });
  }

  const casePath = 'pmspec-explore/references';
  const originalCase = await snapshot('case-before', async directory => {
    await write(join(directory, 'skills', casePath, 'Guide.md'), '大小写变更前\n');
  });
  const changedCase = await snapshot('case-after', async directory => {
    await write(join(directory, 'skills', casePath, 'guide.md'), '大小写变更前\n');
  });
  const casingWorkspace = join(temporary, 'casing-workspace');
  await mkdir(casingWorkspace);
  const preparedCase = update(newScript, casingWorkspace, 'codex', originalCase);
  assert.equal(preparedCase.status, 0, preparedCase.stderr);
  const caseRoot = join(casingWorkspace, '.agents/skills', casePath);
  const alternateCase = join(caseRoot, 'guide.md');
  const oldCase = join(caseRoot, 'Guide.md');
  const insensitive = await access(alternateCase).then(() => true, () => false);
  // A separate genuine entry and its project-owned link must survive regardless of casing behavior.
  const localLink = join(caseRoot, 'project-copy.md');
  await link(oldCase, localLink);
  const changedCaseResult = update(newScript, casingWorkspace, 'codex', changedCase);
  if (insensitive) {
    assert.equal(changedCaseResult.status, 1);
    assert(changedCaseResult.report.conflicts.some(({ reason }) => /解析为同一项/u.test(reason)));
    assert.equal(await readFile(oldCase, 'utf8'), '大小写变更前\n');
    const intermediate = join(caseRoot, 'rename-intermediate.md');
    await rename(oldCase, intermediate);
    await rename(intermediate, alternateCase);
    const removedUpstream = update(newScript, casingWorkspace, 'codex', next);
    assert.equal(removedUpstream.status, 1, '上游删除不能删除用户已经改名的文件');
    assert(removedUpstream.report.conflicts.some(({ path, reason }) => path.endsWith('/Guide.md') && /解析为同一项/u.test(reason)));
    assert((await readdir(caseRoot)).includes('guide.md'));
    assert.equal(await readFile(alternateCase, 'utf8'), '大小写变更前\n');
  } else {
    assert.equal(changedCaseResult.status, 0, changedCaseResult.stderr);
    await assert.rejects(access(oldCase), { code: 'ENOENT' });
    assert.equal(await readFile(alternateCase, 'utf8'), '大小写变更前\n');
  }
  assert.equal(await readFile(localLink, 'utf8'), '大小写变更前\n');

  const crash = join(temporary, 'crash-workspace');
  await mkdir(crash);
  const crashFixture = 'pmspec-explore/references/interruption-fixture';
  const crashSnapshot = (name, content) => snapshot(name, async directory => {
    const base = join(directory, 'skills', crashFixture);
    await mkdir(base, { recursive: true });
    await Promise.all(Array.from({ length: 220 }, (_, index) =>
      writeFile(join(base, `${String(index).padStart(4, '0')}.md`), content)));
  });
  const oldCrash = await crashSnapshot('interruption-before', '中断前\n');
  const newCrash = await crashSnapshot('interruption-after', '新版\n');
  const installedCrash = update(newScript, crash, 'codex', oldCrash);
  assert.equal(installedCrash.status, 0, installedCrash.stderr);
  const first = join(crash, '.agents/skills', crashFixture, '0000.md');
  const journal = join(crash, 'pmspec/.pmspec-update-codex.journal');
  const crashManifest = join(crash, 'pmspec/.pmspec-install-codex.json');
  await chmod(first, 0o600);
  const child = spawn(process.execPath, argsFor(newScript, crash, 'codex', newCrash), { stdio: 'ignore' });
  const exited = once(child, 'exit');
  try {
    const deadline = Date.now() + 10000;
    for (; Date.now() < deadline && child.exitCode === null; await sleep(2)) {
      if (await readFile(first, 'utf8') === '新版\n') {
        child.kill('SIGTERM');
        break;
      }
    }
    assert.equal((await exited)[1], 'SIGTERM', '更新尚未完成时实际终止进程');
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }
  assert.equal(await readFile(first, 'utf8'), '新版\n');
  assert.equal(JSON.parse(await readFile(crashManifest, 'utf8')).revision, oldCrash.revision);
  const progressFile = join(journal, 'progress.json');
  const pendingProgress = await readFile(progressFile, 'utf8');
  const missingSource = { directory: join(temporary, 'missing-source') };
  const pendingCheck = update(newScript, crash, 'codex', missingSource, '--check');
  assert.equal(pendingCheck.status, 1);
  assert.match(pendingCheck.stderr, /未处理的升级记录.*--recover/u);
  assert.equal(await readFile(progressFile, 'utf8'), pendingProgress, '预检不能替用户恢复');
  if (insensitive) {
    const renamed = join(dirname(first), '0000.MD');
    const intermediate = join(dirname(first), 'rename-intermediate.md');
    await rename(first, intermediate);
    await rename(intermediate, renamed);
    const protectedRename = update(newScript, crash, 'codex', null, '--recover');
    assert.equal(protectedRename.status, 1, '恢复不能覆盖用户在中断后改名的文件');
    assert.match(protectedRename.stderr, /解析为同一项/u);
    assert((await readdir(dirname(first))).includes('0000.MD'));
    assert.equal(await readFile(renamed, 'utf8'), '新版\n');
    await rename(renamed, intermediate);
    await rename(intermediate, first);
  }
  await write(first, '项目在中断后的改动\n');
  const protectedEdit = update(newScript, crash, 'codex', null, '--recover');
  assert.equal(protectedEdit.status, 1);
  assert.match(protectedEdit.stderr, /项目路径发生变化/u);
  assert.equal(await readFile(first, 'utf8'), '项目在中断后的改动\n');
  await write(first, '新版\n');
  const recovered = update(newScript, crash, 'codex', null, '--recover');
  assert.equal(recovered.status, 0, recovered.stderr);
  assert.equal(recovered.report.recovered, true);
  assert.equal(await readFile(first, 'utf8'), '中断前\n');
  assert.equal((await stat(first)).mode & 0o777, 0o600);
  await assert.rejects(access(journal), { code: 'ENOENT' });
  const recoveryRetry = update(newScript, crash, 'codex', newCrash);
  assert.equal(recoveryRetry.status, 0, recoveryRetry.stderr);
  assert.equal(JSON.parse(await readFile(crashManifest, 'utf8')).revision, newCrash.revision);

  // Simulate a downgrade interrupted after deleting the managed role but
  // before recording progress. The user's new role must win during recovery.
  const managedRole = '.codex/agents/xxie.toml';
  const roleBackup = await readFile(join(crash, managedRole));
  await unlink(join(crash, managedRole));
  await write(join(journal, 'plan.json'), JSON.stringify({
    schema: 1, host: 'codex', token: '6576a372-8981-43c2-9303-bac8833475f6',
    entries: [{ path: managedRole, before: { kind: 'file', mode: 0o600, bytes: roleBackup.toString('base64') }, after: null }],
  }));
  await write(progressFile, JSON.stringify({ phase: 'forward', applied: 0 }));
  const newRole = join(crash, '.codex/agents/new-project-role.toml');
  await write(newRole, 'name = "xxie"\n');
  const blockedRoleRestore = update(newScript, crash, 'codex', null, '--recover');
  assert.equal(blockedRoleRestore.status, 1);
  assert.match(blockedRoleRestore.stderr, /恢复角色.*冲突/u);
  await assert.rejects(access(join(crash, managedRole)), { code: 'ENOENT' });
  assert.equal(await readFile(newRole, 'utf8'), 'name = "xxie"\n');
  await unlink(newRole);
  const localRecoveryBeforeFetch = update(newScript, crash, 'codex', missingSource);
  assert.equal(localRecoveryBeforeFetch.status, 1);
  assert.match(localRecoveryBeforeFetch.stderr, /missing-source/u);
  assert.deepEqual(await readFile(join(crash, managedRole)), roleBackup);
  assert.equal((await stat(join(crash, managedRole))).mode & 0o777, 0o600);
  await assert.rejects(access(journal), { code: 'ENOENT' });
} finally {
  await rm(temporary, { recursive: true, force: true });
}

console.info('通过：双宿主升级预检、同名角色和项目定制保护、目录转换、权限保留、旧版迁移回退、进程中断恢复');
