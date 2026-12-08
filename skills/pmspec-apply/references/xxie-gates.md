# XXIE 项目关卡

安装 PMSpec 后，项目默认沿用人工批准及原来的交付流程，状态为 `unmanaged`。项目维护者可以为 Codex 明确启用双关卡。启用后，经典 Apply 与 Artifacts 使用同一开工入口，并在草稿生成、分派及正式写入前检查。浏览器实测和独立 `prototype-review` 继续按[运行契约](runtime.md)完成。

## 阶段入口

经典 Apply、Artifacts 和合入共用 [可执行入口](../runtime/xxie-entry.mjs)。命令中的 `<XXIE 项目入口>` 取可信 Init 或 Update 报告里的 `xxieEntrypoint`。Git 工作区的入口是 Git common directory 下的 `pmspec-xxie-entry.mjs`。可以用 `git rev-parse --path-format=absolute --git-common-dir` 定位这个目录，链接工作树共用入口。纯目录使用可信套件中的同一文件。

旧版更新器若只同步了技能文件，已启用项目使用可信新版 Update 补齐 Git 私有入口。遇到旧工作区缺入口时，可以从已核验的套件来源运行同一执行器，让它检查是否为 `unmanaged`。执行器确认私有配置、启用标记和执行文件后才派发受管操作。受管操作的第一跳使用本机 Git 私有入口。入口缺失或损坏时由维护者恢复，阶段操作暂停。

可信新版 Update 会用安装清单或已核实的旧套件指纹确认 Git 私有入口是否改过。符合旧版指纹的入口与技能文件一同更新，手改及符号链接会报告冲突。Git 私有入口事务中断时，在发起升级的工作树恢复。

## 准备验证与启用

维护者在可信检出或安装中执行准备，从项目根目录核对远端、规则、批准来源和允许披露的范围。准备动作复制执行文件到 Git common directory 下的 `pmspec-xxie/engine/`，在同一私有目录保存配置。同仓的链接工作树共用这套可信配置。

```sh
tool=.agents/skills/pmspec-apply/scripts/xxie-gate.mjs
node "$tool" prepare --workspace . --policy "$trusted_policy" --rules "$approved_project_rules"
gate="$(git rev-parse --path-format=absolute --git-common-dir)/pmspec-xxie/engine/xxie-gate.mjs"
node "$gate" probe --workspace .
node "$gate" probe --workspace . --live
node "$gate" enable --workspace .
```

`--rules` 接收经维护者审核的项目 XXIE Markdown 规则，省略时固定使用准备来源中的[经验本](../../pmspec-propose/references/xxie-guide.md)。项目现有角色文件可以继续定制。门禁只加载准备时选定的规则文本，并对独立 XXIE 叠加只读约束。它从 Git 私有目录读取同一配置，探测和实际任务使用同一模型，`reviewModel: null` 使用 Codex 隔离实例的默认模型。

`probe --live` 和 `enable` 只发送虚构图书馆任务。启用前先通过可信 Init 或 Update 安装入口并接通审批来源。启用需有效配置、可验证的私有执行文件和真实命名派发通过。维护者可用 `disable` 明确切回人工流程，再用可信版本重新准备、探测与启用。Init 和 Update 保留已准备的执行文件和启用状态。启用后遇到坏配置、缺失的启用标记、变更的私有执行文件、无效凭证或服务不可用时，入口报告原因并阻断。

可信配置示例。`repository` 可省略，准备时固定实际远端身份。`remote` 和 `targetBranch` 默认 `origin` 与 `main`。`adapter` 默认 `preflight`，GitHub 项目可选择 `github` 来按 PR 编号获取评审提交。

```json
{
  "schema": 1,
  "remote": "origin",
  "repository": "scm.example.test/product/library-prd",
  "targetBranch": "main",
  "adapter": "preflight",
  "approverKey": "-----BEGIN PUBLIC KEY-----\n<批准系统的 Ed25519 PEM 公钥正文>\n-----END PUBLIC KEY-----\n",
  "reviewModel": null,
  "defaults": {
    "dependencies": ["design/components"],
    "deliveryPaths": ["pmspec/changes/{requirement}/"],
    "disclosure": ["pmspec/changes/{requirement}/review-brief.md"]
  },
  "requirements": {
    "borrow-a-book": { "dependencies": ["design/components", "src/catalog.js"] }
  }
}
```

`requirements` 可省略。覆盖只允许依赖、交付路径和披露路径，按字段替换默认列表。交付路径以 `/` 结尾时匹配该子目录，其余为精确文件。模型、签署方、规则、远端与适配器由项目维护者统一选择。公开仓库中的 `policy.json`、PR 正文和普通聊天只可辅助定位批准，签名验证使用 Git 私有目录中的可信公钥。

