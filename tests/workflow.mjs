import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const skills = new URL('../skills/', import.meta.url);
const read = (relative) => readFile(new URL(relative, skills), 'utf8');
const [claudeRole, codexRole, coordinator, moduleAgents, learning, update] = await Promise.all([
  read('pmspec-init/agents/xxie.md'),
  read('pmspec-init/agents/xxie.toml'),
  read('pmspec-propose/references/xxie.md'),
  read('pmspec-propose/references/module-agents.md'),
  read('pmspec-propose/references/project-learning.md'),
  read('pmspec-update/SKILL.md'),
]);

for (const [host, role] of [['.claude', claudeRole], ['.agents', codexRole]]) {
  assert(role.includes(`\`${host}/skills/pmspec-propose/references/xxie.md\``), `role guidance for ${host}`);
  assert.match(role, /在写入或分派前显式读取用户所选阶段已安装的 `SKILL\.md`/u);
  assert.match(role, /所选技能缺失或不可读时[^。]+暂停受影响的工作/u);
  assert.match(role, /只在已选定 Apply 且当前原型已获准制作或复审时组织实测与独立审核/u);
}

const prefix = new URL('pmspec-propose/references/', skills);
const routes = [...coordinator.matchAll(/\[`(pmspec-[\w-]+\/SKILL\.md)`\]\(([^)]+)\)/g)];
assert.deepEqual(routes.map(([, stage]) => stage), [
  'pmspec-explore/SKILL.md',
  'pmspec-propose/SKILL.md',
  'pmspec-apply-artifacts/SKILL.md',
  'pmspec-apply/SKILL.md',
  'pmspec-review/SKILL.md',
]);
for (const [, stage, link] of routes) {
  const installedPath = new URL(stage, skills);
  assert.equal(new URL(link, prefix).href, installedPath.href, stage);
  assert.match(await read(stage), /^---\nname: pmspec-/u);
}

const requirementPath = new URL('requirement.md', prefix);
const requirement = await readFile(requirementPath, 'utf8');
const firstStep = /^1\. (.+)$/mu;
for (const [stage, heading, section] of [
  ['pmspec-explore/SKILL.md', '定位', /^## 什么时候收敛\n\n(.+)$/mu],
  ['pmspec-propose/SKILL.md', '定位', /^# PMSpec · Propose\n\n(.+)$/mu],
  ['pmspec-apply-artifacts/SKILL.md', '批准', firstStep],
  ['pmspec-apply/SKILL.md', '批准', firstStep],
]) {
  const passage = (await read(stage)).match(section)?.[1];
  assert(passage, `${stage} 的开工段落`);
  const stagePath = new URL(stage, skills);
  const expected = new URL(requirementPath);
  expected.hash = heading;
  const links = [...passage.matchAll(/\]\(([^)]+)\)/gu)];
  assert(links.some(([, link]) => new URL(link, stagePath).href === expected.href), `${stage} 须在开工前引用${heading}约定`);
  assert(requirement.includes(`\n## ${heading}\n`), `共享章节 ${heading}`);
}

assert.match(coordinator, /阶段仍未明确[^。]+等用户选择后再写需求产物或分派/u);
assert.match(coordinator, /按 Propose 使用\[提案模板\]\(\.\.\/templates\/proposal\.md\)[^。]+标题后、Why 前有「30 秒电梯介绍」/u);
assert.match(coordinator, /提案完成后等待用户批准或选择下一阶段/u);
assert.match(moduleAgents, /模块 Agent 接手后读取所给阶段技能[^。]+禁止按模块归属再次分派给自己/u);

assert.match(learning, /角色配置由同一入口加载已确认且仍生效的规则/u);
assert.match(learning, /较新的明确撤销或替换按原话范围停用旧规则，保留原来源及撤销或替换的来源/u);
assert.match(learning, /局部撤销只停用重叠范围。重读更早的会话时沿用同一停用记录/u);
assert.match(learning, /`pmspec-update` 禁止用这些记录改写正式 Proposal、Mindline、HTML 或发布状态/u);
assert.match(learning, /核对当前批准版本[^。]+本次明确授权的产品阶段/u);
assert.match(learning, /「此处显示七天」时，只索引原需求与当时版本/u);
assert.match(update, /单次产品决策只索引原出处和版本，禁止回放为当前正式需求、流程图、原型或状态的修改/u);
assert.match(update, /回退任务只处理套件和结果核验[^\n]+旧版缺少本技能或项目维护资料也到此结束/u);
assert.match(update, /--recover`[^\n]*恢复后结束/u);

console.info('通过：双宿主阶段路由、开工检查、模块调度边界及会话规则的静态契约');
