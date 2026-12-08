import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, writeFile, rm, access } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const root = fileURLToPath(new URL('../', import.meta.url));
async function filesIn(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const groups = await Promise.all(entries.filter((entry) => entry.name !== '.git').map((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  }));
  return groups.flat();
}
let linkCount = 0;
const files = await filesIn(root);
for (const file of files.filter((path) => extname(path) === '.md')) {
  const content = await readFile(file, 'utf8');
  for (const match of content.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)) {
    const target = match[1];
    if (/^(https?:|#)/.test(target)) continue;
    await access(resolve(dirname(file), target.split('#')[0]));
    linkCount += 1;
  }
  assert(!content.includes('/Users/'), `私有机器路径：${file}`);
}
const skillNames = ['pmspec-init', 'pmspec-update', 'pmspec-explore', 'pmspec-propose', 'pmspec-apply-artifacts', 'pmspec-apply', 'pmspec-review'];
for (const skillName of skillNames) {
  const content = await readFile(join(root, 'skills', skillName, 'SKILL.md'), 'utf8');
  assert(content.startsWith(`---\nname: ${skillName}\n`), skillName);
  assert(content.includes('disable-model-invocation: true'), 'Claude Code 不得自动推进阶段');
  const codexPolicy = await readFile(join(root, 'skills', skillName, 'agents/openai.yaml'), 'utf8');
  assert.match(codexPolicy, /^policy:\n  allow_implicit_invocation: false\s*$/, 'Codex 不得自动推进阶段');
  assert(content.includes('$ARGUMENTS') || skillName === 'pmspec-init', '必须声明输入');
}
const applyRoot = join(root, 'skills/pmspec-apply');
// 文本契约回归，不替代真实宿主的生成、浏览器实测或独立审核。
const designContext = await readFile(join(applyRoot, 'references/design-context.md'), 'utf8');
for (const [scenario, required] of [
  ['无 DESIGN 的新项目', ['新项目无依据时可直接使用内置默认主题', '不自动创建 DESIGN']],
  ['已有规范的项目', ['组件与页面骨架的来源、变体和对应原型位置', '无需搬入框架或新增依赖']],
  ['仅批准局部迁移', ['不再因它未全局批准而重复阻塞', '保留无关操作、入口顺序与布局']],
  ['证据与职责', ['被检文件版本标识', '最终生效样式', '真实 APP 或后端未运行，不自动阻塞', '主 Agent 不得换角色自判通过']],
]) {
  for (const text of required) assert(designContext.includes(text), `${scenario}：${text}`);
}
for (const filename of ['SKILL.md', 'references/runtime.md', 'references/prototype.md', 'references/review-checklist.md']) {
  const content = await readFile(join(applyRoot, filename), 'utf8');
  assert(content.includes('design-context.md'), `生成/审核共用设计交接：${filename}`);
}
const reviewer = await readFile(join(applyRoot, 'agents/prototype-review.md'), 'utf8');
const reviewerToml = await readFile(join(applyRoot, 'agents/prototype-review.toml'), 'utf8');
// 当前 TOML 的开发者指令使用单行双引号字符串，与 JSON 转义兼容。
const reviewerInstructions = JSON.parse(reviewerToml.match(/^developer_instructions = (.+)$/m)[1]);
for (const content of [reviewer, reviewerInstructions]) {
  assert(content.includes('references/review-checklist.md'), '两种宿主审核使用同一清单');
}
assert(reviewer.includes('tools: Read, Glob, Grep'), 'Claude 审核仍为只读工具白名单');
assert(reviewerInstructions.includes('不宣称有独立只读沙箱'), 'Codex 不扩大权限承诺');
for (const skillName of ['pmspec-propose', 'pmspec-apply-artifacts', 'pmspec-apply', 'pmspec-review']) {
  const content = await readFile(join(root, 'skills', skillName, 'SKILL.md'), 'utf8');
  assert(content.includes('references/requirement.md'), '各阶段使用同一需求定位、批准和状态规则');
}
const propose = await readFile(join(root, 'skills/pmspec-propose/SKILL.md'), 'utf8');
const proposalTemplate = await readFile(join(root, 'skills/pmspec-propose/templates/proposal.md'), 'utf8');
assert.match(proposalTemplate, /^---\n[\s\S]*?\n---\n\n# [^\n]+\n\n## 30 秒电梯介绍\n[\s\S]*?\n## Why\n/u);
assert(propose.includes('每份提案都要有「30 秒电梯介绍」'), '电梯介绍适用于每份提案');
for (const prefix of ['/', '$']) {
  assert(propose.includes(`${prefix}pmspec-apply-artifacts 需求名`), '批准提案后的默认入口须指向 Artifacts');
}
console.info('通过：设计交接文本契约（默认主题 / 既有规范 / 局部批准）、双宿主审核定义与项目路径');
const script = join(applyRoot, 'scripts/embed-assets.mjs');
for (const filename of ['prototype.js', '../scripts/embed-assets.mjs']) {
  const result = spawnSync(process.execPath, ['--check', join(applyRoot, 'assets', filename)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
}
const artifactsExample = join(root, 'skills/pmspec-apply-artifacts/assets/example.html');
const classicTemplate = join(applyRoot, 'assets/template.html');
// 只检查套件样板的旁注文案。脚本、评审控件、画板说明各有自己的术语。
function checkSampleNotes(copy, path) {
  assert.match(copy, /[\u4e00-\u9fff]/u, `缺少中文旁注：${path}`);
  assert.doesNotMatch(copy, /模拟|重置场景|独立平铺|评审子\s*Tab|前往独立展示/u, `旁注混入画板说明：${path}`);
  assert.doesNotMatch(copy, /\b(?:if|switch)\s*\(|===|!==|\b[a-z]+(?:_[a-z0-9]+)+\b/u, `旁注混入代码：${path}`);
}
for (const path of [join(applyRoot, 'assets/example.html'), classicTemplate, artifactsExample]) {
  const html = await readFile(path, 'utf8');
  assert(!/<(?:script|img|iframe)[^>]+src=["'](?!data:)/i.test(html), '不得有外部资源');
  assert(!/<link[^>]+href=["'](?!data:)/i.test(html), '不得有外部样式/字体');
  assert(!/@import|url\(\s*["']?(?:https?:|file:)/i.test(html), '不得有远端CSS依赖');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, '重复ID');
  for (const match of html.matchAll(/href="#([^"]+)"/g)) assert(ids.includes(match[1]), `无效锚点：${match[1]}`);
  if (path === artifactsExample) {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1, 'Artifacts 样板应包含内嵌脚本');
    const syntax = spawnSync(process.execPath, ['--check'], { input: scripts[0][1], encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
    assert.equal([...html.matchAll(/<[^>]*\brole=["']tooltip["'][^>]*>/g)].length, 1, '样板共用一个旁注框');
    const rules = scripts[0][1].match(/const notes\s*=\s*\{([\s\S]*?)\n\};/);
    assert.ok(rules, '缺少样板的组件旁注');
    const copy = [...rules[1].matchAll(/'([^'\n]*)'|"([^"\n]*)"/g)].map(match => match[1] ?? match[2]).join('\n');
    checkSampleNotes(copy, path);
    const emptyList = rules[1].match(/\bempty:\s*\[([^\]]*)\]/)?.[1] ?? '';
    const failedList = rules[1].match(/\berror:\s*\[([^\]]*)\]/)?.[1] ?? '';
    assert.match(emptyList, /还没有条目/u, '空列表规则须能对应空态');
    assert.match(failedList, /重试/u, '加载失败的规则须覆盖恢复操作');
    continue;
  }
  const panels = [...html.matchAll(/<aside\b[^>]*\bclass=["']prd-panel["'][^>]*>([\s\S]*?)<\/aside>/g)];
  assert.ok(panels.length, `缺少经典功能概览：${path}`);
  const overview = panels.map(match => match[1].replace(/<[^>]*>/g, '')).join('\n');
  checkSampleNotes(overview, path);
  if (path === classicTemplate) {
    const groups = [...html.matchAll(/<section\b[^>]*\bclass="proto-group"[^>]*>[\s\S]*?<\/section>/g)];
    assert(groups.length >= 2, '经典分组模板可对照多个流程组');
    assert.equal(panels.length, groups.length, '每组配对应的共用功能概览');
    for (const [group] of groups) {
      assert.equal([...group.matchAll(/<aside\b[^>]*\bclass="prd-panel"/g)].length, 1, '组内只展示一块功能概览');
      const boards = [...group.matchAll(/<article\b[^>]*\bid="([^"]+)"[^>]*\bdata-board\b/g)];
      assert(boards.length > 1, '样例组展示多个画板');
      for (const [, id] of boards) assert(html.includes(`<a href="#${id}">`), `画板缺少目录入口：${id}`);
    }
    for (const [, source] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
      const syntax = spawnSync(process.execPath, ['--check'], { input: source, encoding: 'utf8' });
      assert.equal(syntax.status, 0, syntax.stderr);
    }
  }
  if (path === join(applyRoot, 'assets/example.html')) {
    assert.match(overview, /项目名称/u, '使用界面中的业务字段名');
    const items = panels.flatMap(match => [...match[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)]);
    const failedSave = items.map(match => match[1].replace(/<[^>]*>/g, '')).find(item => item.includes('保存失败')) ?? '';
    assert.match(failedSave, /保留/u, '保存失败的规则须交代输入是否保留');
    assert.match(failedSave, /重试|重新提交|再次保存/u, '保存失败的规则须交代如何恢复');
  }
  for (const [name, asset, tag] of [['theme', 'theme.css', 'style'], ['shared', 'shared.css', 'style'], ['runtime', 'prototype.js', 'script']]) {
    const content = (await readFile(join(applyRoot, 'assets', asset), 'utf8')).trim();
    assert(html.includes(`<!-- @pmspec:${name}:start -->\n<${tag}>\n${content}\n</${tag}>\n<!-- @pmspec:${name}:end -->`), `内嵌资产未同步：${path}/${name}`);
  }
}
const temporary = await mkdtemp(join(tmpdir(), 'pmspec-test-'));
try {
  const valid = join(temporary, 'valid.html');
  const invalid = join(temporary, 'invalid.html');
  const original = await readFile(join(applyRoot, 'assets/template.html'), 'utf8');
  await writeFile(valid, original);
  await writeFile(invalid, '<html>missing markers</html>');
  const first = spawnSync(process.execPath, [script, valid], { encoding: 'utf8' });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(await readFile(valid, 'utf8'), original, '嵌入幂等');
  const rejected = spawnSync(process.execPath, [script, valid, invalid], { encoding: 'utf8' });
  assert.notEqual(rejected.status, 0, '错误标记须拒绝');
  assert.equal(await readFile(valid, 'utf8'), original, '校验失败不应修改前序文件');
  assert.equal(await readFile(invalid, 'utf8'), '<html>missing markers</html>', '不得改坏错误文件');
  const noInput = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.notEqual(noInput.status, 0, '空参数须拒绝');
} finally {
  await rm(temporary, { recursive: true });
}
const design = spawnSync(process.execPath, [join(root, 'tests/design.mjs')], { encoding: 'utf8' });
assert.equal(design.status, 0, design.stderr);
console.info(design.stdout.trim());
const delivery = spawnSync(process.execPath, [join(root, 'tests/delivery.mjs')], { encoding: 'utf8' });
assert.equal(delivery.status, 0, delivery.stderr);
console.info(delivery.stdout.trim());
const review = spawnSync(process.execPath, [join(root, 'tests/review.mjs')], { encoding: 'utf8' });
assert.equal(review.status, 0, review.stderr);
console.info(review.stdout.trim());
const incremental = spawnSync(process.execPath, [join(root, 'tests/incremental.mjs')], { encoding: 'utf8' });
assert.equal(incremental.status, 0, incremental.stderr);
console.info(incremental.stdout.trim());
const initialization = spawnSync(process.execPath, [join(root, 'tests/init.mjs')], { encoding: 'utf8' });
assert.equal(initialization.status, 0, initialization.stderr);
console.info(initialization.stdout.trim());
const moduleAgents = spawnSync(process.execPath, [join(root, 'tests/module-agents.mjs')], { encoding: 'utf8' });
assert.equal(moduleAgents.status, 0, moduleAgents.stderr);
console.info(moduleAgents.stdout.trim());
const update = spawnSync(process.execPath, [join(root, 'tests/update.mjs')], { encoding: 'utf8' });
assert.equal(update.status, 0, update.stderr);
console.info(update.stdout.trim());
const workflow = spawnSync(process.execPath, [join(root, 'tests/workflow.mjs')], { encoding: 'utf8' });
assert.equal(workflow.status, 0, workflow.stderr);
console.info(workflow.stdout.trim());
const xxieGates = spawnSync(process.execPath, [join(root, 'tests/xxie-gates.mjs')], { encoding: 'utf8' });
assert.equal(xxieGates.status, 0, xxieGates.stderr);
console.info(xxieGates.stdout.trim());
console.info(`通过：${skillNames.length} 个技能、${linkCount} 个内部链接、脚本语法、3 个自包含 HTML、内嵌一致性与幂等/拒绝错误输入`);
