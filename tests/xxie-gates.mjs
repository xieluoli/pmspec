import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const installer = fileURLToPath(new URL('../skills/pmspec-init/scripts/install.mjs', import.meta.url));
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
const root = mkdtempSync(join(realpathSync(tmpdir()), 'pmspec-xxie-test-'));
const repo = join(root, 'repo');
const skills = join(repo, '.agents/skills');
const cli = join(skills, 'pmspec-apply/scripts/xxie-gate.mjs');
const hook = join(skills, 'pmspec-apply/scripts/xxie-gate-hook.mjs');
const bin = join(root, 'bin');
const audit = join(root, 'review.log');
const mergeAudit = join(root, 'merge.log');
const staged = join(root, 'draft.html');
const artifactsDraft = join(root, 'artifacts-draft.html');
const dryDraft = join(root, 'dry-draft.html');
const state = join(repo, '.git/pmspec-xxie');
const requirement = 'borrow-a-book';
const folder = `pmspec/changes/${requirement}`;
const identity = 'github.com/example/library-prd';
const prototype = `${folder}/prototypes/index.html`;
const write = (path, text) => {
  const full = join(repo, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const git = (...args) => execFileSync(realGit, args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commit = message => {
  git('add', '.');
  git('commit', '-m', message);
  return git('rev-parse', 'HEAD');
};
const calls = () => existsSync(audit) ? readFileSync(audit, 'utf8').trimEnd().split('\n').length : 0;
const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GATE_REVIEW_LOG: audit, GATE_MERGE_LOG: mergeAudit };
const run = (args, moreEnv = {}) => spawnSync(process.execPath, [cli, '--workspace', repo, ...args], {
  cwd: repo, encoding: 'utf8', env: { ...env, ...moreEnv },
});
function allowed(args, moreEnv) {
  const result = run(args, moreEnv);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}
function blocked(args, reason, moreEnv) {
  const result = run(args, moreEnv);
  assert.equal(result.status, 2, result.stderr || result.stdout);
  assert.equal(JSON.parse(result.stderr).result, 'blocked');
  assert.match(result.stderr, reason);
}
const draft = (path = staged) => ['write', requirement, '--input', path, '--output', 'index.html'];
function kickoff(skill = 'pmspec-apply', destination = staged) {
  const instructions = readFileSync(join(skills, skill, 'SKILL.md'), 'utf8');
  const command = instructions.match(/^node (\.agents\/skills\/pmspec-apply\/scripts\/xxie-gate\.mjs) (apply) "<需求名>" --workspace \.$/mu);
  assert.ok(command, `${skill} 必须文档化项目内的开工命令`);
  assert.equal(join(repo, command[1]), cli);
  assert.ok(instructions.indexOf(command[0]) < instructions.indexOf('收到 `eligible` 后'));
  const template = join(skills, skill, skill === 'pmspec-apply' ? 'assets/template.html' : 'assets/example.html');
  const copy = 'require("node:fs").copyFileSync(process.argv[1], process.argv[2], require("node:fs").constants.COPYFILE_EXCL);';
  return [command[2], requirement, '--', process.execPath, '-e', copy, template, destination];
}
const signedAt = (stage, body, key, name = requirement) => {
  const bytes = Buffer.from(JSON.stringify(body));
  writeFileSync(join(state, `${name}.${stage}.approval.json`), bytes);
  writeFileSync(join(state, `${name}.${stage}.approval.sig`), sign(null, bytes, key));
};

try {
  mkdirSync(repo);
  mkdirSync(bin);
  git('init', '-b', 'main');
  git('config', 'user.name', 'XXIE Test');
  git('config', 'user.email', 'xxie@example.invalid');
  git('remote', 'add', 'origin', 'https://github.com/example/library-prd.git');
  write('.codex/config.toml', '[features]\nhooks = false\n');
  write('.codex/hooks.json', '{"hooks":{"SessionStart":[]}}\n');
  const installArgs = [installer, '--host', 'codex', '--workspace', repo];
  const install = (...flags) => JSON.parse(execFileSync(process.execPath, [...installArgs, ...flags], { cwd: repo }));
  assert.ok(install('--check').newFiles > 0);
  assert.ok(!existsSync(cli));
  const initialized = install();
  assert.ok(initialized.newFiles > 0);
  assert.equal(initialized.xxieGateProbe, 'node .agents/skills/pmspec-apply/scripts/xxie-gate.mjs probe --workspace .');
  assert.equal(install().newFiles, 0);
  assert.equal(readFileSync(join(repo, '.codex/config.toml'), 'utf8'), '[features]\nhooks = false\n');
  assert.equal(readFileSync(join(repo, '.codex/hooks.json'), 'utf8'), '{"hooks":{"SessionStart":[]}}\n');
  assert.match(readFileSync(join(repo, '.codex/agents/xxie.toml'), 'utf8'), /^name = "xxie"$/mu);
  for (const name of [requirement, 'return-a-book']) {
    write(`pmspec/changes/${name}/proposal.md`, '# 图书借阅\n已有目录可用于处理书籍。\n');
    write(`pmspec/changes/${name}/mindline.md`, '# 流程\n目录 → 选书 → 确认\n');
  }
  write('src/library.js', 'export const entry = "catalog";\n');
  const target = commit('base');
  mkdirSync(state, { mode: 0o700 });
  const approver = generateKeyPairSync('ed25519');
  const otherSigner = generateKeyPairSync('ed25519');
  writeFileSync(join(state, 'policy.json'), JSON.stringify({
    repository: identity, approverKey: approver.publicKey.export({ type: 'spki', format: 'pem' }), reviewModel: 'fixture-model',
    requirements: { [requirement]: { dependencies: ['src/library.js'] }, 'return-a-book': {} },
  }));

  writeFileSync(join(bin, 'git'), `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args[0] === 'ls-remote' && args.at(-1) === 'refs/heads/main') {
  const result = spawnSync(${JSON.stringify(realGit)}, ['rev-parse', 'refs/heads/main'], { encoding: 'utf8' });
  if (result.status !== 0) process.exit(1);
  process.stdout.write(result.stdout.trim() + '\\trefs/heads/main\\n');
} else {
  process.exit(spawnSync(${JSON.stringify(realGit)}, args, { stdio: 'inherit' }).status ?? 1);
}
`, { mode: 0o755 });
  writeFileSync(join(bin, 'codex'), `#!/usr/bin/env node
const assert = require('node:assert/strict');
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('codex-cli test'); process.exit(0); }
if (args.includes('--help')) {
  console.log('--ignore-user-config --ephemeral --sandbox --output-schema --output-last-message');
  process.exit(0);
}
assert.equal(args[0], 'exec');
assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
if (args.includes('--model')) assert.equal(args[args.indexOf('--model') + 1], 'fixture-model');
assert.ok(args.includes('--ignore-user-config'));
assert.ok(args.some(arg => arg.includes('spawn_agent') && arg.includes('agent_type')));
const role = fs.readFileSync(JSON.parse(args.find(arg => arg.startsWith('agents.xxie.config_file=')).split('=')[1]), 'utf8');
assert.match(role, /^name = "xxie"$/m);
assert.match(role, /XXIE 关卡审核者/);
assert.match(role, /multi_agent = false/);
const challenge = role.match(/本次 challenge 为 ([0-9a-f]{36})/)[1];
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
assert.ok(!JSON.stringify(input).includes(challenge));
assert.ok(!args.some(arg => arg.includes(challenge)));
if (input.probe) assert.match(input.packet.proposal, /虚构图书馆/);
else fs.appendFileSync(process.env.GATE_REVIEW_LOG, JSON.stringify(input.claim) + '\\n');
const decision = process.env.GATE_FIXTURE_DECISION;
if (decision === 'offline') process.exit(9);
if (decision === 'model-unavailable') {
  process.stdout.write(JSON.stringify({ type: 'error', message: JSON.stringify({
    status: 400, error: { code: 'model_not_found', subreason: 'model_not_in_accessible_catalog', message: 'fixture response body omitted' }
  }) }) + '\\n');
  process.exit(1);
}
fs.writeFileSync(args[args.indexOf('--output-last-message') + 1], JSON.stringify({
  challenge: decision === 'bad-challenge' ? 'another-request' : challenge,
  decision: decision === 'block' ? 'block' : 'pass',
  findings: decision === 'block' ? ['审批范围待补齐'] : [],
}));
`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] !== 'pr') process.exit(5);
if (args[1] === 'view') {
  console.log(JSON.stringify({ state: 'OPEN', isDraft: false, baseRefName: 'main',
    headRefOid: process.env.GATE_REVIEW_SHA, files: [{ path: args[2] === '44' ? 'README.md' : ${JSON.stringify(prototype)} }] }));
} else if (args[1] === 'merge') {
  fs.appendFileSync(process.env.GATE_MERGE_LOG, JSON.stringify(args) + '\\n');
} else process.exit(5);
`, { mode: 0o755 });

  assert.equal(allowed(['probe']).liveReview, 'unchecked');
  assert.equal(allowed(['probe', '--live']).liveReview, 'passed');
  blocked(['probe', '--live'], /评审未完成/u, { GATE_FIXTURE_DECISION: 'offline' });
  assert.ok(!readdirSync(state).some(file => file.startsWith('review-')));
  const policyPath = join(state, 'policy.json');
  const enabled = readFileSync(policyPath);
  writeFileSync(policyPath, JSON.stringify({ repository: identity, enabled: false }));
  assert.deepEqual(allowed(['apply', requirement]), { result: 'disabled', actionTaken: false });
  blocked(kickoff(), /已关闭/u);
  blocked(['merge-pr', requirement, '--pr', '41'], /已关闭/u);
  writeFileSync(policyPath, enabled);

  blocked(kickoff(), /approval\.json/u);
  blocked(kickoff('pmspec-apply-artifacts', artifactsDraft), /approval\.json/u);
  blocked(draft(), /approval\.json/u);
  assert.equal(calls(), 0);
  assert.ok(!existsSync(staged) && !existsSync(artifactsDraft));
  assert.ok(!existsSync(join(repo, prototype)));
  const plan = allowed(['plan', 'apply', requirement, '--source', 'fixture:user-apply']);
  signedAt('apply', plan, otherSigner.privateKey);
  blocked(draft(), /签名无效/u);
  signedAt('apply', plan, approver.privateKey);
  blocked(draft(), /缺少当前范围的 XXIE 开工通过记录/u);
  assert.equal(calls(), 0);
  blocked(kickoff(), /评审未完成/u, { GATE_FIXTURE_DECISION: 'offline' });
  blocked(kickoff(), /HTTP 400 model_not_found \/ model_not_in_accessible_catalog/u, { GATE_FIXTURE_DECISION: 'model-unavailable' });
  blocked(kickoff(), /无效或不属于/u, { GATE_FIXTURE_DECISION: 'bad-challenge' });
  blocked(kickoff(), /XXIE 阻断/u, { GATE_FIXTURE_DECISION: 'block' });
  assert.ok(!existsSync(staged) && !existsSync(artifactsDraft));
  assert.ok(!existsSync(join(repo, prototype)));
  const opened = allowed(kickoff());
  assert.equal(opened.result, 'generated');
  assert.equal(opened.reviewStatus, 'reviewed');
  assert.deepEqual(readFileSync(staged), readFileSync(join(skills, 'pmspec-apply/assets/template.html')));
  assert.ok(!existsSync(join(repo, prototype)));
  assert.equal(allowed(draft()).reviewStatus, 'reused');
  const reviewCalls = calls();
  const artOpened = allowed(kickoff('pmspec-apply-artifacts', artifactsDraft));
  assert.equal(artOpened.result, 'generated');
  assert.equal(artOpened.reviewStatus, 'reused');
  assert.equal(allowed(draft(artifactsDraft)).reviewStatus, 'reused');
  assert.deepEqual(readFileSync(join(repo, prototype)), readFileSync(join(skills, 'pmspec-apply-artifacts/assets/example.html')));
  const dryCommand = kickoff('pmspec-apply-artifacts', dryDraft);
  assert.equal(allowed([...dryCommand.slice(0, 2), '--dry-run', ...dryCommand.slice(2)]).actionTaken, false);
  assert.ok(!existsSync(dryDraft));
  writeFileSync(staged, '<html>同范围文案修订</html>');
  assert.equal(allowed(draft()).reviewStatus, 'reused');
  assert.equal(calls(), reviewCalls);
  assert.equal(readFileSync(join(repo, prototype), 'utf8'), '<html>同范围文案修订</html>');
  const receipt = join(state, readdirSync(state).find(file => /^review-.*\.json$/u.test(file)));
  const genuineReceipt = readFileSync(receipt);
  writeFileSync(receipt, JSON.stringify({ body: 'forged', signature: 'a'.repeat(64) }));
  blocked(draft(), /缓存的凭据无效/u);
  writeFileSync(receipt, genuineReceipt);
  signedAt('apply', plan, approver.privateKey, 'return-a-book');
  blocked(['apply', 'return-a-book'], /当前需求/u);
  signedAt('apply', { ...plan, expires: '2020-01-01T00:00:00Z' }, approver.privateKey);
  blocked(draft(), /过期/u);
  signedAt('apply', plan, approver.privateKey);
  write('src/library.js', 'export const entry = "other";\n');
  blocked(draft(), /当前需求、范围/u);
  write('src/library.js', 'export const entry = "catalog";\n');
  blocked([...draft().slice(0, -1), '../proposal.html'], /明确相对路径/u);
  const escaped = join(root, 'external.html');
  writeFileSync(escaped, '<html>outside</html>');
  symlinkSync(escaped, join(repo, folder, 'prototypes/link.html'));
  blocked([...draft().slice(0, -1), 'link.html'], /符号链接/u);
  rmSync(join(repo, folder, 'prototypes/link.html'));

  git('switch', '-c', 'review');
  const review = commit('prototype');
  const mergeArgs = ['merge', requirement, '--review', review];
  const mergePr = ['merge-pr', requirement, '--pr', '41'];
  blocked(mergePr, /approval\.json/u, { GATE_REVIEW_SHA: review });
  assert.ok(!existsSync(mergeAudit));
  for (const kind of ['browser', 'prototype-review']) {
    writeFileSync(join(state, `${requirement}.${kind}.json`), JSON.stringify({
      kind, repository: identity, requirement, review, result: 'pass', source: `fixture:${kind}`,
    }));
  }
  const mergePlan = allowed(['plan', 'merge', requirement, '--review', review, '--target', target, '--source', 'fixture:user-merge']);
  signedAt('merge', mergePlan, approver.privateKey);
  blocked([...mergeArgs, '--dry-run', '--target', target], /需要 XXIE/u);
  assert.equal(allowed(mergeArgs).reviewStatus, 'reviewed');
  assert.equal(allowed([...mergeArgs, '--dry-run', '--target', target]).reviewStatus, 'reused');
  const reportPath = join(state, `${requirement}.browser.json`);
  const report = readFileSync(reportPath);
  writeFileSync(reportPath, Buffer.concat([report, Buffer.from('\n')]));
  blocked(mergeArgs, /证据与人审签名不一致/u);
  writeFileSync(reportPath, report);

  git('switch', 'main');
  write('README.md', '新无关信息\n');
  const newerMain = commit('unrelated main change');
  const afterAdvance = allowed(mergeArgs);
  assert.equal(afterAdvance.reviewStatus, 'reused');
  assert.equal(afterAdvance.target.commit, newerMain);
  assert.equal(allowed(mergePr, { GATE_REVIEW_SHA: review }).result, 'merge-requested');
  const actualMergeCall = JSON.parse(readFileSync(mergeAudit, 'utf8').trim());
  assert.ok(actualMergeCall.includes('--match-head-commit'));
  assert.equal(actualMergeCall.at(-1), review);
  assert.ok(!actualMergeCall.includes('--admin'));
  git('switch', 'review');
  write(prototype, '<html>新评审版本</html>');
  const newReview = commit('new review SHA');
  blocked(['merge', requirement, '--review', newReview], /评审提交/u);
  write('outside.md', '另一项工作\n');
  const unrelatedInReview = commit('review includes unrelated files');
  blocked(['merge', requirement, '--review', unrelatedInReview], /必须属于当前需求/u);
  git('switch', 'main');
  write('src/library.js', 'export const entry = "changed on main";\n');
  commit('related main change');
  blocked(mergeArgs, /main 相关内容不符/u);

  const hookEvent = (name, command) => {
    const result = spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ hook_event_name: 'PreToolUse', cwd: repo, tool_name: name, tool_input: { command } }),
      cwd: repo, env: { ...env, GATE_REVIEW_SHA: review }, encoding: 'utf8',
    });
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout).hookSpecificOutput?.permissionDecision;
  };
  assert.equal(hookEvent('apply_patch', `*** Update File: ${prototype}`), 'deny');
  assert.equal(hookEvent('apply_patch', '*** Update File: README.md'), undefined);
  assert.equal(hookEvent('Bash', 'gh pr merge 41'), 'deny');
  assert.equal(hookEvent('exec_command', 'gh pr merge 41'), 'deny');
  assert.equal(hookEvent('Bash', 'gh pr merge 44'), undefined);
  assert.equal(hookEvent('Bash', 'gh pr merge 41 --repo="example/another-project"'), undefined);
  assert.equal(hookEvent('Bash', 'echo gh pr merge 41'), undefined);
  const invalidHookInput = spawnSync(process.execPath, [hook], { input: 'invalid event', encoding: 'utf8' });
  assert.deepEqual(JSON.parse(invalidHookInput.stdout), {});
  rmSync(join(state, `${requirement}.apply.approval.sig`));
  blocked(draft(), /approval\.sig/u);
  console.info('通过：已安装的经典 Apply 和 Artifacts 开工、受控生成与写入，XXIE 双关卡、签名与证据隔离、同范围复用、提交和目标变更、入口独立阻断');
} finally {
  rmSync(root, { recursive: true, force: true });
}
