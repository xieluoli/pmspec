import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const xxieEntrypointName = 'pmspec-xxie-entry.mjs';
const here = fileURLToPath(import.meta.url);
const sha = value => createHash('sha256').update(value).digest('hex');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
// Order is part of the deployed schema 1 enforcement marker.
const engineFiles = ['xxie-gate.mjs', 'xxie-gate-context.mjs', 'xxie-gate-project.mjs', 'xxie-gate-evidence.mjs',
  'xxie-gate-reviewer.mjs', 'xxie-gate-github.mjs', 'xxie-gate-hook.mjs'];

function hasGitMetadata(path) {
  for (let dir = path; ; dir = dirname(dir)) {
    if (stat(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}

export function xxieGitDirectory(workspace) {
  const cwd = realpathSync(workspace);
  const result = spawnSync('git', ['--no-optional-locks', 'rev-parse', '--path-format=absolute',
    '--git-common-dir'], { cwd, encoding: 'utf8', timeout: 10_000, env: { ...process.env, LC_ALL: 'C' } });
  if (result.status === 0) return realpathSync(result.stdout.replace(/\r?\n$/u, ''));
  const outside = result.error?.code === 'ENOENT' || /not a git repository/i.test(result.stderr ?? '');
  if (outside && !hasGitMetadata(cwd)) return null;
  throw new Error('无法核实需求仓 Git 私有目录。');
}

function regularFile(path) {
  const info = stat(path);
  if (!info?.isFile() || info.size > 65_536) {
    throw new Error('XXIE 私有文件 ' + basename(path) + ' 缺失、过大或含符号链接。');
  }
  return readFileSync(path);
}

function legacyOptIn(state) {
  try {
    return JSON.parse(regularFile(join(state, 'policy.json')))?.enabled === true;
  } catch {
    return false;
  }
}

export function gateOptIn(common) {
  if (!common) return false;
  const state = join(common, 'pmspec-xxie');
  const info = stat(state);
  if (!info) return false;
  if (!info.isDirectory()) throw new Error('XXIE 私有配置目录无效。');
  if (stat(join(state, 'setup.lock'))) throw new Error('XXIE 正在准备或切换启用状态，请完成后再回退。');
  return Boolean(stat(join(state, 'enforced.json')) || stat(join(state, 'activation-required'))) || legacyOptIn(state);
}

function verifiedEngine(common, state, enforcement) {
  if (here !== join(common, xxieEntrypointName) || !stat(here)?.isFile()) {
    throw new Error('受管项目须通过 Init 或 Update 安装的 Git 私有 XXIE 入口运行。');
  }
  const marker = JSON.parse(regularFile(enforcement));
  const engine = join(state, 'engine');
  if (marker?.schema !== 1 || marker.policy !== sha(regularFile(join(state, 'policy.json'))) ||
      !stat(engine)?.isDirectory()) throw new Error('已启用项目的可信配置或执行目录无效。');
  const fingerprints = engineFiles.map(name => sha(regularFile(join(engine, name))));
  if (marker.engine !== sha(JSON.stringify(fingerprints))) throw new Error('已启用项目的可信执行文件发生变化。');
  return join(engine, engineFiles[0]);
}

function main(args) {
  const separator = args.indexOf('--');
  const { values, positionals } = parseArgs({
    args: separator < 0 ? args : args.slice(0, separator), options: { workspace: { type: 'string' } },
    allowPositionals: true, strict: false,
  });
  const [command] = positionals;
  if (command === 'merge-pr') throw new Error('请运行 review-pr。实际合入须由托管端核验评审提交与目标分支。');
  if (!['status', 'apply', 'write', 'preflight', 'merge', 'review-pr'].includes(command)) {
    throw new Error('使用 XXIE 入口运行 status、apply、write、preflight、merge 或 review-pr。');
  }
  const common = xxieGitDirectory(values.workspace ?? process.cwd());
  if (common) {
    const state = join(common, 'pmspec-xxie');
    const info = stat(state);
    if (info && (!info.isDirectory() || info.mode & 0o077)) throw new Error('XXIE 私有配置目录无效。');
    const marker = join(state, 'enforced.json');
    if (stat(marker)) {
      const gate = verifiedEngine(common, state, marker);
      const result = spawnSync(process.execPath, [gate, ...args], { stdio: 'inherit' });
      if (result.error) throw result.error;
      return result.status ?? 2;
    }
    if (stat(join(state, 'activation-required'))) throw new Error('XXIE 启用标记缺失，请由维护者恢复或显式停用。');
    // An explicit preview-era opt-in should be migrated, not treated as unmanaged.
    if (legacyOptIn(state)) throw new Error('项目已有预览版启用选择，请从可信版本重新准备及验证。');
  }
  if (['write', 'review-pr'].includes(command) || separator >= 0) {
    throw new Error('项目未启用关卡，入口没有执行操作。');
  }
  console.log(JSON.stringify({ result: 'unmanaged', actionTaken: false }));
  return 0;
}

if (process.argv[1] && stat(process.argv[1]) && realpathSync(process.argv[1]) === here) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(JSON.stringify({ result: 'blocked', reason: error.message }));
    process.exitCode = 2;
  }
}
