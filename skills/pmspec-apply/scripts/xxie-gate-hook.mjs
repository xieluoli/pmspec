import { readFileSync, realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { exec, gitWorkspace } from './xxie-gate-context.mjs';
import { managedProject } from './xxie-gate-project.mjs';

const artifactPath = /^pmspec\/changes\/[^/]+\/prototypes\//u;

function denied(reason) {
  return { hookSpecificOutput: {
    hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason,
  } };
}

function inspect(event) {
  if (event.hook_event_name !== 'PreToolUse') return {};
  const tool = event.tool_input ?? {};
  const command = typeof tool.command === 'string' ? tool.command : '';
  const proposal = typeof tool.patch === 'string' ? tool.patch : command;
  const patchPaths = event.tool_name === 'apply_patch' ?
    [...proposal.matchAll(/^\*\*\* (?:Add File|Delete File|Update File|Move to): (.+)$/gmu)].map(match => match[1]) : [];
  const isMerge = ['Bash', 'exec_command', 'shell_command'].includes(event.tool_name) &&
    /^\s*gh\s+pr\s+merge(?:\s|$)/u.test(command);
  if (!patchPaths.length && !isMerge) return {};
  const cwd = typeof tool.workdir === 'string' ? resolve(event.cwd, tool.workdir) : event.cwd;
  const repo = gitWorkspace(cwd);
  if (!repo) return {};
  if (patchPaths.length) {
    const physicalCwd = realpathSync(cwd);
    const touchesPrototype = patchPaths.some(path => artifactPath.test(relative(repo.root, resolve(physicalCwd, path.trim()))));
    if (!touchesPrototype) return {};
    try {
      return managedProject(repo) ? denied('先用 XXIE 关卡的 write 入口提交已暂存的原型 HTML。') : {};
    } catch {
      return denied('检测到受管项目的配置错误，请用可信关卡入口核对。');
    }
  }
  try {
    const project = managedProject(repo);
    if (project?.config.adapter !== 'github') return {};
    const { repository, targetBranch } = project.config;
    const name = repository.slice('github.com/'.length);
    const explicitRepo = command.match(/(?:^|\s)(?:--repo|-R)(?:=|\s+)["']?((?:[\w.-]+(?::\d+)?\/)?[\w.-]+\/[\w.-]+)(?=["'\s]|$)/u)?.[1];
    if (explicitRepo && ![repository, name].some(value => value.toLowerCase() === explicitRepo.toLowerCase())) return {};
    const number = command.match(/^\s*gh\s+pr\s+merge\s+([1-9]\d*)(?:\s|$)/u)?.[1];
    const args = ['pr', 'view', ...(number ? [number] : []), '--repo', repository, '--json', 'baseRefName,files'];
    const pr = JSON.parse(exec('gh', args, repo.root));
    if (pr.baseRefName === targetBranch && pr.files.some(file => artifactPath.test(file.path))) {
      return denied('当前原型先运行 XXIE 的 review-pr，再使用托管端已配置的验证流程合入。');
    }
  } catch {
    return denied('无法核实该合入请求的目标和范围，请使用可核验的关卡入口。');
  }
  return {};
}

try {
  console.log(JSON.stringify(inspect(JSON.parse(readFileSync(0, 'utf8')))));
} catch {
  console.log('{}');
}
