---
title: 当前状态
description: NodeBraid 当前已经交付、明确缺失和可验证的能力边界。
---

# 当前状态

NodeBraid 处于早期实现阶段，但已经形成一条可运行的 headless Canvas Runtime 主干。本页只描述当前分支已提交能力，不从目标架构推导完成度。

## 已交付

- NodeBraid-owned Plugin Host、Runtime Service、Activation 与资源释放；
- 结构化错误、Diagnostic Event、Sink 与 Fault Reporter contract；
- Renderer-independent Kernel、同步 Transaction、Canvas View、Query 与 Change Set；
- Kernel、Port、Command、Node Editing、Session、History 与 Renderer Runtime Plugin；
- Selection、Viewport 与 backend-neutral Renderer value contract，以及 `@nodebraid/session-api` 纯几何与 Viewport 辅助函数（`worldToScreen`、`screenToWorld`、`getVisibleWorldRect`、`getNodesBounds`、`zoomViewportAtPoint`、`zoomViewportAtCenter`、`centerViewportOnPoint`、`fitViewportToRect`、`fitViewport`、`createWorldRect`）；
- Backend-neutral Interaction Projection（含 Node Drag、Viewport Pan、Box Selection、Connection Preview、Edge Reconnection 与 `TransientPathOverlayProjection`）及连接反馈值契约；
- Selection、Box Selection、Delete Selection、独立 Duplicate Selection、multi-Node Drag（含 `gridSnapService` 网格吸附）、Pan、Wheel Zoom、Port-aware/node-level Edge Connection、Edge Reconnection（`reconnectEdgeCommand`）、同步 `connectionRule` 与响应式 `connectionFeedbackService`、单次 `nodePlacementService`、`interactionShortcutService`，以及 Activation-scoped 可扩展 Interaction Tool Host（`interactionToolService`，ADR-0097）；
- 通用节点创建与按精确源值保护的 Node/Edge 数据编辑（`createNodeCommand`、`updateNodeDataCommand`、`updateEdgeDataCommand`）；
- Activation-scoped History（`undoCommand`、`redoCommand`、原子 `establishHistoryBaselineCommand`），以及可选 `HistoryConfig`（`maxEntries`、`shouldCoalesce`、`now`）与显式分组/封口 `historyGroupService`；
- 纯内存 `@nodebraid/canvas-fragment`，以及应用拥有 codec/transport 的显式 Clipboard Copy/Cut/Paste Behavior（`copySelectionToClipboardCommand`、`cutSelectionCommand`、`pasteClipboardCommand`）；
- 独立 `@nodebraid/plugin-arrange`：6 向对齐与 2 向等距分布（`planNodeArrangement`、`arrangeNodesCommand`、`arrangePlugin`）及可配置方向键微调（`createArrowNudgePlugin`，支持 `followGridSnap`、`mergeWindowMs` 合并 Undo 与嵌套子孙联动）；
- 参考级 `@nodebraid/renderer-svg`（含与 `viewportCulling` 无关的纯快照离屏 `exportSvgSnapshot` / `exportPngSnapshot` 导出）与零依赖原生 HTML5 `@nodebraid/renderer-canvas2d` 两个官方 Renderer Provider，以及真实 Chromium 中的 SVG / Canvas 2D projection、可读连线（正交/贝塞尔路径、方向箭头、标签、改接手柄）、自定义节点内容、HiDPI、context loss/restore、输入、Hit Test、lifecycle 与跨后端交互对等验证；
- Layout Input/Engine/Proposal contract 与 Runtime Command integration；Dagre、ELK 均接受普通与 Port-qualified Edge 混合的 Node 拓扑，保留端口连接并支持单步 History，无需 Port Plugin；
- Dagre full 与 subset（`subset`、`edgeRouting`）Layout Provider；
- ELK full、incremental、subset、nested、Port-aware（`layered` 算法 `ports: true`）与 Fixed Node Layout Provider；
- 后端无关的 `@nodebraid/preset-basic` Basic Canvas Composition，以及真实 SVG canonical example；
- 公开 `@nodebraid/adapter-react` Runtime Mount 与稳定 Snapshot Hooks，以及真实 Chromium lifecycle 验证；
- 私有 `@nodebraid/examples` React/TanStack Router Examples Application；提供 `/basic-svg`（SVG Renderer）与 `/canvas2d`（Canvas 2D Renderer，复用同一套 Runtime/Plugin/交互组件，仅替换 `RendererFactory`），包含 Dagre `LR`/`TB` 手动整图布局（保留 Selection、Viewport 与原 Port 连接）、网格吸附开关、多节点对齐与分布、缩略图 Minimap、节点标题搜索定位、SVG 独立导出（SVG 路由）、双击内联节点标题编辑、连线标签编辑面板、方向键微调（Arrow/Shift+Arrow）、`localStorage` 草稿保存与恢复及手动 JSON 文件导出/导入，并通过真实 UI + Canvas Chromium 验收；
- 纯 [`@nodebraid/document`](/modules/document) 完整图文本格式与应用 Data Codec、原子 History Baseline；
- 通过 `@nodebraid/core` 聚合的公共 facade。

