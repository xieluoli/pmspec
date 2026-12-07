import { commitPattern, exec } from './xxie-gate-context.mjs';

function githubRepository(repo, policy) {
  if (policy.adapter !== 'github') throw new Error('该项目仅启用平台无关预检，缺少明确的合入适配器。');
  return repo.id.slice('github.com/'.length);
}

export function pullRequest(repo, policy, number) {
  if (!/^[1-9]\d*$/u.test(number ?? '')) throw new Error('使用明确的 GitHub PR 编号。');
  const slug = githubRepository(repo, policy);
  const result = JSON.parse(exec('gh', ['pr', 'view', number, '--repo', slug, '--json',
    'state,isDraft,baseRefName,headRefOid'], repo.root));
  if (result.state !== 'OPEN' || result.isDraft || result.baseRefName !== policy.targetBranch ||
      !commitPattern.test(result.headRefOid)) {
    throw new Error('PR 须可审阅并指向可信配置中的目标分支。');
  }
  return result.headRefOid;
}

export function mergePullRequest(repo, policy, number, review) {
  const slug = githubRepository(repo, policy);
  exec('gh', ['pr', 'merge', number, '--repo', slug, '--merge', '--match-head-commit', review], repo.root);
}