## 审批和最小数据

项目批准系统可在识别已验证的用户决定后签署 `plan` 生成的原始 JSON 字节，保存声明和二进制 Ed25519 签名。签署服务或项目维护者在独立环境保管私钥。项目可由平台批准流程完成签署，产品本人继续按原批准流程操作。当前套件验证这个签名契约，实际租户或审批平台的适配由项目接入。

关卡只发送签名中批准的简短摘要、允许披露的文本摘录和交付证据种类。`disclosure` 默认空，依赖只参与本地范围哈希。签名绑定摘录哈希，单份摘录最大 8 KiB，合计最大 16 KiB，签名摘要最大 4 KiB。请从项目中整理必要的审阅信息，保护秘密、二进制、无关源文件和私人批准来源。入口拒绝已知的敏感路径、疑似密钥与非文本数据，审批方负责核对自定义摘录。合入时保留本地证据来源和原始文件，不上传整个补丁。

## 开工与写入

```sh
node "$gate" plan apply borrow-a-book --workspace . --source '批准系统的决定标识' --brief "$approved_brief" > "$statement"
node "<XXIE 项目入口>" apply borrow-a-book --workspace .
node "<XXIE 项目入口>" write borrow-a-book --workspace . --input "$draft_html" --output index.html
```

在 Git 私有目录用 `borrow-a-book.apply.approval.json` 与 `borrow-a-book.apply.approval.sig` 保存签名声明与签名。`--brief` 与项目允许披露的文本至少提供一项。`apply` 也可在 `--` 后传入受信任的暂存稿生成命令。两种 Apply 的入口先于构思、分派或 HTML 生成，受信脚本只在通过以后启动。写入时重新核对开工证据和当前范围。

在已批准的 Proposal、Mindline、依赖和摘录保持一致时，原型文案小改可沿用开工证据。范围文件字节变化时，原凭证暂停使用。若变化只是文案或凭证到期，请由可信批准来源核对原决定、当前版本和范围，再使用同一决定标识续签。真正改变业务行为时取得对应的新批准。过期表示执行凭证需续期，原产品决定仍按其真实来源核实。套件没有自动把新文案归类为同范围或自动续期。

## 原型交付的合入预检

项目在 Git 私有目录保存 `borrow-a-book.browser.json` 和 `borrow-a-book.prototype-review.json`。每份报告含 `kind`、`repository`、`requirement`、精确 `review` SHA、`result: "pass"`、`source` 及未来 `expires`。批准者核对两份报告、必改项和实际交付，再签署包含报告哈希的合入声明。

```sh
node "$gate" plan merge borrow-a-book --workspace . --review "$review_sha" --source '批准系统的决定标识' --brief "$approved_brief" > "$statement"
node "<XXIE 项目入口>" preflight borrow-a-book --workspace . --review "$review_sha"
node "<XXIE 项目入口>" merge borrow-a-book --workspace . --review "$review_sha"
node "<XXIE 项目入口>" review-pr borrow-a-book --workspace . --pr "$pull_number"
```

`preflight` 核对配置的远端目标、本机提交、交付范围、审批及浏览器与独立审核证据。缺本机提交时先按项目授权取回所需 Git 对象，再做预检。`merge` 发起或复用 XXIE 审阅。`review-pr` 从配置的 GitHub 仓库读取 PR 的目标和 head，审核后再次核对并返回两端提交。两者均只做审核，托管端执行合入时须验证实际目标和评审提交，并遵守现有仓库权限。先前试点的 `merge-pr` 已停用。试点期间已准备的旧引擎由维护者从可信套件重新准备并验证。

合入声明与签名使用 `borrow-a-book.merge.approval.json` 和 `borrow-a-book.merge.approval.sig`。目标分支向前移动但相关路径未变化时，可复用同一评审提交的有效证据。候选提交、相关依赖、交付报告变化或有效期届满均需要相应的新证明。

## 可选 hook 与仓库边界

现有 hook 继续由项目维护者管理。可核对[项目模板](../assets/xxie-gate-hooks.json)后合并至项目 `.codex/hooks.json`，在 Codex hook 界面核对来源并完成首次信任。模板识别需求原型的部分直接编辑和合入原型的 GitHub 命令。遇到不受支持的 hook 或异常时，已启用的正式入口仍执行自己的检查。服务器上的合并队列、并发变更、直接推送、网页及其他客户端操作由仓库保护规则约束。 [Codex hooks 文档](https://learn.chatgpt.com/docs/hooks)
