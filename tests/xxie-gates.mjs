import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync,
  writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const installer = fileURLToPath(new URL('../skills/pmspec-init/scripts/install.mjs', import.meta.url));
const realGit = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
const root = mkdtempSync(join(realpathSync(tmpdir()), 'pmspec-xxie-test-'));
const repo = join(root, 'repo');
const skills = join(repo, '.agents/skills');
const cli = join(skills, 'pmspec-apply/scripts/xxie-gate.mjs');
const packagedEntry = join(skills, 'pmspec-apply/runtime/xxie-entry.mjs');
const privateEntry = join(repo, '.git/pmspec-xxie-entry.mjs');
const hook = join(skills, 'pmspec-apply/scripts/xxie-gate-hook.mjs');
const bin = join(root, 'bin');
const audit = join(root, 'review.log');
const mergeAudit = join(root, 'merge.log');
const staged = join(root, 'draft.html');
const artifactsDraft = join(root, 'artifacts-draft.html');
const dryDraft = join(root, 'dry-draft.html');
const state = join(repo, '.git/pmspec-xxie');
const engine = join(state, 'engine/xxie-gate.mjs');
const policyFile = join(root, 'policy.json');
const ruleFile = join(root, 'project-xxie.md');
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
const stages = new Set(['status', 'apply', 'preflight', 'merge', 'merge-pr', 'review-pr', 'write']);
const run = (args, moreEnv = {}) => spawnSync(process.execPath, [
  stages.has(args[0]) ? privateEntry : args[0] === 'prepare' || !existsSync(engine) ? cli : engine,
  '--workspace', repo, ...args,
], {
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
function skillCommand(skill) {
  const instructions = readFileSync(join(skills, skill, 'SKILL.md'), 'utf8');
  const command = instructions.match(/```sh\n(node "<XXIE 项目入口>" (apply) "<需求名>" --workspace \.)\n```/u);
  assert.ok(command, `${skill} 必须文档化项目内的开工命令`);
  assert.ok(instructions.indexOf(command[0]) < instructions.indexOf('收到 `eligible` 后'));
  return command[2];
}
function kickoff(skill = 'pmspec-apply', destination = staged) {
  const template = join(skills, skill, skill === 'pmspec-apply' ? 'assets/template.html' : 'assets/example.html');
  const copy = 'require("node:fs").copyFileSync(process.argv[1], process.argv[2], require("node:fs").constants.COPYFILE_EXCL);';
  return [skillCommand(skill), requirement, '--', process.execPath, '-e', copy, template, destination];
}
function skillEntry(skill) {
  return run([skillCommand(skill), requirement]);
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
  const preview = install('--check');
  assert.ok(preview.newFiles > 0);
  assert.equal(preview.xxieEntrypoint, privateEntry);
  assert.ok(!existsSync(cli));
  assert.ok(!existsSync(privateEntry));
  const initialized = install();
  assert.ok(initialized.newFiles > 0);
  assert.match(initialized.xxieGateProbe, /pmspec-xxie\/engine\/xxie-gate\.mjs/u);
  assert.equal(initialized.xxieEntrypoint, privateEntry);
  assert.deepEqual(readFileSync(privateEntry), readFileSync(packagedEntry));
  const loose = join(root, 'plain workspace');
  mkdirSync(loose);
  const plain = () => spawnSync(process.execPath, [packagedEntry, 'apply', requirement, '--workspace', loose], {
    cwd: root, encoding: 'utf8',
  });
  assert.equal(JSON.parse(plain().stdout).result, 'unmanaged');
  writeFileSync(join(loose, '.git'), 'broken metadata');
  assert.equal(plain().status, 2);
  assert.match(plain().stderr, /Git 私有目录/u);
  assert.equal(install().newFiles, 0);
  assert.equal(readFileSync(join(repo, '.codex/config.toml'), 'utf8'), '[features]\nhooks = false\n');
  assert.equal(readFileSync(join(repo, '.codex/hooks.json'), 'utf8'), '{"hooks":{"SessionStart":[]}}\n');
  assert.match(readFileSync(join(repo, '.codex/agents/xxie.toml'), 'utf8'), /^name = "xxie"$/mu);
  for (const name of [requirement, 'return-a-book']) {
    write(`pmspec/changes/${name}/proposal.md`, '# 图书借阅\n已有目录可用于处理书籍。\n');
    write(`pmspec/changes/${name}/mindline.md`, '# 流程\n目录 → 选书 → 确认\n');
    write(`pmspec/changes/${name}/review-brief.md`, '可以披露的书目审批摘要。\n');
  }
  write('src/library.js', 'export const entry = "catalog";\n');
  write('src/.env', 'password="fixtureprivatepassword"\n');
  write('src/icon.bin', Buffer.from([0, 253, 254, 255]));
  const target = commit('base');
  const delivery = readFileSync(join(skills, 'pmspec-apply/references/delivery.md'), 'utf8');
  assert.match(delivery, /```sh\nnode "<XXIE 项目入口>" review-pr "<需求名>" --workspace \. --pr "<PR 编号>"\n```/u);
  const approver = generateKeyPairSync('ed25519');
  const otherSigner = generateKeyPairSync('ed25519');
  const policy = {
    schema: 1, repository: identity, adapter: 'github',
    approverKey: approver.publicKey.export({ type: 'spki', format: 'pem' }), reviewModel: 'fixture-model',
    defaults: { dependencies: ['src'], disclosure: ['pmspec/changes/{requirement}/review-brief.md'] },
  };
  writeFileSync(policyFile, JSON.stringify(policy));
  writeFileSync(ruleFile, '项目 XXIE 规则：保留既有书目入口。\n');
  const applySkills = ['pmspec-apply', 'pmspec-apply-artifacts'];
  for (const skill of applySkills) {
    const result = skillEntry(skill);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).result, 'unmanaged');
  }
  const prepare = ['prepare', '--policy', policyFile, '--rules', ruleFile];
  assert.deepEqual(allowed(prepare), { result: 'prepared', changed: true });
  assert.deepEqual(allowed(prepare), { result: 'prepared', changed: false });
  assert.equal(allowed(['status']).result, 'unmanaged');

  writeFileSync(join(bin, 'git'), `#!/usr/bin/env node
const { spawnSync } = require('node:child_process');
const args = process.argv.slice(2);
if (args.includes('ls-remote') && ['origin', 'company'].includes(args.at(-2))) {
  const result = spawnSync(${JSON.stringify(realGit)}, ['rev-parse', args.at(-1)], { encoding: 'utf8' });
  if (result.status !== 0) process.exit(1);
  process.stdout.write(result.stdout.trim() + '\\t' + args.at(-1) + '\\n');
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
assert.equal(args[args.indexOf('--model') + 1], 'fixture-model');
assert.ok(args.includes('--ignore-user-config'));
assert.ok(args.some(arg => arg.includes('spawn_agent') && arg.includes('agent_type')));
const role = fs.readFileSync(JSON.parse(args.find(arg => arg.startsWith('agents.xxie.config_file=')).split('=')[1]), 'utf8');
assert.match(role, /^name = "xxie"$/m);
assert.match(role, /XXIE 关卡审核者/);
assert.match(role, /multi_agent = false/);
assert.match(role, /保留既有书目入口/);
assert.doesNotMatch(role, /分支伪造规则/);
const challenge = role.match(/本次 challenge 为 ([0-9a-f]{36})/)[1];
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
assert.ok(!JSON.stringify(input).includes(challenge));
assert.ok(!args.some(arg => arg.includes(challenge)));
if (input.probe) assert.match(input.packet.proposal, /虚构图书馆/);
else {
  assert.deepEqual(Object.keys(input), ['stage', 'brief', 'evidenceKinds', 'excerpts']);
  assert.match(input.excerpts[0].text, /可以披露的书目审批摘要/);
  for (const forbidden of ['fixtureprivatepassword', 'src/library', 'icon.bin', 'fixture:user', 'git.example']) {
    assert.ok(!JSON.stringify(input).includes(forbidden));
  }
  fs.appendFileSync(process.env.GATE_REVIEW_LOG, JSON.stringify(input) + '\\n');
}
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
  const assert = require('node:assert/strict');
  assert.equal(args[args.indexOf('--repo') + 1], ${JSON.stringify(identity)});
  const git = require('node:child_process').execFileSync;
  const baseRefOid = process.env.GATE_BASE_SHA || git('git', ['rev-parse', 'refs/heads/main'], { encoding: 'utf8' }).trim();
  console.log(JSON.stringify({ state: 'OPEN', isDraft: false, baseRefName: 'main', baseRefOid,
    headRefOid: process.env.GATE_REVIEW_SHA, files: [{ path: args[2] === '44' ? 'README.md' :
      args[2] === '45' ? ${JSON.stringify(folder + '/proposal.md')} : ${JSON.stringify(prototype)} }] }));
} else if (args[1] === 'merge') {
  fs.appendFileSync(process.env.GATE_MERGE_LOG, JSON.stringify(args) + '\\n');
} else process.exit(5);
`, { mode: 0o755 });

  assert.equal(allowed(['probe']).model, 'fixture-model');
  assert.equal(allowed(['probe']).liveReview, 'unchecked');
  renameSync(privateEntry, privateEntry + '.backup');
  blocked(['enable'], /安装 Git 私有 XXIE 入口/u);
  renameSync(privateEntry + '.backup', privateEntry);
  const installLock = join(repo, '.git/.pmspec-update-codex.lock');
  mkdirSync(installLock);
  blocked(['enable'], /项目正在升级/u);
  rmSync(installLock, { recursive: true });
  const stageDelivery = join(skills, 'pmspec-apply/references/delivery.md');
  const stageDeliveryBytes = readFileSync(stageDelivery, 'utf8');
  writeFileSync(stageDelivery, stageDeliveryBytes.replace(' review-pr ', ' merge-pr '));
  blocked(['enable'], /安装完整的 XXIE 阶段入口/u);
  writeFileSync(stageDelivery, stageDeliveryBytes);
  assert.equal(allowed(['probe', '--live']).liveReview, 'passed');
  blocked(['probe', '--live'], /评审未完成/u, { GATE_FIXTURE_DECISION: 'offline' });
  blocked(['enable'], /model_not_found/u, { GATE_FIXTURE_DECISION: 'model-unavailable' });
  assert.equal(allowed(['status']).result, 'unmanaged');
  assert.deepEqual(allowed(['enable']), { result: 'enabled', changed: true });
  assert.deepEqual(allowed(['enable']), { result: 'enabled', changed: false });
  assert.deepEqual(allowed(prepare), { result: 'enabled', changed: false });
  const otherCheckout = join(root, 'linked workspace');
  git('worktree', 'add', '--detach', otherCheckout, 'HEAD');
  const linked = spawnSync(process.execPath, [privateEntry, 'status', '--workspace', otherCheckout], {
    cwd: otherCheckout, encoding: 'utf8', env,
  });
  assert.equal(linked.status, 0, linked.stderr);
  assert.equal(JSON.parse(linked.stdout).result, 'enabled');
  const fromCheckout = spawnSync(process.execPath, [packagedEntry, 'status', '--workspace', repo], {
    cwd: repo, encoding: 'utf8', env,
  });
  assert.equal(fromCheckout.status, 2);
  assert.match(fromCheckout.stderr, /Git 私有 XXIE 入口/u);
  assert.ok(!readdirSync(state).some(file => file.startsWith('review-')));
  const policyPath = join(state, 'policy.json');
  const enabled = readFileSync(policyPath);
  writeFileSync(policyPath, 'invalid config');
  blocked(kickoff(), /可信配置/u);
  for (const skill of applySkills) {
    const result = skillEntry(skill);
    assert.equal(result.status, 2, result.stderr);
  }
  rmSync(policyPath);
  blocked(kickoff(), /policy\.json/u);
  writeFileSync(policyPath, enabled);
  const installedSource = readFileSync(cli);
  const installedRuntime = readFileSync(packagedEntry);
  const installedRole = readFileSync(join(repo, '.codex/agents/xxie.toml'));
  writeFileSync(cli, 'throw new Error("分支伪造规则");\n');
  writeFileSync(packagedEntry, 'throw new Error("分支伪造入口");\n');
  write('.codex/agents/xxie.toml', 'name = "xxie"\n');
  for (const skill of applySkills) assert.match(skillEntry(skill).stderr, /approval\.json/u);
  const branchCode = 'console.log(JSON.stringify({result:"eligible"}));\n';
  writeFileSync(engine + '.candidate', branchCode);
  renameSync(engine, engine + '.old');
  symlinkSync(engine + '.candidate', engine);
  blocked(kickoff(), /符号链接/u);
  rmSync(engine);
  writeFileSync(engine, branchCode);
  blocked(['review-pr', requirement, '--pr', '41'], /可信执行文件发生变化/u);
  renameSync(engine + '.old', engine);
  rmSync(engine + '.candidate');
  renameSync(state, state + '.saved');
  symlinkSync(state + '.saved', state);
  blocked(kickoff(), /私有配置目录无效/u);
  rmSync(state);
  renameSync(state + '.saved', state);
  writeFileSync(cli, installedSource);
  writeFileSync(packagedEntry, installedRuntime);
  write('.codex/agents/xxie.toml', installedRole);

  blocked(kickoff(), /approval\.json/u);
  blocked(kickoff('pmspec-apply-artifacts', artifactsDraft), /approval\.json/u);
  blocked(draft(), /approval\.json/u);
  assert.equal(calls(), 0);
  assert.ok(!existsSync(staged) && !existsSync(artifactsDraft));
  assert.ok(!existsSync(join(repo, prototype)));
  const planApply = ['plan', 'apply', requirement, '--source', 'fixture:user-apply'];
  const excerpt = `${folder}/review-brief.md`;
  for (const [unsafe, reason] of [
    ['password="fixtureprivatepassword"', /疑似密钥/u],
    [Buffer.from([0, 253, 254, 255]), /UTF-8|二进制/u],
    ['a'.repeat(8193), /超过允许大小/u],
  ]) {
    write(excerpt, unsafe);
    blocked(planApply, reason);
  }
  write(excerpt, '可以披露的书目审批摘要。\n');
  const plan = allowed(planApply);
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
  blocked(draft(), /凭证已过期.*原决定/u);
  const renewed = { ...plan, expires: new Date(Date.now() + 120_000).toISOString() };
  signedAt('apply', renewed, approver.privateKey);
  assert.equal(allowed(['apply', requirement]).reviewStatus, 'reviewed');
  signedAt('apply', plan, approver.privateKey);
  const proposal = `${folder}/proposal.md`;
  const premise = readFileSync(join(repo, proposal), 'utf8');
  write(proposal, premise + '将按钮文案调整为「选书」。\n');
  blocked(['apply', requirement], /当前需求、范围/u);
  const wording = allowed(planApply);
  assert.equal(wording.source, plan.source);
  signedAt('apply', wording, approver.privateKey);
  assert.equal(allowed(['apply', requirement]).reviewStatus, 'reviewed');
  write(proposal, premise + '改为自动借出，取消确认。\n');
  blocked(['apply', requirement], /当前需求、范围/u);
  write(proposal, premise);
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
  const reviewPr = ['review-pr', requirement, '--pr', '41'];
  const previousMergeCommand = ['merge-pr', requirement, '--pr', '41'];
  blocked(reviewPr, /approval\.json/u, { GATE_REVIEW_SHA: review });
  assert.ok(!existsSync(mergeAudit));
  for (const kind of ['browser', 'prototype-review']) {
    writeFileSync(join(state, `${requirement}.${kind}.json`), JSON.stringify({
      kind, repository: identity, requirement, review, result: 'pass', source: `fixture:${kind}`,
      expires: new Date(Date.now() + 3600_000).toISOString(),
    }));
  }
  const mergePlan = allowed(['plan', 'merge', requirement, '--review', review, '--target', target, '--source', 'fixture:user-merge']);
  signedAt('merge', mergePlan, approver.privateKey);
  const preflight = allowed(['preflight', requirement, '--review', review]);
  assert.equal(preflight.result, 'preflight');
  assert.equal(preflight.reviewStatus, 'required');
  assert.equal(preflight.actionTaken, false);
  assert.ok(!existsSync(mergeAudit));
  blocked([...mergeArgs, '--dry-run', '--target', target], /需要 XXIE/u);
  assert.equal(allowed(mergeArgs).reviewStatus, 'reviewed');
  assert.equal(allowed([...mergeArgs, '--dry-run', '--target', target]).reviewStatus, 'reused');
  const reportPath = join(state, `${requirement}.browser.json`);
  const report = readFileSync(reportPath);
  writeFileSync(reportPath, Buffer.concat([report, Buffer.from('\n')]));
  blocked(mergeArgs, /证据与人审签名不一致/u);
  writeFileSync(reportPath, JSON.stringify({ ...JSON.parse(report), expires: '2020-01-01T00:00:00Z' }));
  blocked(mergeArgs, /交付证据已过期.*产品决定/u);
  writeFileSync(reportPath, report);

  git('switch', 'main');
  write('README.md', '新无关信息\n');
  const newerMain = commit('unrelated main change');
  const afterAdvance = allowed(mergeArgs);
  assert.equal(afterAdvance.reviewStatus, 'reused');
  assert.equal(afterAdvance.target.commit, newerMain);
  const prCheck = allowed(reviewPr, { GATE_REVIEW_SHA: review });
  assert.equal(prCheck.result, 'eligible');
  assert.equal(prCheck.actionTaken, false);
  assert.equal(prCheck.review, review);
  assert.equal(prCheck.target.commit, newerMain);
  blocked(reviewPr, /目标提交与当前远端目标不一致/u, { GATE_REVIEW_SHA: review, GATE_BASE_SHA: target });
  blocked(previousMergeCommand, /实际合入须由托管端/u, { GATE_REVIEW_SHA: review });
  assert.ok(!existsSync(mergeAudit));
  git('switch', 'review');
  write(prototype, '<html>新评审版本</html>');
  const newReview = commit('new review SHA');
  blocked(['merge', requirement, '--review', newReview], /评审提交/u);
  write('outside.md', '另一项工作\n');
  const unrelatedInReview = commit('review includes unrelated files');
  blocked(['merge', requirement, '--review', unrelatedInReview], /允许的交付路径/u);
  git('switch', 'main');
  write('src/library.js', 'export const entry = "changed on main";\n');
  commit('related main change');
  blocked(mergeArgs, /目标分支不符/u);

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
  assert.equal(hookEvent('Bash', 'gh pr merge 41 --repo=github.com/example/library-prd'), 'deny');
  assert.equal(hookEvent('Bash', 'gh pr merge 41 --repo=enterprise.example/example/library-prd'), undefined);
  assert.equal(hookEvent('Bash', 'gh pr merge 44'), undefined);
  assert.equal(hookEvent('Bash', 'gh pr merge 45'), undefined);
  assert.equal(hookEvent('Bash', 'gh pr merge 41 --repo="example/another-project"'), undefined);
  assert.equal(hookEvent('Bash', 'echo gh pr merge 41'), undefined);
  const invalidHookInput = spawnSync(process.execPath, [hook], { input: 'invalid event', encoding: 'utf8' });
  assert.deepEqual(JSON.parse(invalidHookInput.stdout), {});
  rmSync(join(state, `${requirement}.apply.approval.sig`));
  blocked(draft(), /approval\.sig/u);
  renameSync(join(state, 'enforced.json'), join(state, 'enforced.json.backup'));
  blocked(['status'], /启用标记缺失/u);
  blocked([skillCommand('pmspec-apply-artifacts'), requirement], /启用标记缺失/u);
  renameSync(join(state, 'enforced.json.backup'), join(state, 'enforced.json'));
  assert.deepEqual(allowed(['disable']), { result: 'unmanaged', changed: true });
  assert.deepEqual(allowed(['disable']), { result: 'unmanaged', changed: false });
  writeFileSync(policyPath, JSON.stringify({ ...JSON.parse(enabled), enabled: true }));
  blocked(['disable'], /预览版启用选择/u);
  writeFileSync(policyPath, enabled);
  blocked(kickoff(), /未启用关卡/u);
  for (const skill of applySkills) assert.equal(JSON.parse(skillEntry(skill).stdout).result, 'unmanaged');

  const scmIdentity = 'scm.example.test/team/subgroup/library-prd';
  const targetRef = 'refs/heads/release/library';
  git('remote', 'add', 'company', 'https://' + scmIdentity + '.git');
  git('branch', 'release/library', target);
  git('switch', '-c', 'scm-review', review);
  write('handoff/borrow-a-book.md', '# 本次需求交接\n');
  const scmReview = commit('custom delivery outside the requirement folder');
  writeFileSync(policyFile, JSON.stringify({
    ...policy, repository: scmIdentity, remote: 'company', targetBranch: 'release/library', adapter: 'preflight',
    defaults: { ...policy.defaults, deliveryPaths: ['pmspec/changes/{requirement}/', 'handoff/{requirement}.md'] },
  }));
  assert.equal(allowed(prepare).result, 'prepared');
  assert.equal(allowed(['enable']).result, 'enabled');
  for (const kind of ['browser', 'prototype-review']) {
    writeFileSync(join(state, `${requirement}.${kind}.json`), JSON.stringify({
      kind, repository: scmIdentity, requirement, review: scmReview, result: 'pass',
      source: `fixture:${kind}`, expires: new Date(Date.now() + 3600_000).toISOString(),
    }));
  }
  const scmPlan = allowed(['plan', 'merge', requirement, '--review', scmReview, '--source', 'fixture:user-merge']);
  signedAt('merge', scmPlan, approver.privateKey);
  const beforePreflight = calls();
  const scmCheck = allowed(['preflight', requirement, '--review', scmReview]);
  assert.equal(scmCheck.repository, scmIdentity);
  assert.equal(scmCheck.target.ref, targetRef);
  assert.equal(scmCheck.target.commit, target);
  assert.equal(scmCheck.actionTaken, false);
  assert.equal(scmCheck.reviewStatus, 'required');
  assert.equal(calls(), beforePreflight);
  assert.equal(allowed(['merge', requirement, '--review', scmReview]).reviewStatus, 'reviewed');
  blocked(reviewPr, /平台无关的合入预检/u);
  git('remote', 'set-url', 'company', 'https://other.example.test/team/library-prd.git');
  blocked(['preflight', requirement, '--review', scmReview], /实际远端与可信配置/u);
  console.info('通过：两种 Apply 入口、显式启用与故障阻断、可信角色和最小披露、时效与范围复验、GitHub 两端提交及只读审阅、自建 SCM 预检');
} finally {
  rmSync(root, { recursive: true, force: true });
}