完整清单见 [全部模块](/modules/)。

## 当前缺口

::: warning 尚无产品级编辑器外壳
当前分支已经交付 Basic Canvas Composition、Duplicate/Delete Selection、显式 Clipboard Copy/Cut/Paste、Port Capability、Port-aware/Node-level Edge Connection 与 Edge Reconnection、网格吸附（`gridSnapService`）、可扩展 Interaction Tool Host（`interactionToolService`）、SVG 与 Canvas 2D 两个官方 Renderer Provider 闭环、React Adapter 与开发者参考 Examples Application，但仍没有 Vue 或其他 framework adapter，也没有产品级编辑器外壳。当前不包含自动/云端 Persistence、跨版本 Clipboard 格式、Port 框选、内置套索工具（自定义工具可通过 `interactionToolService` 与 `TransientPathOverlayProjection` 组合实现）、对象/辅助线对齐吸附，以及核心/渲染器内置的任意 HTML/React 组件节点与画布内文本编辑（Basic SVG 与 Canvas 2D 示例仅在应用层演示双击标题浮层）。
:::

完整 Document 的版本化序列化、Example 手动文件导出/导入与示例级 `localStorage` 草稿已提供；当前没有框架内置自动/云端 Persistence、Collaboration 或远程同步能力。目标架构中出现某个名称，不代表它已经成为公共 package。

带 Port 图的 Layout 中，ELK `layered` 算法已支持将 Port 方位与顺序纳入布局计算（`ports: true`），而 Dagre 仅排列 Node 并保留既有 Port 连接；Renderer 继续拥有 Port Geometry。

## Package 发布状态

本仓库源码声明 `@nodebraid/*` 名称，但这些 package 尚未公开发布。本项目当前不提供 npm 安装命令；请从 [Quick Start](/guide/quick-start) 使用源码 checkout。

首次 npm 发布时，package identity、站点提示和示例必须一起验证并更新。本次更名不执行 package 发布。

## 验证等级

每项能力以当前 public exports、package tests、declaration isolation 与真实 Runtime composition 为证据。仓库总检查覆盖 lint、typecheck、format、Bun tests、真实浏览器 tests、build、Quick Start 与文档生产构建。

站点内容不把 README 计数、链接存在或设计文档当成运行时证明；发现冲突时，以当前实现与测试为准，并单独保留设计意图。

通用节点创建、严格起点 Node/Edge data 编辑（`createNodeCommand`、`updateNodeDataCommand`、`updateEdgeDataCommand`）与单次放置已提供。SVG 自定义内容沿用矩形交互边界，示例拥有应用/取消节点与连线属性表单及内联标题编辑。见 [Node Editing](/modules/plugin-node-editing)。
