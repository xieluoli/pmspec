# 来源与维护

PMSpec 重新组织为产品工作流，不是外部技能的调用包装层。运行时规则、模板、原型资产和审核定义全部在本套件内；来源链接供理解出处，不是执行前置条件。

| 参考 | 吸收的方法 | 不继承 |
|---|---|---|
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) | 阶段调用方式、change 目录与 proposal 核心章节 | CLI、schema、spec/design/tasks、研发实施与自动归档 |
| [Superpowers Brainstorming](https://github.com/obra/superpowers) | 理解问题、一次一问、方案取舍、人工批准 | 研发架构流程、writing-plans 依赖与自动提交 |
| [grill-me](https://github.com/mattpocock/skills/blob/main/docs/productivity/grill-me.md) | 按决策依赖追问、挑战假设 | 外部技能链、问尽全部分支才结束 |
| [Apple Human Interface Guidelines · Design principles](https://developer.apple.com/design/human-interface-guidelines/design-principles) | 将八项原则转为 [XXIE 设计检查](../skills/pmspec-propose/references/xxie-guide.md#设计原则)和虚构正反例 | 固定平台外观、品牌素材或额外评分项 |
| 设计规范参考资料 | 设计意图、语义颜色、排版与组件表格、响应式和正反例的组织方法 | 原文整篇复制、品牌配色与素材、外链字体、未核实参数或存在冲突的组件语义 |
| 用户提供的需求探索与原型制作实践 | 探索与立项分离、原型三段结构、产品旁注、独立审核 | 私有路径、研发产物、强制 macOS、外部 CLI 或主题服务 |
| 交互画板评审实践 | 用户路径排板、相邻状态、连续体验、按需旁注和单文件母版 | 业务规则、项目素材和固定设备尺寸 |

本库正文与精简示例资产为本次重新编写，未整份复制参考仓库的代码、样式、模板或素材。未来引入第三方文件须核查其许可并保留所需声明；来源链接不等于取得复制授权。仓库许可尚待维护者选择，本次不擅自授予开源许可。

## 维护单一来源

- 每个技能 SKILL.md 说明职责、规则、输入/输出与结束条件；读者不用先学旧技能体系。
- 细节仅链接套件内部 references/；不添加跨项目私有模块依赖。
- 两种原型共用[需求旁注写法](../skills/pmspec-apply/references/annotations.md)、运行条件和评分表，按版式维护展示方式。
- 从项目反馈中提炼能跨产品使用的判断方法。规范、示例和测试使用虚构场景；真实品牌、业务文案、数据、截图、内部地址和项目路径留在原项目。
- 项目设计初始化规则和模板随 Init 分发；默认设计说明随 Apply 分发并以实际 CSS 为准。产品 workspace 的设计基准不放进技能安装目录；源码更新不自动迁移已确认项目基准。
- Artifacts 的设备、页面与组件母版在单文件中维护。经典模板的共享样式和脚本由 embed-assets.mjs 从 assets/ 回填。
- 图示、正文、模板、示例同步。修改展示规则时同步审核清单，不只更新 README。
- 新增能力、改变审批检查点、改共享规范或引入依赖须维护者批准，不由技能运行时自行扩展。

## 首版边界

套件范围为产品探索、提案、原型与需求资产整理，阶段由用户选择并满足对应的输入和批准前提。Review 核对现有资产并按用户明确说明维护状态，原型实测及独立审核由 Apply 执行。
