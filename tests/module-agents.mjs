import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(await realpath(tmpdir()), 'pmspec-module-agents-'));
const run = (path, args) => spawnSync(process.execPath, [path, ...args], { encoding: 'utf8' });
const runAsync = promisify(execFile);
const modules = ['--module', 'reserve-seat', '预约座位', '--module', 'check-in', '到场签到'];
const installer = join(root, 'skills/pmspec-init/scripts/install.mjs');
const source = join(root, 'skills/pmspec-propose/scripts/prepare-module-agents.mjs');

try {
  for (const host of ['codex', 'claude']) {
    const workspace = join(temporary, host);
    const args = ['--host', host, '--workspace', workspace];
    const codex = host === 'codex';
    const config = codex ? '.codex' : '.claude';
    const extension = codex ? 'toml' : 'md';
    const agentDirectory = join(workspace, config, 'agents');
    const change = join(workspace, 'pmspec/changes/seat-demo');
    await mkdir(join(change, 'prototypes'), { recursive: true });
    const proposal = join(change, 'proposal.md');
    const prototype = join(change, 'prototypes/index.html');
    await writeFile(proposal, '# 已有提案');
    await writeFile(prototype, '<!doctype html><title>已有原型</title>');
    const installed = run(installer, args);
    assert.equal(installed.status, 0, installed.stderr);
    const script = join(workspace, codex ? '.agents/skills' : '.claude/skills', 'pmspec-propose/scripts/prepare-module-agents.mjs');
    const previous = await readdir(agentDirectory);
    assert.deepEqual(previous, [`prototype-review.${extension}`, `xxie.${extension}`]);
    const reviewed = await runAsync(process.execPath, [script, ...args, ...modules, '--check'], { encoding: 'utf8' });
    assert.deepEqual(JSON.parse(reviewed.stdout).agents.map(({ state }) => state), ['missing', 'missing']);
    assert.deepEqual(await readdir(agentDirectory), previous, '模块预检不写入配置');

    const repeated = [script, ...args, ...modules];
    const results = await Promise.all([
      runAsync(process.execPath, repeated, { encoding: 'utf8' }),
      runAsync(process.execPath, repeated, { encoding: 'utf8' }),
    ]);
    const states = results.flatMap(({ stdout }) => JSON.parse(stdout).agents.map(({ state }) => state)).sort();
    assert.deepEqual(states, ['created', 'created', 'present', 'present'], '并发准备只发布两份完整定义');
    const expected = ['reserve-seat', 'check-in'].map((id) => `pmspec-module-${id}.${extension}`);
    assert.deepEqual((await readdir(agentDirectory)).sort(), [...expected, ...previous].sort());
    for (const id of ['reserve-seat', 'check-in']) {
      const name = `pmspec-module-${id}`;
      const file = await readFile(join(agentDirectory, `${name}.${extension}`), 'utf8');
      if (codex) {
        const [, nativeName] = file.match(/^name = (".+")$/m);
        const [, encoded] = file.match(/^developer_instructions = (".+")$/m);
        assert.equal(JSON.parse(nativeName), name);
        assert(JSON.parse(encoded).includes(`prototypes/${id}.html`));
      } else {
        assert(file.startsWith(`---\nname: ${name}\ndescription: "`));
        assert(file.includes(`prototypes/${id}.html`));
      }
    }
    const installedAgain = run(installer, args);
    assert.equal(installedAgain.status, 0, installedAgain.stderr);
    assert.equal(JSON.parse(installedAgain.stdout).newFiles, 0, '项目模块角色与通用安装可以共存');

    const customized = join(agentDirectory, expected[1]);
    await writeFile(customized, '项目自定义角色');
    const conflict = run(script, [...args, '--module', 'seat-settings', '座位设置', ...modules]);
    assert.equal(conflict.status, 1, conflict.stderr);
    assert.deepEqual(JSON.parse(conflict.stdout).agents.map(({ state }) => state), ['missing', 'present', 'conflict']);
    await assert.rejects(access(join(agentDirectory, `pmspec-module-seat-settings.${extension}`)), { code: 'ENOENT' });
    assert.equal(await readFile(customized, 'utf8'), '项目自定义角色');
    assert.equal(await readFile(proposal, 'utf8'), '# 已有提案');
    assert.equal(await readFile(prototype, 'utf8'), '<!doctype html><title>已有原型</title>');

    const alias = join(agentDirectory, `workspace-owner.${extension}`);
    const aliasedName = 'pmspec-module-seat-history';
    const aliasDefinition = codex
      ? `name = '${aliasedName}'\ndescription = '工作区角色'\n`
      : `---\nname: '${aliasedName}'\ndescription: 工作区角色\ntools: Read\n---\n`;
    await writeFile(alias, aliasDefinition);
    const aliased = run(script, [...args, '--module', 'seat-history', '预约历史']);
    assert.equal(aliased.status, 1, '模块生成不得覆盖文件名不同的同名工作区角色');
    const [aliasConflict] = JSON.parse(aliased.stdout).agents;
    assert.equal(aliasConflict.state, 'conflict');
    assert.equal(aliasConflict.conflictsWith, `${config}/agents/workspace-owner.${extension}`);
    assert.equal(await readFile(alias, 'utf8'), aliasDefinition);
    await assert.rejects(access(join(agentDirectory, `${aliasedName}.${extension}`)), { code: 'ENOENT' });
  }

  const linked = join(temporary, 'linked');
  const destination = join(temporary, 'outside');
  await mkdir(join(linked, '.codex'), { recursive: true });
  await mkdir(destination);
  const args = ['--host', 'codex', '--workspace', linked];
  for (const invalid of [['--module', '../escape', '无效'], [...modules, ...modules]]) {
    assert.notEqual(run(source, [...args, ...invalid]).status, 0);
  }
  assert.deepEqual(await readdir(join(linked, '.codex')), []);
  await symlink(destination, join(linked, '.codex/agents'));
  assert.notEqual(run(source, [...args, ...modules]).status, 0);
  assert.deepEqual(await readdir(destination), [], '禁止经 Agent 目录链接写到项目外');

  console.info('通过：双宿主模块 Agent 预检、并发补齐、同名保护、项目隔离及与初始化共存');
} finally {
  await rm(temporary, { recursive: true, force: true });
}
