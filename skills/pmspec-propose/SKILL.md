---
name: pmspec-propose
description: 将已确认的产品需求写为 proposal.md。涉及交互原型时同步交付 mindline.md，记录已确认的页面、状态和交互路径。
argument-hint: "[需求名]"
disable-model-invocation: true
---

# PMSpec · Propose

把已确认的需求写成独立可读的 `proposal.md`。输入为 `$ARGUMENTS` 中的需求名和获批准口径。先按[共同约定](references/requirement.md)核对需求根目录、批准范围和元数据；新建用[提案模板](templates/proposal.md)。

## 写什么

| 章节 | 内容 |
|---|---|
| Why | 有依据的产品现状、问题和目标。其他版本的计划标明来源和状态 |
| What Changes | 按模块写行为变化，保留决定结果的入口、权限、触发条件、默认值、边界及异常结果 |
| Capabilities | 列新增及修改的产品能力。能复用已有名称就沿用；没有填「无」，能力清单未知时注明 |
| Impact | 受影响的用户、功能或平台，以及确有影响的依赖、兼容性和风险 |

仅在需要时增加「范围边界」「验收要点」。写最终口径；有证据的生产基线可写成「由 A 改为 B」。关键产品规则写在提案，页面展示和操作边界由原型旁注补足。确实影响验收的数值、文案、状态及限制需要保留。非阻塞假设写出影响，关键决策未定时先澄清。

状态或分档需要对照时，用一张表写清生效条件、显示结果和可执行的操作。条件重叠时标明优先顺序，数值区间写清单位和端点归属。

多项独立业务需要并行写需求时，按[多模块协作](references/module-agents.md)复用或建立项目级 Agent。各模块写分派的说明或草稿，主 Agent 汇总批准口径、跨模块规则与流程图。

## 交付

涉及交互原型时，将已确认的[流程图](../pmspec-explore/references/mindline.md)存为与 `proposal.md` 同目录的 `mindline.md`，提案用 `./mindline.md` 相对链接引用。直接进入 Propose 时，依据已确认的流程整理该图。获准的流程修订同步到提案和图。

交付前对照批准范围核对漏项、扩项、矛盾及独立可读性。存量资产按[交付约定](../pmspec-apply/references/delivery.md)保护与清理。报告文件路径、实际变化和未决项，等待用户审阅。确认后给带真实名称的原型命令。默认 Claude Code 用 `/pmspec-apply-artifacts 需求名`，Codex 用 `$pmspec-apply-artifacts 需求名`。已确认分模块制作经典原型时，给 `/pmspec-apply 需求名` 或 `$pmspec-apply 需求名`。由用户选择何时进入原型阶段。
