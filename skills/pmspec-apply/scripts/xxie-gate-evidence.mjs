import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest, gitScope, isAncestor, jsonDigest, regularBytes, safeReviewText } from './xxie-gate-context.mjs';
import { reviewerVersion, reviewInstructions, runReview } from './xxie-gate-reviewer.mjs';

const stages = ['browser', 'prototype-review'];

function deliveryEvidence(repo, claim) {
  return stages.map(kind => {
    const bytes = regularBytes(join(repo.state, `${claim.requirement}.${kind}.json`), 65_536);
    const report = JSON.parse(bytes);
    if (report.kind !== kind || report.repository !== claim.repository || report.requirement !== claim.requirement ||
        report.review !== claim.review || report.result !== 'pass' || typeof report.source !== 'string' || !report.source.trim()) {
      throw new Error(`缺少绑定到当前评审提交的有效证据：${kind}`);
    }
    if (!(Date.parse(report.expires) > Date.now())) {
      throw new Error(`交付证据已过期或缺有效期：${kind}。请复测当前提交并经可信来源更新，产品决定仍由原来源确认。`);
    }
    return { kind, digest: digest(bytes) };
  });
}

function reviewBrief(brief, context) {
  if (typeof brief !== 'string') throw new Error('签名声明的审阅摘要必须是文本。');
  const text = safeReviewText(Buffer.from(brief), 4096);
  if (!text.trim() && !context.excerpts.length) throw new Error('请提供可签署的审阅摘要或已配置的最小摘录。');
  return text;
}

export function statement(repo, context, source, expiry, brief = '') {
  if (typeof source !== 'string' || !source.trim()) throw new Error('签名声明须带有人作出批准的可追溯来源。');
  const expires = expiry ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  if (!(Date.parse(expires) > Date.now())) throw new Error('签名声明须有未来生效截止时间。');
  const reports = context.claim.stage === 'merge' ? deliveryEvidence(repo, context.claim) : [];
  return {
    version: 2, source, expires, claim: context.claim, brief: reviewBrief(brief, context), evidence: reports,
  };
}

function matchingClaim(repo, policy, claim, approved) {
  if (approved?.stage !== claim.stage || approved.repository !== claim.repository ||
      approved.requirement !== claim.requirement ||
      jsonDigest(approved.disclosure) !== jsonDigest(claim.disclosure)) return false;
  if (claim.stage === 'apply') return approved.scope === claim.scope;
  const target = approved.target;
  return approved.review === claim.review && target?.ref === claim.target.ref &&
    target.scope === claim.target.scope && isAncestor(repo, target.commit, claim.target.commit) &&
    gitScope(repo, policy, target.commit) === target.scope;
}

function approvalFor(repo, policy, context) {
  const prefix = join(repo.state, `${policy.name}.${context.claim.stage}`);
  const body = regularBytes(`${prefix}.approval.json`, 65_536);
  const signature = regularBytes(`${prefix}.approval.sig`, 64);
  const key = createPublicKey(policy.approverKey);
  if (key.asymmetricKeyType !== 'ed25519' || !verify(null, body, key, signature)) {
    throw new Error('人审批准签名无效。');
  }
  const approval = JSON.parse(body);
  if (approval.version !== 2 || typeof approval.source !== 'string' || !approval.source.trim() ||
      !matchingClaim(repo, policy, context.claim, approval.claim)) {
    throw new Error('人审凭证与当前需求、范围、评审提交或目标分支不符。');
  }
  if (!(Date.parse(approval.expires) > Date.now())) {
    throw new Error('人审凭证已过期。请由可信批准来源核对原决定及当前范围后续期。');
  }
  const reports = context.claim.stage === 'merge' ? deliveryEvidence(repo, context.claim) : [];
  if (jsonDigest(approval.evidence) !== jsonDigest(reports)) {
    throw new Error('浏览器或独立审核证据与人审签名不一致。');
  }
  return { hash: digest(body), brief: reviewBrief(approval.brief, context), evidenceKinds: reports.map(report => report.kind) };
}

function keyFor(repo, create) {
  const path = join(repo.state, 'review-cache.key');
  if (create && !lstatSync(path, { throwIfNoEntry: false })) {
    try { writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 }); } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat && !create) return null;
  if (!stat?.isFile() || stat.mode & 0o077 || stat.size !== 32) throw new Error('本地审阅缓存密钥无效。');
  return readFileSync(path);
}

const mac = (key, body) => createHmac('sha256', key).update(body).digest('hex');

function existingReceipt(repo, id, path) {
  if (!lstatSync(path, { throwIfNoEntry: false })) return false;
  const key = keyFor(repo, false);
  const { body, signature } = JSON.parse(regularBytes(path));
  if (!key || typeof body !== 'string' || !/^[a-f0-9]{64}$/u.test(signature ?? '') ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(mac(key, body), 'hex')) ||
      body !== JSON.stringify({ id, decision: 'pass' })) {
    throw new Error('本地审阅缓存的凭据无效。');
  }
  return true;
}

export function authorize(repo, policy, context, { dryRun, preflight = false, requireKickoff = false, refresh }) {
  const approval = approvalFor(repo, policy, context);
  const instructions = reviewInstructions(policy.rules);
  const id = jsonDigest([approval.hash, reviewerVersion, digest(instructions), policy.reviewModel]);
  const path = join(repo.state, `review-${id}.json`);
  if (existingReceipt(repo, id, path)) return 'reused';
  if (preflight) return 'required';
  if (requireKickoff) throw new Error('缺少当前范围的 XXIE 开工通过记录。先执行 apply，再生成暂存原型。');
  if (dryRun) throw new Error('需要 XXIE 审阅，dry-run 没有发起评审。');
  runReview({
    stage: context.claim.stage, brief: approval.brief, evidenceKinds: approval.evidenceKinds,
    excerpts: context.excerpts.map(({ path, text }) => ({ path, text })),
  }, instructions, policy.reviewModel);
  const current = refresh();
  if (approvalFor(repo, policy, current).hash !== approval.hash || jsonDigest(current.claim) !== jsonDigest(context.claim)) {
    throw new Error('评审期间待审核范围或提交发生变化，请重新执行关卡。');
  }
  const key = keyFor(repo, true);
  const body = JSON.stringify({ id, decision: 'pass' });
  const temporary = `${path}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify({ body, signature: mac(key, body) }), { flag: 'wx', mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
  return 'reviewed';
}
