---
name: pmspec-apply-artifacts
description: PMSpec 的默认原型阶段。将已批准 proposal 制作为单文件 Artifacts 交互画板，按用户路径平铺页面与状态，支持连续体验、组件悬浮旁注和母版复用，并执行浏览器验证与独立审核。
argument-hint: "[需求名]"
disable-model-invocation: true
---

# PMSpec · Apply Artifacts

Claude Code 使用 `/pmspec-apply-artifacts 需求名`，Codex 使用 `$pmspec-apply-artifacts 需求名`。从 `$ARGUMENTS` 或自然语言读取需求名。阶段由用户选择；明确指定经典排版时用 [pmspec-apply](../pmspec-apply/SKILL.md)。

## 原型开工关

Codex 从需求仓根目录先检查 [XXIE 项目关卡](../pmspec-apply/references/xxie-gates.md)。在设计、套模板、生成首稿或分派之前执行下列入口。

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

## 先走一遍用户流程

从第一稿起按[最终用户看到的页面](../pmspec-apply/references/annotations.md)绘制。产品画布使用正式界面文案，本次立项的功能规则写在对应组件的旁注。

1. 按[共同约定](../pmspec-propose/references/requirement.md#批准)核对需求根目录、批准稿和本次原型入口。按[交付约定](../pmspec-apply/references/delivery.md)处理候选稿、正式入口和已审阅历史。
2. 已登记模块团队时，按[模块归属](../pmspec-propose/references/module-agents.md)分派。各模块写独立文件或草稿，单文件正式画板由一位负责人统一写入。
3. 按[设计交接](../pmspec-apply/references/design-context.md)选择项目规范或内置主题。既有页面只画本次变化及走通流程所需的上下文。
4. 按[流程图约定](../pmspec-explore/references/mindline.md#用于原型)读取 `mindline.md` 中本次涉及的路径，依 [画板规范](references/board.md) 展开需要展示的流程步骤和状态。用这些路径决定画板、模拟数据和验证用例。局部修订按 [增量验证](../pmspec-apply/references/incremental-review.md) 确定影响面。

## 制作画板

- **全貌**默认可见。按实际用户路径分区，同一页面或步骤的状态紧邻。只展开本次改动影响展示、操作或恢复的状态，表现和操作相同的状态共用一幅画面。每幅图右上放「进入体验」，打开对应页面及状态。具体分支、索引和设备边界见[画板规范](references/board.md)。
- **体验**从真实产品控件走完整主流程，支持返回、取消、失败恢复等适用分支。评审场景可复现，重置后回到进入时的场景。真实产品动作与评审工具各有位置，模拟范围在评审层标明。
- **旁注**默认收起。按[共同写作规范](../pmspec-apply/references/annotations.md)只标注本次立项涉及的规则，用中文业务名说明。按[悬浮旁注规范与样板](references/annotations.md)把规则绑到整个组件。悬停、键盘聚焦和触屏点读均高亮整块并显示同一个框。
- **母版**集中在同一个 HTML。设备外壳、页面骨架、共用组件和规则各有一处定义；全貌与体验调用同一套渲染，分别使用独立的状态实例。可从 [可运行样板](assets/example.html) 起步，替换示例流程和文案。完整 HTML 可离线双击打开，CSS、JS 及必需素材全部内嵌。

## 验证与交付

1. 按 [运行契约](../pmspec-apply/references/runtime.md) 使用浏览器打开交付 HTML。实测图示锚点、从画板进入的状态、从真实入口走到完成、异常恢复、返回及重置；同时检查桌面和窄屏、旁注边缘与关闭、设备内滚动、控制台和离线外部请求。记录当前文件版本、步骤、结果及未测项。
2. 按运行契约调用命名 `prototype-review` 并等待完整报告，交审写明 Artifacts 及两个 Apply 技能的绝对路径。修复必改项后复测并交回复审。缺当前浏览器证据或有效独立审核时以草稿交付。
3. 按[交付约定](../pmspec-apply/references/delivery.md)报告当前提案、适用的流程图和自包含 HTML 入口，并保留过程证据与已审阅版本。汇报实测、独立审核、未验证项和待验收事项。
