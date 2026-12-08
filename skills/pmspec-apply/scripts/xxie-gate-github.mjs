import { commitPattern, exec } from './xxie-gate-context.mjs';

function githubRepository(repo, policy) {
  if (policy.adapter !== 'github') throw new Error('该项目使用平台无关的合入预检。');
  return repo.id;
}

export function pullRequest(repo, policy, number, target) {
  if (!/^[1-9]\d*$/u.test(number ?? '')) throw new Error('使用明确的 GitHub PR 编号。');
  const repository = githubRepository(repo, policy);
  const result = JSON.parse(exec('gh', ['pr', 'view', number, '--repo', repository, '--json',
    'state,isDraft,baseRefName,baseRefOid,headRefOid'], repo.root));
  if (result.state !== 'OPEN' || result.isDraft || result.baseRefName !== policy.targetBranch ||
      !commitPattern.test(result.headRefOid)) {
    throw new Error('PR 须可审阅并指向可信配置中的目标分支。');
  }
  if (result.baseRefOid !== target) throw new Error('PR 的目标提交与当前远端目标不一致，请重新执行关卡。');
  return result.headRefOid;
}
