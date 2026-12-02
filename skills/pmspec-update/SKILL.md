---
name: pmspec-update
description: 在已有需求仓预检并升级 PMSpec，按项目资料补齐模块 Agent，从可读的近期项目会话整理项目规则。
argument-hint: "[--check] [--source <PMSpec Git 工作区>]"
disable-model-invocation: true
---

# PMSpec · Update

在目标需求仓 workspace 使用 `/pmspec-update` 或 `$pmspec-update`。从 `$ARGUMENTS` 识别目标、宿主、预检要求及指定来源。有明确范围时只做指定部分。产品阶段由用户选择。

## 核对和升级套件

使用 [update.mjs](scripts/update.mjs) 从官方 GitHub 获取最新默认分支提交，并在临时目录核对版本和安装差异。按项目已有配置或本次明确要求使用 `--upstream <GitHub HTTPS 仓库>`，已有可信检出时可用 `--source <PMSpec Git 工作区>`，该选项读取其提交。Claude Code 使用 `--host claude`。

```sh
node "<UPDATE_DIR>/scripts/update.mjs" --host codex --workspace "<需求仓>" --check
```

`--check` 全程只读 workspace 并报告差异。实际升级时在预检无冲突后移除该参数。执行时可用 `--revision <预检返回的提交>` 核对来源是否变化。脚本按上次安装清单和当前字节识别套件文件，维护 `pmspec/.pmspec-install-<host>.json`。本地改写和删除列为冲突，保留现版并继续可独立执行的项目工作。已有同名定制 Agent 和项目资料由当前 workspace 管理。

旧安装缺清单且存在差异时，使用 `--baseline <旧版 PMSpec Git 工作区>` 核对可信的旧版文件，仅采用可核对的字节。需要回退时用 `--source` 指向可信的上一版提交检出，按相同预检执行。尚未安装本技能的 workspace 可直接用可信新版中的脚本启动迁移。

## 维护模块团队

读取当前项目约定、模块表和正式 Proposal、Mindline、原型入口。有已关联代码仓时核对实际入口与业务边界。按独立用户目标、业务规则和验收路径识别模块，保留已有角色和稳定标识。对确有并行或持续维护需求的项目，按[模块协作](../pmspec-propose/references/module-agents.md)登记归属、写入范围与共享依赖，使用现有脚本只补缺失角色。报告 `xxie` 和模块角色的实际发现状态。

## 从项目会话整理规则

按[项目学习约定](../pmspec-propose/references/project-learning.md)增量读取宿主支持且可定位到当前 workspace 的近期记录，也可用用户提供的会话摘录。明确长期沿用的规则写入适用项目或模块规则。单次产品决策随当前需求保存，推断、证据不足和冲突留作候选。历史不可读时，报告范围并继续版本和团队维护。

工作区规则与提取结果在本项目生效。公开贡献走使用者明确发起的独立流程，由上游维护者决定合并和发布。
