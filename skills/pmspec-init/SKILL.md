---
name: pmspec-init
description: 在 Claude Code 或 Codex 的产品工作区预检、安装 PMSpec、项目总管 xxie 与独立审核 Agent，按需初始化设计基准。
argument-hint: "[claude|codex] [--check]"
disable-model-invocation: true
---

# PMSpec · Init

在目标产品 workspace 安装 PMSpec、项目总管 `xxie` 和独立 `prototype-review`。参数可指定 `claude`、`codex` 和 `--check`。从运行时辨认宿主，目录重名时询问目标。

## 安装

1. 使用现有可信完整副本。首次安装需要时，从 `https://github.com/xieluoli/pmspec` 获取独立来源并记录版本。只检查时使用现成副本；来源缺失则报告。先审阅 [install.mjs](scripts/install.mjs) 的写入范围。
2. 用 `node "<本技能目录>/scripts/install.mjs" --host <claude|codex> --workspace "<目标目录>" --check` 只读预检，一次核对缺失、冲突和额外项。用户只要求检查时到此为止。需要部署且差异已协调时，移除 `--check` 补齐缺失项。安装记录将实际文件哈希写入 `pmspec/.pmspec-install-<宿主>.json`，供 [Update](../pmspec-update/SKILL.md) 核对升级范围。
3. 部署后检查技能发现和命名角色。调用 `xxie` 只读冒烟，给它当前 workspace，请其读取[总管工作法](../pmspec-propose/references/xxie.md)并简述分派范围与用户批准的边界。独立 `prototype-review` 规则冒烟返回六个评分维度及满分、通过条件与末行格式，无需评分。未实际收到结果时标待验证。安全引用可在已加载技能的会话运行 `/pmspec-review --check`（Claude Code）或 `$pmspec-review --check`（Codex）。按[宿主契约](../pmspec-apply/references/runtime.md)注明浏览器可用性和未验证项。
4. Codex 项目默认沿用人工批准流程。安装结果中的 `xxieEntrypoint` 是 [共用阶段入口](../pmspec-apply/references/xxie-gates.md#阶段入口)。维护者可从可信安装执行 [XXIE 的准备与启用](../pmspec-apply/references/xxie-gates.md#准备验证与启用)，用结果中的 `xxieGateProbe` 检查准备的审核能力。

## 项目设计基准

已有设计入口可沿用。需要建立或补充基准时，按[项目设计初始化](references/design-system.md)读取来源，记录采用范围，向用户确认拟写内容。未确认时保留部署结果，Apply 可按其规范使用内置兜底。

交付宿主和 workspace、来源版本、部署与实际可引用状态。只安装或检查时不进入产品需求阶段。
