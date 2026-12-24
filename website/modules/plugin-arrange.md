---
title: '@nodebraid/plugin-arrange'
description: 官方节点 6 向对齐、2 向等距分布与可配置方向键微调 Plugin。
---

# `@nodebraid/plugin-arrange`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。
:::

## 解决的问题

应用不应为每个编辑器重复编写对齐分布算法、嵌套父子节点联动或方向键微调快捷键，也不应让底层的 `@nodebraid/plugin-node-editing` 耦合 Session、Interaction 或 History。`@nodebraid/plugin-arrange` 提供纯规划函数、原子 Arrange Command 与可选方向键微调插件，在保持清晰边界的同时统一处理嵌套子孙联动、只读门控与单步 Undo/Redo。

## 公共 Interface

- `planNodeArrangement(view, nodeIds, operation)`：纯规划函数，覆盖 6 向对齐（`'align-left' | 'align-center-x' | 'align-right' | 'align-top' | 'align-center-y' | 'align-bottom'`）与 2 向等距分布（`'distribute-horizontal' | 'distribute-vertical'`），返回可直接交给 `moveNodesCommand` 的 `readonly MoveNodeInput[]`；
- `arrangeNodesCommand`（`'arrange.nodes'`）与 `arrangePlugin`：未传入 `nodeIds` 时默认读取可选 `sessionService` 当前选中的 Node；受可选 `interactionModeService` 只读门控约束；无净位移时返回 `null` 不污染 History；有变化时通过单次 `moveNodesCommand` 原子提交；
- `createArrowNudgePlugin(config?)`：通过 [`@nodebraid/plugin-interaction`](/modules/plugin-interaction) 的 `interactionShortcutService` 注册 `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight` 与 `Shift+Arrow*`（`allowRepeat: true`，默认 `allowInReadOnly: false`），支持 `step`（默认 `8`）、`shiftStep`（默认 `16`）、`followGridSnap`（读取可选 `gridSnapService` 步长）与 `mergeWindowMs`（通过可选 `historyGroupService` 将时间窗口内连续按键合并为单步 Undo/Redo）；
- `ArrangeError`：`domain: 'plugin.arrange'`，错误码 `'INVALID_CONFIG' | 'INVALID_INPUT' | 'READ_ONLY'`。

## 嵌套子孙联动与事务语义

当目标集合同时包含祖先节点及其传递子孙节点时，只有顶层选中祖先作为独立的对齐或等距分布目标；每个顶层选中祖先的位移随后原子传播到其全部传递子孙（按规范 `NodeId` 升序去重），确保整棵子树一致移动且零双重偏移。方向键微调遵循同一子孙闭包展开规则。

所有位置变更均经单次 `moveNodesCommand` 提交到 Kernel，自然形成至多一个 History Entry；配置 `mergeWindowMs` 时，连续方向键微调通过 `historyGroupService.begin({ mergeRevision })` 在同一选中集与时间窗口内按修订版续接折叠为单个 History Entry，不跨空闲时间持有打开分组，因此不阻塞即时 Undo/Redo，也不吸收外部 Commit，并在窗口到期、选区变化、外部 Commit、`seal()`、`markSaved()`、只读切换、Abort 或插件释放时自然开启新条目。

## 非目标

不包含自动图布局（见 [`@nodebraid/plugin-layout`](/modules/plugin-layout)）、对象辅助线吸附、工具栏 UI 组件或节点尺寸缩放。
