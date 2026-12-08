---
name: pmspec-update
description: 在已有需求仓预检并升级 PMSpec，按项目资料补齐模块 Agent，从可读的近期项目会话整理项目规则。
argument-hint: "[--check] [--source <PMSpec Git 工作区>] 或 [--recover]"
disable-model-invocation: true
---

# PMSpec · Update

在目标需求仓 workspace 使用 `/pmspec-update` 或 `$pmspec-update`。从 `$ARGUMENTS` 识别目标、宿主、预检或恢复要求及指定来源。有明确范围时只做指定部分。产品阶段由用户选择。

## 核对和升级套件

使用 [update.mjs](scripts/update.mjs) 从官方 GitHub 获取最新默认分支提交，并在临时目录核对版本和安装差异。按项目已有配置或本次明确要求使用 `--upstream <GitHub HTTPS 仓库>`，已有可信检出时可用 `--source <PMSpec Git 工作区>`，该选项读取其提交。Claude Code 使用 `--host claude`。

```sh
node "<UPDATE_DIR>/scripts/update.mjs" --host codex --workspace "<需求仓>" --check
```

`--check` 全程只读 workspace 并报告差异。实际升级时在预检无冲突后移除该参数。执行时可用 `--revision <预检返回的提交>` 核对来源是否变化。脚本按上次安装清单和当前字节识别套件文件，维护 `pmspec/.pmspec-install-<host>.json`。本地改写和删除列为冲突，保留现版并继续可独立执行的项目工作。已有同名定制 Agent 和项目资料由当前 workspace 管理。

预检发现上次升级中断时，报告未完成的更新。仅恢复时运行 `node "<UPDATE_DIR>/scripts/update.mjs" --host codex --workspace "<需求仓>" --recover`，恢复后结束。正常升级会先恢复未完成的更新，再处理本次来源。遇到尚在运行的更新或恢复冲突时，报告位置和原因，保留当前文件供核对。

旧安装缺清单且存在差异时，使用 `--baseline <旧版 PMSpec Git 工作区>` 核对可信的旧版文件，仅采用可核对的字节。尚未安装本技能的 workspace 可直接用可信新版中的脚本启动迁移。

Codex 升级结果中的 `xxieEntrypoint` 是 [共用阶段入口](../pmspec-apply/references/xxie-gates.md#阶段入口)。升级补齐缺失的入口并报告入口冲突，保留项目已有 hook、信任决定、Git 私有策略及启用状态。维护者按双关卡说明使用 `xxieGateProbe` 检查准备的审核能力。

旧版更新器遇到项目自定义 `xxie.toml` 时，可从可信新版运行更新脚本。如果上游角色仍与安装清单一致，新版会保留本地角色并列入 `preserved`。上游角色和本地均有改动时，按冲突报告协调。

用户要求回退时，用 `--source` 指向可信的上一版提交检出，按相同预检执行。已启用 XXIE 的项目只接受含完整阶段入口的套件。回退到更早版本前，由维护者显式停用关卡。回退到记录中的旧版迁移基线时，使用原提交，并恢复迁移前存在的套件文件。回退任务只处理套件和结果核验。以回退后的安装记录汇报版本，即使旧版缺少本技能或项目维护资料也到此结束。

## 维护模块团队

读取当前项目约定、模块表和正式 Proposal、Mindline、原型入口。有已关联代码仓时核对实际入口与业务边界。按独立用户目标、业务规则和验收路径识别模块，保留已有角色和稳定标识。对确有并行或持续维护需求的项目，按[模块协作](../pmspec-propose/references/module-agents.md)登记归属、写入范围与共享依赖，使用现有脚本只补缺失角色。报告 `xxie` 和模块角色的实际发现状态。

## 从项目会话整理规则

按[项目学习约定](../pmspec-propose/references/project-learning.md)增量读取宿主支持且可定位到当前 workspace 的近期记录，也可用用户提供的会话摘录。明确长期沿用的规则写入适用项目或模块规则，明确撤销或替换的按范围停用旧规则。单次产品决策只索引原出处和版本，禁止回放为当前正式需求、流程图、原型或状态的修改。推断、证据不足和含义不明的冲突留作候选。历史不可读时，报告范围并继续版本和团队维护。

工作区规则与提取结果在本项目生效。公开贡献走使用者明确发起的独立流程，由上游维护者决定合并和发布。
