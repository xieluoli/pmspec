# XXIE 项目关卡

Codex 项目的两个 Apply 技能共用[关卡入口](../scripts/xxie-gate.mjs)。入口收到有效人审并确认需要新审阅后，启动隔离的只读 Codex 派发会话。该会话通过 Codex 子 Agent 调用派发名为 `xxie` 的独立审核角色，按[经验本](../../pmspec-propose/references/xxie-guide.md)审阅本次资料。通过结果须带回只有本次命名审核角色收到的校验值。浏览器实测与 `prototype-review` 仍按[运行契约](runtime.md)分别完成。

项目 Init 和 Update 安装或更新 `.codex/agents/xxie.toml`、共用关卡脚本与 hook 模板。更新遇到套件文件与项目定制冲突时保留文件并列出差异。项目或全局的 Codex 配置、已有 hooks 以及 Git 私有信任配置独立维护。

```sh
node .agents/skills/pmspec-apply/scripts/xxie-gate.mjs probe --workspace .
node .agents/skills/pmspec-apply/scripts/xxie-gate.mjs probe --workspace . --live
```

第一个命令检查项目角色和当前 CLI 能力。第二个命令仅用虚构图书馆需求检查命名派发，可加 `--model` 指定当前账号允许的模型。探测不会生成批准或复用记录。受支持的环境需要当前 Codex CLI、可用的登录会话以及支持命名子 Agent 的模型。

## 项目信任配置

工作区维护者在 Git common directory 内建立模式为 `0700` 的 `pmspec-xxie/`。同仓库的工作树共用该目录。该目录保留公钥、签名批准、证据和本机复用记录。签名私钥由批准者在独立的可信环境保管。示例项目的 `policy.json` 如下。

```json
{
  "repository": "github.com/example/library-prd",
  "approverKey": "-----BEGIN PUBLIC KEY-----\n<批准者 Ed25519 PEM 公钥正文>\n-----END PUBLIC KEY-----\n",
  "reviewModel": "<当前 Codex 账号可用的模型名称>",
  "requirements": {
    "borrow-a-book": { "dependencies": ["src/library.js"] }
  }
}
```

登记会影响验收的工作区相对路径，例如真实代码入口和设计基线。关卡另行绑定 `AGENTS.md`、`DESIGN.md` 和 `pmspec/project.md`。使用可信检出中的 PMSpec 和系统已有的 `codex` 可执行程序，在执行前核对待审分支涉及本机工具的变更。配置、审批密钥和本机执行账号共同构成信任边界。按实际登录账号填写 `reviewModel`。省略时采用隔离实例的 CLI 内置默认模型，该实例跳过用户配置。维护者可以在这个 Git 私有的 `policy.json` 中明确设置 `"enabled": false`，此时入口只报告停用，生成、写入和合入命令不会执行。缺可信配置、缺签名或评审服务不可用时，关卡阻断。

