import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { applyContext, digest, exec, fetchObjects, ghRepository, jsonDigest, liveMain, mergeContext,
  projectPolicy, pullRequest, regularBytes, repository, safePath } from './xxie-gate-context.mjs';
import { authorize, statement } from './xxie-gate-evidence.mjs';
import { probeReviewer, reviewInstructions, runReview } from './xxie-gate-reviewer.mjs';

const usage = '用法：node xxie-gate.mjs probe [--live] 或 [plan <apply|merge>|apply|write|merge|merge-pr] <需求名> --workspace <工作区>（apply 可追加 -- <暂存稿生成命令>）';
const summary = value => console.log(JSON.stringify(value, null, 2));
let subject;

function outputState(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return null;
  return { hash: digest(regularBytes(path)), mode: info.mode & 0o777 };
}

function prototypeOutput(repo, policy, path) {
  if (typeof path !== 'string' || !path.endsWith('.html')) {
    throw new Error('使用 prototypes/ 下的相对 HTML 路径。');
  }
  return safePath(repo.root, `${policy.directory}/prototypes/${path}`);
}

function writePrototype(repo, policy, options, bytes, before) {
  const path = prototypeOutput(repo, policy, options.output);
  if (jsonDigest(outputState(path)) !== jsonDigest(before)) throw new Error('原型在关卡执行期间发生变化。');
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.pmspec-${randomBytes(8).toString('hex')}.tmp`);
  try {
    writeFileSync(temporary, bytes, { flag: 'wx', mode: before?.mode ?? 0o644 });
    if (prototypeOutput(repo, policy, options.output) !== path ||
        jsonDigest(outputState(path)) !== jsonDigest(before)) throw new Error('原型在关卡执行期间发生变化。');
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
  return path;
}

function main() {
  const argv = process.argv.slice(2);
  const separator = argv.indexOf('--');
  const generator = separator < 0 ? null : argv.slice(separator + 1);
  const parsed = parseArgs({
    args: separator < 0 ? argv : argv.slice(0, separator),
    allowPositionals: true,
    options: {
      workspace: { type: 'string' }, source: { type: 'string' }, expires: { type: 'string' },
      review: { type: 'string' }, target: { type: 'string' }, pr: { type: 'string' },
      input: { type: 'string' }, output: { type: 'string' }, 'dry-run': { type: 'boolean' },
      live: { type: 'boolean' }, model: { type: 'string' },
    },
  });
  const { values: options, positionals: args } = parsed;
  const [command] = args;
  if (command === 'probe') {
    if (args.length !== 1 || generator ||
        Object.keys(options).some(key => !['workspace', 'live', 'model'].includes(key)) ||
        (options.model && (!options.live || !/^[\w.-]+$/u.test(options.model)))) throw new Error(usage);
    const capability = probeReviewer(realpathSync(options.workspace ?? process.cwd()));
    if (options.live) {
      runReview({
        probe: true, packet: {
          proposal: '虚构图书馆：读者从目录选择可借的书，确认后显示一次成功反馈。',
          flow: '目录 → 可借书 → 确认 → 返回目录。借阅失败时保留选择，可重试。',
          acceptance: '使用纯合成数据验证命名派发。请返回 pass 与空 findings。',
        },
      }, reviewInstructions(), options.model);
      capability.liveReview = 'passed';
    }
    summary({ result: 'capabilities', ...capability });
    return;
  }
  const planning = command === 'plan';
  const [stage, name] = planning ? args.slice(1) : [
    ['apply', 'write'].includes(command) ? 'apply' : 'merge', args[1],
  ];
  if (!['plan', 'apply', 'write', 'merge', 'merge-pr'].includes(command) ||
      !['apply', 'merge'].includes(stage) || !name || args.length !== (planning ? 3 : 2) ||
      options.live || options.model) throw new Error(usage);
  if (generator && (command !== 'apply' || !generator.length)) {
    throw new Error('只有 apply 可在 -- 后指定暂存稿生成命令。');
  }
  const dryRun = Boolean(options['dry-run']);
  if (options.target && (!planning && !dryRun || stage !== 'merge') ||
      options.pr && command !== 'merge-pr' || options.review && (stage !== 'merge' || command === 'merge-pr')) {
    throw new Error('只有合入声明或 dry-run 可指定历史目标提交；真实合入直接读取远端 main 和 PR head。');
  }
  const repo = repository(options.workspace ?? process.cwd());
  const policy = projectPolicy(repo, name, { optional: dryRun && !planning });
  if (policy.disabled) {
    if (planning || generator || ['write', 'merge-pr'].includes(command)) {
      throw new Error('本机项目已关闭 XXIE 关卡，此入口未执行操作。');
    }
    summary({ result: 'disabled', actionTaken: false });
    return;
  }
  const contextFor = () => {
    if (stage === 'apply') return applyContext(repo, policy);
    const review = command === 'merge-pr' ? pullRequest(repo, options.pr) : options.review;
    const target = options.target ?? liveMain(repo);
    if (!dryRun && !options.target) fetchObjects(repo, target, review, command === 'merge-pr' ? options.pr : null);
    return mergeContext(repo, policy, review, target);
  };
  const context = contextFor();
  subject = context.claim;
  if (planning) {
    summary(statement(repo, context, options.source, options.expires));
    return;
  }
  if (!policy.approverKey) throw new Error('缺少独立的人审签名配置与批准。');
  const path = command === 'write' ? prototypeOutput(repo, policy, options.output) : null;
  const before = path && outputState(path);
  const reviewStatus = authorize(repo, policy, context, { dryRun, requireKickoff: command === 'write', refresh: contextFor });
  if (dryRun) {
    summary({ result: 'eligible', actionTaken: false, reviewStatus, ...subject });
    return;
  }
  if (generator || command === 'write' || command === 'merge-pr') {
    const activePolicy = projectPolicy(repo, name);
    const current = contextFor();
    if (jsonDigest(current.claim) !== jsonDigest(subject) || jsonDigest(activePolicy) !== jsonDigest(policy)) {
      throw new Error('生成、写入或合入前的版本已发生变化，请重新执行关卡。');
    }
    authorize(repo, activePolicy, current, { dryRun: true, refresh: contextFor });
  }
  if (command === 'write') {
    const written = writePrototype(repo, policy, options, regularBytes(options.input), before);
    summary({ result: 'written', reviewStatus, path: written, ...subject });
  } else if (command === 'merge-pr') {
    exec('gh', ['pr', 'merge', options.pr, '--repo', ghRepository(repo), '--merge',
      '--match-head-commit', subject.review], repo.root);
    summary({ result: 'merge-requested', pr: options.pr, reviewStatus, ...subject });
  } else if (generator) {
    const [program, ...generatorArgs] = generator;
    exec(program, generatorArgs, repo.root, { timeout: 0 });
    summary({ result: 'generated', reviewStatus, ...subject });
  } else {
    summary({ result: 'eligible', actionTaken: false, reviewStatus, ...subject });
  }
}

try {
  main();
} catch (error) {
  console.error(JSON.stringify({ result: 'blocked', ...subject, reason: error.message }));
  process.exitCode = 2;
}
