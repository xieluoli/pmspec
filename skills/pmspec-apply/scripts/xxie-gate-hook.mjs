import { readFileSync, realpathSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { exec, ghRepository, git, repository } from './xxie-gate-context.mjs';

const productPath = /^pmspec\/changes\/[^/]+\//u;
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
  if (patchPaths.length) {
    const physicalCwd = realpathSync(cwd);
    const root = realpathSync(git(physicalCwd, 'rev-parse', '--show-toplevel').trim());
    const touchesPrototype = patchPaths.some(path => artifactPath.test(relative(root, resolve(physicalCwd, path.trim()))));
    return touchesPrototype ? denied('先用 XXIE 关卡的 write 入口提交已暂存的原型 HTML。') : {};
  }
  try {
    const repo = repository(cwd);
    const name = ghRepository(repo);
    const explicitRepo = command.match(/(?:^|\s)(?:--repo|-R)(?:=|\s+)["']?([\w.-]+\/[\w.-]+)/u)?.[1];
    if (explicitRepo && explicitRepo.toLowerCase() !== name.toLowerCase()) return {};
    const number = command.match(/^\s*gh\s+pr\s+merge\s+([1-9]\d*)(?:\s|$)/u)?.[1];
    const args = ['pr', 'view', ...(number ? [number] : []), '--repo', name, '--json', 'baseRefName,files'];
    const pr = JSON.parse(exec('gh', args, repo.root));
    if (pr.baseRefName === 'main' && pr.files.some(file => productPath.test(file.path))) {
      return denied('当前需求合入 main 前请使用 XXIE 关卡的 merge-pr 入口。');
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
