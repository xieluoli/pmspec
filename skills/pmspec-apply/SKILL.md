---
name: pmspec-apply
description: 按显式选择的经典排版，将已批准需求制作为按流程分组的自包含 HTML 原型，包含功能概览、浏览器实测和独立审核。
argument-hint: "[需求名]"
disable-model-invocation: true
---

# PMSpec · Apply（经典排版）

显式调用时使用经典排版。默认入口是 [Apply Artifacts](../pmspec-apply-artifacts/SKILL.md)。输入为 `$ARGUMENTS` 中的需求名和获准的提案或修订范围。

从第一稿起按[最终用户看到的页面](references/annotations.md)绘制。产品画面使用正式界面文案，本次立项的功能规则写在画面旁的「功能概览」。

## 原型开工关

Codex 从需求仓根目录先检查 [XXIE 项目关卡](references/xxie-gates.md)。在设计、套模板、生成首稿或分派之前执行下列入口。

```sh
if xxie_common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null); then
  xxie_state="$xxie_common/pmspec-xxie"
  if [ -L "$xxie_state" ] || { [ -e "$xxie_state" ] && [ ! -d "$xxie_state" ]; }; then
    printf '%s\n' 'XXIE 私有配置目录无效。' >&2
    exit 2
  elif [ -e "$xxie_state/enforced.json" ] || [ -L "$xxie_state/enforced.json" ]; then
    node "$xxie_state/engine/xxie-gate.mjs" apply "<需求名>" --workspace .
  else
    printf '%s\n' '{"result":"unmanaged","actionTaken":false}'
  fi
elif [ -e .git ] || [ -L .git ]; then
  printf '%s\n' '无法核实需求仓 Git 私有目录。' >&2
  exit 2
else
  printf '%s\n' '{"result":"unmanaged","actionTaken":false}'
fi
```

收到 `eligible` 后才开始获准的工作。先生成暂存稿，再用同一私有入口的 `write` 写入 `prototypes/`。同一范围的小改复用有效开工证据。收到 `unmanaged` 时明确标记非受管并按项目原人工批准流程继续。其余报错时停在开工关并报告原因。

1. 按[共同约定](../pmspec-propose/references/requirement.md#批准)核对需求根目录、批准稿和本次原型入口。按[设计交接](references/design-context.md)选项目规范或内置主题。局部修改先核对[基线和影响面](references/incremental-review.md)。已有团队时按[模块归属](../pmspec-propose/references/module-agents.md)分派，获准拆分且缺少角色时按同一约定补齐。
2. 按[流程图约定](../pmspec-explore/references/mindline.md#用于原型)读取 `mindline.md` 中本次涉及的路径，先把获准路径映射到组、画板、体验起点和用例。从[分组模板](assets/template.html)起步，[默认按用户目标分组](references/prototype.md#按流程分组)。关键步骤与状态直接可见，同页状态相邻，各图可单独定位和体验。每组有本次立项规则时共用一块功能概览，按[旁注写法](references/annotations.md)用中文业务名写清。仅局部修订时按获准影响面调整。
3. 用[运行契约](references/runtime.md)完成浏览器实测、命名审核 Agent（强制卡点）和必要复审。按[分组验证](references/prototype.md#分组验证)核对索引、各图起点、真实操作、恢复路径和最终样式。样例和外部结果使用清楚标记的模拟数据。
4. 交付可离线打开的自包含 HTML。获准拆分时交付逐模块 HTML 及统一索引，由主 Agent 核对各模块与跨模块的适用证据。经典模板的主题、样式及脚本用 [embed-assets.mjs](scripts/embed-assets.mjs) 内嵌。按[交付约定](references/delivery.md)保护历史，反馈当前原型、实测、独立审核和待验收事项。缺证据或有效审核时标为草稿。
