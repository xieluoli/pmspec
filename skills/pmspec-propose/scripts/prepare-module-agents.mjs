import { link, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { findAgentNameConflicts } from '../../pmspec-init/scripts/inventory.mjs';

const usage = '用法：node prepare-module-agents.mjs --host claude|codex --workspace <项目目录> --module <模块标识> <模块名> [--module ...] [--check]';
const args = process.argv.slice(2);
const options = { modules: new Map() };
for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (argument === '--module') {
    const id = args[++index];
    const label = args[++index]?.trim();
    if (!id || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || !label || label.startsWith('--') || /[\x00-\x1f\x7f]/u.test(label)) {
      throw new Error(`模块标识或名称无效。\n${usage}`);
    }
    if (options.modules.has(id)) throw new Error(`重复模块：${id}`);
    options.modules.set(id, label);
  } else if (argument === '--check' && !options.check) {
    options.check = true;
  } else if (['--host', '--workspace'].includes(argument) && !options[argument.slice(2)]) {
    const value = args[++index];
    if (!value || value.startsWith('--')) throw new Error(`缺少参数值：${argument}`);
    options[argument.slice(2)] = value;
  } else {
    throw new Error(`未知或重复参数：${argument}\n${usage}`);
  }
}
if (!['claude', 'codex'].includes(options.host) || !options.workspace || !options.modules.size) throw new Error(usage);

const workspace = await realpath(options.workspace);
const codex = options.host === 'codex';
const hostDirectory = join(workspace, codex ? '.codex' : '.claude');
const agentDirectory = join(hostDirectory, 'agents');

async function statIfPresent(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function checkDirectory(path, required = false) {
  const stat = await statIfPresent(path);
  if ((stat || required) && !stat?.isDirectory()) throw new Error(`需要普通目录：${path}`);
}

await checkDirectory(workspace, true);
await checkDirectory(hostDirectory);
await checkDirectory(agentDirectory);

function definition(name, id, label) {
  const description = JSON.stringify(`维护「${label}」模块的需求、流程与原型`);
  const instructions = [
    `你负责 PMSpec 的「${label}」模块，标识为 ${id}。`,
    '开始前按项目模块表与项目规则核对业务范围与入口；缺少专用入口时查 pmspec/project.md。读取 xxie、主 Agent 或用户指定的需求、阶段、批准版本及本轮负责文件。撰写需求按 pmspec-propose，制作原型按选定的 pmspec-apply-artifacts 或 pmspec-apply。阶段由用户选择。',
    `只修改本模块分派的独立说明、草稿、原型或模块源码。批准拆分时默认模块原型名为 prototypes/${id}.html，已有正式入口按项目约定。项目中有其他协作者，保留他们的变更。`,
    '总提案、流程图、总索引、共享状态、样式和跨模块规则由主 Agent 统筹。发现共享变更时报告所涉模块、条件和建议验证路径。按本轮范围点验并报告修改路径、浏览器证据和未测项。',
    '主 Agent 收齐结果后交独立审核与用户验收，并按用户授权处理发布状态、历史清理和提交推送。',
  ].join('\n\n') + '\n';
  if (codex) return `name = "${name}"\ndescription = ${description}\ndeveloper_instructions = ${JSON.stringify(instructions)}\n`;
  return `---\nname: ${name}\ndescription: ${description}\n---\n\n${instructions}`;
}

async function inspect({ target, content }) {
  const stat = await statIfPresent(target);
  if (!stat) return 'missing';
  if (!stat.isFile() || await readFile(target, 'utf8') !== content) return 'conflict';
  return 'present';
}

const plannedAgents = [...options.modules].map(([id, label]) => {
  const name = `pmspec-module-${id}`;
  const target = join(agentDirectory, `${name}.${codex ? 'toml' : 'md'}`);
  const file = relative(workspace, target).split(sep).join('/');
  return { name, target, file, content: definition(name, id, label) };
});
const conflicts = await findAgentNameConflicts(workspace, options.host, plannedAgents.map(({ file }) => file));
const conflictsByTarget = new Map(conflicts.map(conflict => [conflict.target, conflict]));
const agents = await Promise.all(plannedAgents.map(async entry => {
  const conflict = conflictsByTarget.get(entry.file);
  if (conflict) return { ...entry, state: 'conflict', conflictsWith: conflict.path };
  return { ...entry, state: await inspect(entry) };
}));

if (agents.some(({ state }) => state === 'conflict')) {
  process.exitCode = 1;
} else if (!options.check && agents.some(({ state }) => state === 'missing')) {
  let staging;
  try {
    for (const path of [hostDirectory, agentDirectory]) {
      await mkdir(path).catch((error) => { if (error.code !== 'EEXIST') throw error; });
      await checkDirectory(path, true);
    }
    staging = await mkdtemp(join(agentDirectory, '.pmspec-module-'));
    for (const entry of agents.filter(({ state }) => state === 'missing')) {
      const source = join(staging, entry.name);
      await writeFile(source, entry.content);
      // Publish a complete file atomically, without replacing a concurrent writer.
      try {
        await link(source, entry.target);
        entry.state = 'created';
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        entry.state = await inspect(entry);
        if (entry.state !== 'present') throw new Error(`并发写入冲突：${relative(workspace, entry.target)}`);
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (staging) await rm(staging, { recursive: true, force: true });
  }
}

console.info(JSON.stringify({
  host: options.host,
  workspace,
  check: Boolean(options.check),
  agents: agents.map(({ name, file, state, conflictsWith }) => ({ name, file, state, conflictsWith })),
}, null, 2));