可选用[项目 hook 模板](../assets/xxie-gate-hooks.json)与现有 `.codex/hooks.json` 合并，在 Codex 的 hook 管理界面核对项目来源和命令后信任。使用链接工作树时，以该工作目录的实际 hook 来源和命中记录为准，主检出可能提供它的 hook 配置。模板对明确识别的原型 `apply_patch` 写入以及将需求 PR 合入 `main` 的直接 `gh pr merge` 返回拒绝。其他编辑继续走正常工具流程。原生 `agent` handler 会被跳过，且 `PreToolUse` 错误或超时可能放行，因此实际写入与合入检查由入口提供。GitHub 网页、任意 shell 写入、其它客户端和远端直接操作需要各自的强制边界。仓库级保证由受保护的服务端检查与合并队列提供。 [Codex hooks 文档](https://learn.chatgpt.com/docs/hooks)

## 开工与写入

在目标工作区通过以下形式生成待签名声明。批准者核对来源、需求、提案、流程和相关输入，再签署声明原始字节。默认有效期七天，也可传入 `--expires`。将原声明与二进制签名分别放到 Git 私有目录的 `borrow-a-book.apply.approval.json` 与 `borrow-a-book.apply.approval.sig`。

```sh
gate=.agents/skills/pmspec-apply/scripts/xxie-gate.mjs
node "$gate" plan apply borrow-a-book --workspace . --source '用户批准记录的标识' > /tmp/borrow-a-book-apply.json
node "$gate" apply borrow-a-book --workspace .
node "$gate" write borrow-a-book --workspace . --input /tmp/borrow-a-book-draft.html --output index.html
```

`apply` 在起草第一份 HTML 或分派模块前执行。`write` 在写入真实原型路径前只接受现成的开工通过记录，并再次验证当前授权和范围。`--output` 相对于需求的 `prototypes/`。已有原型布局或文案小修沿用有效开工证据。提案、流程或相关输入改变时，原批准与旧开工记录失效，需核对变更范围后重新签名。

脚本生成场景可把受信生成命令接在 `apply` 的 `--` 后。只有开工关通过才启动该命令。生成器负责输出到暂存路径，然后由 `write` 发布到原型目录。

```sh
node "$gate" apply borrow-a-book --workspace . -- node "$trusted_draft_generator" "$draft_html"
```

可执行关卡覆盖由 `apply` 启动的生成命令和后续通过 `write` 完成的写入。由 Codex 自由起草时，开工命令由选中的 Apply 技能要求在最前执行。任意命令和会话内设计依赖宿主工具层拦截。

## 合入 main

将已核对的两份报告归入 Git 私有目录，文件名分别为 `borrow-a-book.browser.json` 与 `borrow-a-book.prototype-review.json`。报告使用 `kind`、`repository`、`requirement`、完整的 `review` SHA、`result` 和 `source` 字段。通过的报告使用 `result: "pass"`，`source` 指向原始浏览器或审核证据。批准者核对真实报告与必改项处理情况，签署绑定报告哈希的合入声明。

```sh
node "$gate" plan merge borrow-a-book --workspace . --review "$review_sha" --source '用户批准记录的标识' > /tmp/borrow-a-book-merge.json
node "$gate" merge-pr borrow-a-book --workspace . --pr "$pull_number"
```

其中 `review_sha` 是完整评审提交 SHA，`pull_number` 是 GitHub PR 编号。使用 `borrow-a-book.merge.approval.json` 与 `borrow-a-book.merge.approval.sig` 放置原声明及二进制签名。入口从 GitHub 核对 PR head 和目标分支，读取实际远端 `main`，确认改动归属当前需求，启动或复用同版 XXIE 审阅。执行合入前再次核对读到的版本，并把预期 head 交给 GitHub。GitHub 请求期间目标分支的并发更新须由服务端保护机制处理。PR 正文、分支内文件和 Site URL 均可辅助定位，批准以可信签名为准。

只检查关卡时用 `merge` 和对应的 `--review`。历史核验用 `merge --dry-run --review <完整评审SHA> --target <本机已存在的目标SHA>`。该形式读取本地提交及现成凭据。远端只改无关文件时，同一评审提交可复用已签名的批准和 XXIE 凭据。更换评审提交、目标历史回退、相关依赖改动或证据变更均需重新核对。

### 在批准环境签署

在批准者的环境执行下列形式，将待签名 JSON、私钥和输出签名路径依次传给命令。批准文件与签名原样返回给项目执行人。

```sh
node --input-type=module -e '
  import { sign } from "node:crypto";
  import { readFileSync, writeFileSync } from "node:fs";
  const [statement, privateKey, signature] = process.argv.slice(1);
  writeFileSync(signature, sign(null, readFileSync(statement), readFileSync(privateKey)));
' /path/to/statement.json /path/to/approval-key.pem /path/to/approval.sig
```

进入原型阶段与实际合入是两份独立授权。夜间复盘留在经验本维护流程，合入证据来自本次交付。
