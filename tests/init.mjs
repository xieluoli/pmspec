import assert from 'node:assert/strict';
import { access, chmod, cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { constants } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const script = join(root, 'skills/pmspec-init/scripts/install.mjs');
const temporary = await mkdtemp(join(await realpath(tmpdir()), 'pmspec-init-'));
const runFrom = (source, workspace, host, ...extra) => spawnSync(process.execPath,
  [source, '--host', host, '--workspace', workspace, ...extra], { encoding: 'utf8' });
const run = (workspace, host, ...extra) => runFrom(script, workspace, host, ...extra);
try {
  for (const host of ['claude', 'codex']) {
    const workspace = join(temporary, host);
    await mkdir(workspace);
    await writeFile(join(workspace, 'AGENTS.md'), 'existing project rules');
    const changeDirectory = join(workspace, 'pmspec/changes/existing-feature');
    await mkdir(join(changeDirectory, 'prototypes'), { recursive: true });
    const productFiles = new Map([
      [join(changeDirectory, 'proposal.md'), '---\nname: existing-feature\nversion: "1.14.1"\nstatus: 已发布\n---\n\n# 既有需求\n\n需求正文须保留。\n'],
      [join(changeDirectory, 'prototypes/index.html'), '<!doctype html><title>既有原型</title><p>用户内容</p>'],
    ]);
    for (const [path, content] of productFiles) await writeFile(path, content);
    const configDirectory = join(workspace, host === 'claude' ? '.claude' : '.codex');
    await mkdir(configDirectory);
    const configFile = join(configDirectory, host === 'claude' ? 'settings.json' : 'config.toml');
    await writeFile(configFile, 'existing configuration');
    const beforeCheck = await readdir(workspace);
    const checked = run(workspace, host, '--check');
    assert.equal(checked.status, 0, checked.stderr);
    assert.deepEqual(await readdir(workspace), beforeCheck, '预检不能创建目录');
    assert.deepEqual(await readdir(configDirectory), [host === 'claude' ? 'settings.json' : 'config.toml']);
    const installed = run(workspace, host);
    assert.equal(installed.status, 0, installed.stderr);
    const summary = JSON.parse(installed.stdout);
    assert(summary.newFiles > 0);
    const baseline = await readFile(summary.manifest, 'utf8');
    assert.equal(summary.manifest, join(workspace, `pmspec/.pmspec-install-${host}.json`));
    const record = JSON.parse(baseline);
    assert.equal(record.schema, 1);
    assert.equal(record.host, host);
    assert(Object.keys(record.files).length > 0);
    for (const [target, checksum] of Object.entries(record.files)) {
      assert.equal(createHash('sha256').update(await readFile(join(workspace, target))).digest('hex'), checksum);
    }
    assert(!Object.keys(record.files).some(path => path.startsWith('pmspec/changes/')), '仅跟踪套件管理文件');
    const skillRoot = join(workspace, host === 'claude' ? '.claude/skills' : '.agents/skills');
    assert.equal((await readdir(skillRoot)).length, 7);
    for (const skill of ['init', 'explore', 'propose', 'apply-artifacts', 'apply', 'review', 'update']) {
      const entryPath = join(skillRoot, `pmspec-${skill}/SKILL.md`);
      const entry = await readFile(entryPath, 'utf8');
      assert.equal(entry, await readFile(join(root, `skills/pmspec-${skill}/SKILL.md`), 'utf8'));
      assert.equal(await readFile(join(skillRoot, `pmspec-${skill}/agents/openai.yaml`), 'utf8'),
        await readFile(join(root, `skills/pmspec-${skill}/agents/openai.yaml`), 'utf8'));
      for (const [, target] of entry.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
        if (/^(https?:|#)/.test(target)) continue;
        await access(resolve(dirname(entryPath), target.split('#')[0]));
      }
    }
    for (const file of ['references/design-system.md', 'templates/design/DESIGN.md', 'templates/design/foundations.md', 'templates/design/components.md', 'templates/design/patterns.md', 'templates/design/brand.md']) {
      assert.equal(await readFile(join(skillRoot, 'pmspec-init', file), 'utf8'), await readFile(join(root, 'skills/pmspec-init', file), 'utf8'));
    }
    const flowReference = 'pmspec-explore/references/mindline.md';
    assert.equal(await readFile(join(skillRoot, flowReference), 'utf8'), await readFile(join(root, 'skills', flowReference), 'utf8'));
    for (const file of ['references/board.md', 'references/annotations.md', 'assets/example.html']) {
      assert.equal(await readFile(join(skillRoot, 'pmspec-apply-artifacts', file), 'utf8'), await readFile(join(root, 'skills/pmspec-apply-artifacts', file), 'utf8'));
    }
    for (const file of ['default-design.md', 'delivery.md']) {
      assert.equal(await readFile(join(skillRoot, 'pmspec-apply/references', file), 'utf8'), await readFile(join(root, 'skills/pmspec-apply/references', file), 'utf8'));
    }
    assert.deepEqual((await readdir(workspace)).sort(), ['AGENTS.md', 'pmspec', ...(host === 'claude' ? ['.claude'] : ['.agents', '.codex'])].sort(), '安装脚本不生成项目设计基准');
    for (const [path, content] of productFiles) assert.equal(await readFile(path, 'utf8'), content, '安装预检与部署不得修改已有需求、上线状态或原型；不代表技能运行时引用已验证');
    const agentFile = join(workspace, host === 'claude' ? '.claude/agents/prototype-review.md' : '.codex/agents/prototype-review.toml');
    assert.equal(await readFile(agentFile, 'utf8'), await readFile(join(root, 'skills/pmspec-apply/agents', host === 'claude' ? 'prototype-review.md' : 'prototype-review.toml'), 'utf8'));
    const xxieName = host === 'claude' ? 'xxie.md' : 'xxie.toml';
    const xxieFile = join(configDirectory, 'agents', xxieName);
    const xxie = await readFile(xxieFile, 'utf8');
    assert.equal(xxie, await readFile(join(root, 'skills/pmspec-init/agents', xxieName), 'utf8'));
    assert.deepEqual(summary.agents, [agentFile, xxieFile]);
    assert(xxie.includes(`${host === 'claude' ? '.claude' : '.agents'}/skills/pmspec-propose/references/xxie.md`));
    assert(xxie.includes('requirement.md'));
    assert.equal(await readFile(configFile, 'utf8'), 'existing configuration');
    assert.equal(await readFile(join(workspace, 'AGENTS.md'), 'utf8'), 'existing project rules');
    const repeated = run(workspace, host);
    assert.equal(repeated.status, 0, repeated.stderr);
    assert.equal(JSON.parse(repeated.stdout).newFiles, 0, '重复安装应幂等');
    assert.deepEqual(JSON.parse(repeated.stdout).differences, { missing: [], conflicts: [], extra: [] });
    assert.equal(await readFile(summary.manifest, 'utf8'), baseline, '重复初始化保留已有安装记录');
    await writeFile(summary.manifest, JSON.stringify({ ...record, revision: 'invalid' }));
    const invalidManifest = run(workspace, host, '--check');
    assert.equal(invalidManifest.status, 1);
    assert.match(JSON.parse(invalidManifest.stdout).differences.conflicts[0].reason, /安装清单无效/);
    await writeFile(summary.manifest, baseline);
    if (host === 'codex') {
      const entryFile = join(skillRoot, 'pmspec-init/SKILL.md');
      const agentDirectory = dirname(agentFile);
      await chmod(workspace, 0o555);
      try {
        assert.equal(run(workspace, host, '--check').status, 0, '只读工作区可核对已装版本');
        assert.equal(run(workspace, host).status, 0, '已有完整内容无需写权限');
        await rm(entryFile);
        await rm(agentFile);
        await chmod(agentDirectory, 0o555);
        const readOnlyCheck = run(workspace, host, '--check');
        assert.equal(readOnlyCheck.status, 0, readOnlyCheck.stderr);
        assert.equal(JSON.parse(readOnlyCheck.stdout).newFiles, 2, '预检列出缺失，不要求落盘权限');
        // Some environments run as root and can write despite the mode bits.
        if (!(await access(agentDirectory, constants.W_OK).then(() => true, () => false))) {
          assert.notEqual(run(workspace, host).status, 0, 'Agent 目录禁止写入，整批部署应提前停止');
          await assert.rejects(access(entryFile), { code: 'ENOENT' });
        }
        await chmod(agentDirectory, 0o755);
        assert.equal(run(workspace, host).status, 0, '可写目的目录允许补齐，即使工作区根目录只读');
      } finally {
        await chmod(agentDirectory, 0o755);
        await chmod(workspace, 0o755);
      }
    }
    // 已安装 init 也应能使用其相邻技能作为完整来源。
    const installedRun = spawnSync(process.execPath, [join(skillRoot, 'pmspec-init/scripts/install.mjs'), '--host', host, '--workspace', workspace, '--check'], { encoding: 'utf8' });
    assert.equal(installedRun.status, 0, installedRun.stderr);
    const original = await readFile(join(skillRoot, 'pmspec-explore/SKILL.md'));
    await writeFile(agentFile, 'customized reviewer');
    await writeFile(xxieFile, 'customized project lead');
    const conflict = run(workspace, host);
    assert.notEqual(conflict.status, 0, 'Agent 冲突须拒绝');
    assert.equal(await readFile(agentFile, 'utf8'), 'customized reviewer');
    assert.equal(await readFile(xxieFile, 'utf8'), 'customized project lead');
    assert(JSON.parse(conflict.stdout).differences.conflicts.some(({ path }) => path.endsWith(xxieName)));
    assert((await readFile(join(skillRoot, 'pmspec-explore/SKILL.md'))).equals(original));
  }
  for (const host of ['claude', 'codex']) {
    const workspace = join(temporary, host + '-role-aliases');
    const config = host === 'claude' ? '.claude' : '.codex';
    const extension = host === 'claude' ? '.md' : '.toml';
    const agentDir = join(workspace, config, 'agents');
    const aliasPaths = host === 'claude'
      ? ['nested/project-lead.md', 'custom-reviewer.md']
      : ['project-lead.toml', 'custom-reviewer.toml'];
    const definitions = host === 'claude' ? [
      '---\r\n!!str "\\x6eame": # project lead\r\n  \'xxie\'\r\ndescription: Local role\r\ntools: Read\r\n---\r\nLocal role',
      '---\nname: >-\n  prototype-review\ndescription: Local reviewer\ntools: Read\n---\nLocal role',
    ] : [
      'developer_instructions = \'\'\'\na synthetic instruction\nname = "ignored"\n\'\'\'\n"\\u006eame" = \'xxie\' # project lead\n',
      '\'name\' = "prototype-review" # project reviewer\n',
    ];
    for (const [index, alias] of aliasPaths.entries()) {
      const path = join(agentDir, alias);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, definitions[index]);
    }
    const unrelated = host === 'claude'
      ? '---\nname: XXIE\ndescription: Distinct role\n---\n---\nname: xxie\n---\nIllustrative body'
      : 'name = "XXIE"\ndeveloper_instructions = \'\'\'\nname = "xxie"\n\'\'\'\n';
    const unrelatedPath = join(agentDir, 'different-role' + extension);
    await writeFile(unrelatedPath, unrelated);
    const reference = join(workspace, 'notes.md');
    await writeFile(reference, 'a project note');
    const linkPath = join(agentDir, host === 'claude' ? 'reference.txt' : 'reference.md');
    await symlink(reference, linkPath);

    for (const flags of [['--check'], []]) {
      const result = run(workspace, host, ...flags);
      assert.equal(result.status, 1, result.stderr);
      const aliases = JSON.parse(result.stdout).differences.conflicts;
      assert.deepEqual(aliases.map(({ path }) => path).sort(),
        aliasPaths.map(path => config + '/agents/' + path).sort());
      for (const name of ['xxie', 'prototype-review']) {
        await assert.rejects(access(join(agentDir, name + extension)), { code: 'ENOENT' });
      }
      await assert.rejects(access(join(workspace, 'pmspec')), { code: 'ENOENT' });
    }
    for (const [index, alias] of aliasPaths.entries()) {
      const path = join(agentDir, alias);
      assert.equal(await readFile(path, 'utf8'), definitions[index], '已有声明和限制保持原样');
      await rm(path);
    }
    const withoutAliases = run(workspace, host);
    assert.equal(withoutAliases.status, 0, withoutAliases.stderr);
    assert.equal(await readFile(unrelatedPath, 'utf8'), unrelated, '忽略其他角色名和指令正文');
    assert.equal(await readFile(linkPath, 'utf8'), 'a project note', '不拦截无关资料的叶节点链接');
  }
  const partial = join(temporary, 'partial');
  await mkdir(join(partial, '.claude/skills/pmspec-review'), { recursive: true });
  await writeFile(join(partial, '.claude/skills/pmspec-review/SKILL.md'), 'custom skill');
  const partialSkill = '.claude/skills/pmspec-review';
  await writeFile(join(partial, partialSkill, 'agents'), 'file instead of directory');
  await writeFile(join(partial, partialSkill, 'extra-a'), 'keep');
  await writeFile(join(partial, partialSkill, 'extra-b'), 'keep');
  for (const flags of [['--check'], []]) {
    const result = run(partial, 'claude', ...flags);
    assert.equal(result.status, 1);
    const { differences } = JSON.parse(result.stdout);
    assert(differences.missing.includes('.claude/skills/pmspec-init/SKILL.md'), '冲突不能隐藏其他缺失文件');
    assert.deepEqual(differences.conflicts.map(item => item.path).sort(), [partialSkill + '/SKILL.md', partialSkill + '/agents']);
    assert.deepEqual(differences.extra, [partialSkill + '/extra-a', partialSkill + '/extra-b']);
  }
  assert.deepEqual(await readdir(join(partial, '.claude/skills')), ['pmspec-review'], '晚发现冲突也不得先装前序技能');
  const locked = join(temporary, 'locked');
  const lockName = '.pmspec-update-codex.lock';
  await mkdir(join(locked, lockName), { recursive: true });
  assert.equal(run(locked, 'codex', '--check').status, 0, '预检可读取升级中的工作区');
  const lockedInstall = run(locked, 'codex');
  assert.equal(lockedInstall.status, 1, lockedInstall.stderr);
  assert.match(lockedInstall.stderr, /已有升级锁/);
  assert.deepEqual(await readdir(locked), [lockName], '共享锁阻止并行部署');
  const interrupted = join(temporary, 'interrupted');
  const interruptedJournal = 'pmspec/.pmspec-update-codex.journal';
  await mkdir(join(interrupted, interruptedJournal), { recursive: true });
  for (const flags of [['--check'], []]) {
    const result = run(interrupted, 'codex', ...flags);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(JSON.parse(result.stdout).differences.conflicts[0].path, interruptedJournal);
    await assert.rejects(access(join(interrupted, '.agents')), { code: 'ENOENT' });
  }
  const extra = join(temporary, 'extra');
  await mkdir(join(extra, '.agents/skills'), { recursive: true });
  await cp(join(root, 'skills/pmspec-init'), join(extra, '.agents/skills/pmspec-init'), { recursive: true });
  await writeFile(join(extra, '.agents/skills/pmspec-init/local-note.md'), 'keep');
  assert.notEqual(run(extra, 'codex').status, 0, '额外文件须协调');
  assert.equal(await readFile(join(extra, '.agents/skills/pmspec-init/local-note.md'), 'utf8'), 'keep');
  const linked = join(temporary, 'linked');
  await mkdir(linked);
  const outside = join(temporary, 'outside');
  await mkdir(outside);
  await symlink(outside, join(linked, '.claude'));
  const blockedLink = run(linked, 'claude');
  assert.notEqual(blockedLink.status, 0, '拒绝符号链接写入');
  const linkedDiff = JSON.parse(blockedLink.stdout).differences;
  assert.deepEqual(linkedDiff.conflicts.map(item => item.path), ['.claude'], '同一个阻塞父目录只报告一次');
  assert.deepEqual(linkedDiff.missing, ['pmspec/.pmspec-install-claude.json'], '只报告独立安装记录，不通过符号链接检查缺失');
  await assert.rejects(access(join(linked, 'pmspec')), { code: 'ENOENT' });
  assert.deepEqual(await readdir(outside), []);
  const sourceSnapshot = join(temporary, 'source');
  await cp(join(root, 'skills'), join(sourceSnapshot, 'skills'), { recursive: true });
  await rm(join(sourceSnapshot, 'skills/pmspec-apply/agents/prototype-review.toml'));
  const missingTarget = join(temporary, 'missing-source-target');
  await mkdir(missingTarget);
  const missing = spawnSync(process.execPath, [join(sourceSnapshot, 'skills/pmspec-init/scripts/install.mjs'), '--host', 'codex', '--workspace', missingTarget], { encoding: 'utf8' });
  assert.notEqual(missing.status, 0, '来源不完整须在写前拒绝');
  assert.deepEqual(await readdir(missingTarget), []);
  const requiredSupportFiles = [
    'pmspec-init/agents/xxie.md',
    'pmspec-init/agents/xxie.toml',
    'pmspec-init/references/design-system.md',
    ...['DESIGN.md', 'foundations.md', 'components.md', 'patterns.md', 'brand.md'].map((name) => `pmspec-init/templates/design/${name}`),
    'pmspec-apply/references/default-design.md',
    'pmspec-apply-artifacts/assets/example.html',
    'pmspec-apply-artifacts/references/board.md',
    'pmspec-apply-artifacts/agents/openai.yaml',
    'pmspec-explore/references/mindline.md',
    'pmspec-explore/references/readiness.md',
    'pmspec-propose/references/requirement.md',
    'pmspec-propose/references/module-agents.md',
    'pmspec-propose/references/xxie.md',
    'pmspec-propose/references/project-learning.md',
    'pmspec-propose/scripts/prepare-module-agents.mjs',
    'pmspec-apply/references/incremental-review.md',
    'pmspec-apply/references/verification-harness.md',
    ...['browser-checks.js', 'check-review.mjs', 'inspect-html.mjs', 'preview.mjs']
      .map((name) => `pmspec-apply/scripts/${name}`),
    'pmspec-apply/references/delivery.md',
    'pmspec-update/SKILL.md',
    'pmspec-update/scripts/plan.mjs',
    'pmspec-update/scripts/transaction.mjs',
    'pmspec-update/scripts/update.mjs',
  ];
  // 同一完整来源部署两种宿主时，任意必需支持文件缺失都必须写前拒绝。
  await cp(join(root, 'skills'), join(sourceSnapshot, 'skills'), { recursive: true });
  for (const relative of requiredSupportFiles) {
    const source = join(sourceSnapshot, 'skills', relative);
    const original = await readFile(source);
    await rm(source);
    for (const host of ['claude', 'codex']) {
      for (const extra of [[], ['--check']]) {
        const rejected = spawnSync(process.execPath, [join(sourceSnapshot, 'skills/pmspec-init/scripts/install.mjs'), '--host', host, '--workspace', missingTarget, ...extra], { encoding: 'utf8' });
        assert.notEqual(rejected.status, 0, `${host} 缺失必需支持文件应拒绝：${relative}`);
        assert(rejected.stderr.includes(relative), '应定位缺少的资源');
        assert.deepEqual(await readdir(missingTarget), [], '缺来源不产生部分写入');
      }
    }
    await writeFile(source, original);
  }
  const alternateInit = join(sourceSnapshot, 'skills/pmspec-init/scripts/install.mjs');
  for (const host of ['claude', 'codex']) {
    const workspace = join(temporary, host + '-managed-repair');
    await mkdir(workspace);
    const first = run(workspace, host);
    assert.equal(first.status, 0, first.stderr);
    const manifest = JSON.parse(first.stdout).manifest;
    const previousManifest = await readFile(manifest, 'utf8');
    const skill = 'pmspec-explore/SKILL.md';
    const skillDir = host === 'claude' ? '.claude/skills' : '.agents/skills';
    const target = join(workspace, skillDir, skill);
    const alternate = join(sourceSnapshot, 'skills', skill);
    const previous = await readFile(target, 'utf8');
    await rm(target);
    await writeFile(alternate, previous + '\n异版内容\n');
    for (const flags of [['--check'], []]) {
      const rejected = runFrom(alternateInit, workspace, host, ...flags);
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.deepEqual(JSON.parse(rejected.stdout).differences.conflicts.map(({ path }) => path), [skillDir + '/' + skill]);
      await assert.rejects(access(target), { code: 'ENOENT' });
      assert.equal(await readFile(manifest, 'utf8'), previousManifest);
    }
    await writeFile(alternate, previous);
    const repaired = runFrom(alternateInit, workspace, host);
    assert.equal(repaired.status, 0, repaired.stderr);
    assert.equal(await readFile(target, 'utf8'), previous);
    assert.equal(await readFile(manifest, 'utf8'), previousManifest);

    const newFile = 'pmspec-explore/references/new-notes.md';
    const upstream = join(sourceSnapshot, 'skills', newFile);
    await writeFile(upstream, '# 新增资源');
    const rejected = runFrom(alternateInit, workspace, host);
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.deepEqual(JSON.parse(rejected.stdout).differences.conflicts.map(({ path }) => path), [skillDir + '/' + newFile]);
    await assert.rejects(access(join(workspace, skillDir, newFile)), { code: 'ENOENT' });
    assert.equal(await readFile(manifest, 'utf8'), previousManifest);
    await rm(upstream);
  }
  assert.notEqual(run(temporary, 'unknown').status, 0);
  assert.notEqual(run(join(temporary, 'does-not-exist'), 'claude').status, 0);
  console.info('通过：双宿主安装、角色声明冲突、同版本补缺、异版写入拒绝、事务隔离、只读预检及项目保留');
} finally {
  await rm(temporary, { recursive: true });
}
