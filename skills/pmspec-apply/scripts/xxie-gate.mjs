import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { applyContext, digest, exec, gitWorkspace, jsonDigest, liveTarget, mergeContext, regularBytes, safePath,
  safeReviewText } from './xxie-gate-context.mjs';
import { authorize, statement } from './xxie-gate-evidence.mjs';
import { pullRequest } from './xxie-gate-github.mjs';
import { disableProject, effectivePolicy, enableProject, managedProject, preparedProject, prepareProject, privateEntrypoint } from './xxie-gate-project.mjs';
import { probeReviewer, reviewInstructions, runReview } from './xxie-gate-reviewer.mjs';

const usage = '用法：xxie-gate.mjs [status|prepare|probe|enable|disable] 或 [plan <apply|merge>|apply|write|preflight|merge|review-pr] <需求名> --workspace <工作区>';
const summary = value => console.log(JSON.stringify(value, null, 2));
const entrypoint = fileURLToPath(import.meta.url);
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
  return safePath(repo.root, policy.directory + '/prototypes/' + path);
}

function writePrototype(repo, policy, options, bytes, before) {
  const path = prototypeOutput(repo, policy, options.output);
  if (jsonDigest(outputState(path)) !== jsonDigest(before)) throw new Error('原型在关卡执行期间发生变化。');
  mkdirSync(dirname(path), { recursive: true });
  const temporary = join(dirname(path), '.pmspec-' + randomBytes(8).toString('hex') + '.tmp');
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

function trustedEngine(repo) {
  if (realpathSync(entrypoint) !== privateEntrypoint(repo)) {
    throw new Error('请从已准备的 Git 私有关卡入口执行，避免运行工作分支中的代码。');
  }
}

function capability(config, live) {
  const result = probeReviewer(config);
  if (live) {
    runReview({
      probe: true, packet: {
        proposal: '虚构图书馆：读者从目录选择可借的书，确认后显示一次成功反馈。',
        flow: '目录 → 可借书 → 确认 → 返回目录。借阅失败时保留选择，可重试。',
        acceptance: '使用纯合成数据验证命名派发。请返回 pass 与空 findings。',
      },
    }, reviewInstructions(config.rules), config.reviewModel);
    result.liveReview = 'passed';
  }
  return result;
}

function configuration(repo, command, options) {
  if (command === 'status') {
    const managed = managedProject(repo);
    return managed ? { result: 'enabled', actionTaken: false, model: managed.config.reviewModel ?? 'codex-default' } :
      { result: 'unmanaged', actionTaken: false };
  }
  if (!repo) throw new Error('请在目标项目的 Git 工作区准备 XXIE。');
  if (command === 'prepare') {
    if (!options.policy) throw new Error('prepare 需要维护者选定的 --policy 配置。');
    return prepareProject(repo, options.policy, options.rules);
  }
  if (command === 'disable') return disableProject(repo);
  trustedEngine(repo);
  if (command === 'enable') return enableProject(repo, config => capability(config, true));
  const { config, enforced } = preparedProject(repo);
  return { result: 'capabilities', enforced, ...capability(config, options.live) };
}

function main() {
  const argv = process.argv.slice(2);
  const separator = argv.indexOf('--');
  const generator = separator < 0 ? null : argv.slice(separator + 1);
  const { values: options, positionals: args } = parseArgs({
    args: separator < 0 ? argv : argv.slice(0, separator),
    allowPositionals: true,
    options: {
      workspace: { type: 'string' }, source: { type: 'string' }, expires: { type: 'string' }, brief: { type: 'string' },
      review: { type: 'string' }, target: { type: 'string' }, pr: { type: 'string' },
      input: { type: 'string' }, output: { type: 'string' }, 'dry-run': { type: 'boolean' },
      live: { type: 'boolean' }, policy: { type: 'string' }, rules: { type: 'string' },
    },
  });
  const [command] = args;
  if (command === 'merge-pr') throw new Error('请运行 review-pr。实际合入须由托管端核验评审提交与目标分支。');
  const setupOptions = { status: [], prepare: ['policy', 'rules'], probe: ['live'], enable: [], disable: [] };
  const repo = gitWorkspace(options.workspace ?? process.cwd());
  if (Object.hasOwn(setupOptions, command)) {
    if (args.length !== 1 || generator || Object.keys(options).some(key => key !== 'workspace' && !setupOptions[command].includes(key))) {
      throw new Error(usage);
    }
    summary(configuration(repo, command, options));
    return;
  }

  const planning = command === 'plan';
  const [stage, name] = planning ? args.slice(1) : [
    ['apply', 'write'].includes(command) ? 'apply' : 'merge', args[1],
  ];
  if (!['plan', 'apply', 'write', 'preflight', 'merge', 'review-pr'].includes(command) ||
      !['apply', 'merge'].includes(stage) || !name || args.length !== (planning ? 3 : 2) ||
      ['live', 'rules', 'policy'].some(key => Object.hasOwn(options, key))) throw new Error(usage);
  if (generator && (command !== 'apply' || !generator.length)) throw new Error('只有 apply 可在 -- 后指定暂存稿生成命令。');
  const dryRun = Boolean(options['dry-run']);
  if ((options.target && ((!planning && !dryRun) || stage !== 'merge' || command === 'review-pr')) ||
      (options.pr && command !== 'review-pr') || (options.review && (stage !== 'merge' || command === 'review-pr')) ||
      (!planning && (options.source || options.expires || options.brief))) throw new Error(usage);

  const project = planning && repo ? preparedProject(repo) : managedProject(repo);
  if (!project) {
    if (generator || ['write', 'review-pr'].includes(command)) throw new Error('项目未启用关卡，入口没有执行操作。');
    summary({ result: 'unmanaged', actionTaken: false });
    return;
  }
  trustedEngine(repo);
  repo.id = project.config.repository;
  const policy = effectivePolicy(project.config, name);
  const contextFor = () => {
    if (stage === 'apply') return applyContext(repo, policy);
    const target = options.target ?? liveTarget(repo, policy);
    const review = command === 'review-pr' ? pullRequest(repo, policy, options.pr, target) : options.review;
    return mergeContext(repo, policy, review, target);
  };
  const context = contextFor();
  subject = context.claim;
  if (planning) {
    summary(statement(repo, context, options.source, options.expires, options.brief ?
      safeReviewText(regularBytes(options.brief, 4096), 4096) : ''));
    return;
  }
  const path = command === 'write' ? prototypeOutput(repo, policy, options.output) : null;
  const before = path && outputState(path);
  const reviewStatus = authorize(repo, policy, context, {
    dryRun, preflight: command === 'preflight', requireKickoff: command === 'write', refresh: contextFor,
  });
  if (command === 'preflight' || dryRun) {
    summary({ result: command === 'preflight' ? 'preflight' : 'eligible', actionTaken: false, reviewStatus, ...subject });
    return;
  }
  if (generator || command === 'write' || command === 'review-pr') {
    const active = managedProject(repo);
    if (!active || active.fingerprint !== project.fingerprint || active.engine !== project.engine ||
        jsonDigest(contextFor().claim) !== jsonDigest(subject)) {
      throw new Error('关卡执行期间版本或可信配置发生变化，请重新执行关卡。');
    }
    authorize(repo, policy, context, { dryRun: true });
  }
  if (command === 'write') {
    const written = writePrototype(repo, policy, options, regularBytes(options.input), before);
    summary({ result: 'written', reviewStatus, path: written, ...subject });
  } else if (command === 'review-pr') {
    summary({ result: 'eligible', actionTaken: false, pr: options.pr, reviewStatus, ...subject });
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
