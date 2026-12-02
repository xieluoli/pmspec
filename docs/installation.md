# 安装与升级

在目标产品 workspace 使用 [README 安装提示](../README.md#开始)，或从可信完整来源直接运行下方脚本。调试工作区版本时指定实际本地副本；线上仓库引用以其已发布内容为准。

## 安装命令

脚本只需 Node.js 内置模块。先执行 `--check` 预检，无冲突后执行部署：

```sh
node /path/to/source/skills/pmspec-init/scripts/install.mjs --host claude --workspace /path/to/product --check
node /path/to/source/skills/pmspec-init/scripts/install.mjs --host claude --workspace /path/to/product
```

| 宿主 | `--host` | 技能目录 | Agent 目录 |
|---|---|---|---|
| Claude Code | `claude` | `.claude/skills/` | `.claude/agents/` |
| Codex | `codex` | `.agents/skills/` | `.codex/agents/` |

两种宿主均安装七个技能、项目总管 `xxie` 与独立 `prototype-review`。Claude Code 使用 `/pmspec-…`，Codex 使用 `$pmspec-…`。两种宿主的显式调用策略分别由 skill front matter 与 `agents/openai.yaml` 配置。参见 [Claude Code 技能](https://code.claude.com/docs/en/skills)及 [Codex 技能](https://learn.chatgpt.com/docs/build-skills)。

预检只需读取目标目录。结果一次列出缺失项、内容或类型冲突，以及技能目录内的额外文件。只有缺失项时可以继续安装；有冲突或额外文件时，先按路径核对。

部署时仅补齐缺失项，并在写入前检查对应目录的写权限。部署文件可能显示为 Git 未跟踪文件，索引和历史保持原状。写入时发生并发冲突或磁盘错误，按实际结果报告部分部署。

## 验证当前宿主

1. 核对脚本给出的技能、Agent 和来源版本。
2. 在宿主发现技能后，由用户运行 `/pmspec-review --check` 或 `$pmspec-review --check`。新技能尚未出现时，重开会话后验证。此命令只返回职责和支持状态。
3. 在新项目会话分别调用 `xxie` 和命名独立审核 Agent。验证 `xxie` 可读取当前项目角色说明；有明确范围的模块任务时再验证实际分派。按[运行契约](../skills/pmspec-apply/references/runtime.md)检查审核规则和浏览器能力。区分已部署、已发现、已调用和未验证事项。

纯粹预检到第一个命令为止。产品项目已具备正式设计入口时直接沿用；需要新建设计基准时按[设计初始化](../skills/pmspec-init/references/design-system.md)确认写入范围。Apply 可以直接使用其内置兜底。浏览器或命名审核缺失时，可保留原型草稿。

## 升级

使用 `/pmspec-update --check` 或 `$pmspec-update --check` 查看上游版本和改动。普通更新从上游取得来源，按上次安装的来源与文件哈希同步套件管理文件。项目规则和模块 Agent 由需求仓维护，版本更新有冲突时仍可单独维护项目团队。

没有 `pmspec-update` 的旧项目，可从可信新版来源运行更新脚本。能核验原安装来源时，以相应旧版快照作为迁移基线。离线升级或回退时使用已核验的目标版本。具体命令与迁移边界见[更新技能](../skills/pmspec-update/SKILL.md)。升级后复核宿主发现和实际调用。

更新中断时先运行预检确认状态。存在待恢复事务时，用可信来源中的 `update.mjs --host <宿主> --workspace <需求仓> --recover` 离线处理，再重新预检。恢复发现中断后的本地改动时会停在冲突处，并保留文件和恢复记录供核对。

预检会检查受管文件与目录的转换并保留项目内容。在大小写不敏感的文件系统上，同一条路径的不同拼写可能指向同一个文件。出现这种冲突时保留当前安装，可通过不冲突的中间名称分次更新。

已有原型按具体需求维护。经典原型的公共资产回填方法见[原型结构](../skills/pmspec-apply/references/prototype.md)。
