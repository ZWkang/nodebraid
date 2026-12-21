---
title: Roadmap
description: 与当前能力严格分离的 NodeBraid 后续方向。
---

# Roadmap

Roadmap 记录尚未交付的方向，不承诺日期、package 名或最终 API。任何方向只有在进入当前实现、公共导出和验证门禁后，才会出现在 [当前状态](/status) 与 [全部模块](/modules/) 中。

## 发布身份

在面向外部应用发布 package 前，需要迁移到本项目拥有的 npm scope，并同步更新 manifests、依赖、文档与 release workflow。这是公开安装体验的前置条件，但不在当前文档站实现范围内。

## Renderer 生态

SVG（`@nodebraid/renderer-svg`）与原生 HTML5 Canvas 2D（`@nodebraid/renderer-canvas2d`）两个官方 Renderer Provider 已经通过真实 Target、Document/Session 同步、输入、Hit Test、lifecycle 与跨后端对等验证。后续 WebGL、Konva、Pixi 或其他 Provider 仍应通过同一个 contract 独立交付，而不是在核心中增加默认 Renderer 或动态 Registry。

## Interaction 扩展与框架接入

Duplicate Selection 与显式 Clipboard Copy/Cut/Paste 已经通过独立 Behavior/Shortcut Plugin 交付，并共用纯内存 Canvas Fragment；选择、Box Selection、Delete Selection、多 Node 拖动（含 `gridSnapService` 网格吸附）、Pan、Wheel Zoom（含 `wheelMode: 'pan-and-pinch'` 与可选 `touchGestures`）、Port Capability、Port-aware/Node-level Edge Connection、Edge Reconnection（`reconnectEdgeCommand`）、同步 `connectionRule` 与 `connectionFeedbackService`、单次 `nodePlacementService`、`interactionShortcutService`，以及 Activation-scoped 可扩展 Interaction Tool Host（`interactionToolService`，ADR-0097）与 `TransientPathOverlayProjection` 也已交付。此外，History 栈深度上限（`maxEntries`）/提交合并/`historyGroupService`、Node/Edge 严格起点数据编辑（`updateEdgeDataCommand`）与 `@nodebraid/session-api` 纯几何/Viewport 辅助函数均已合入。

公开 React Adapter 已交付 Runtime Mount 与稳定 Snapshot projection；Vue 或其他 framework adapter 仍需按各自框架惯例独立设计，并保持在 Runtime 与 UI 框架之间，不取得第二份 Document authority。自动/云端 Persistence、跨版本 Clipboard format、Port 框选、基于 Tool Host 的内置套索或领域工具包、对象/辅助线对齐吸附以及核心/渲染器内置文本编辑与组件节点仍需独立设计。

## Composition 与示例

后端无关的 Basic Canvas Composition、React Adapter 与私有 Examples Application 已经交付，并通过 Chromium 验证真实 Router 页面、React mount/unmount/remount、Selection、Box Selection、trusted Ctrl/Cmd+C / Ctrl/Cmd+X / Ctrl/Cmd+V Clipboard、Ctrl/Cmd+D Duplicate、Delete、Move、网格吸附、多节点对齐分布、方向键微调、Connection 与 Edge Reconnection、Dagre `LR`/`TB` 手动布局、History、Viewport 控制、缩略图 Minimap、节点搜索定位、内联标题与连线标签编辑、JSON/SVG 导出、`localStorage` 草稿恢复与 Runtime Reset。后续 framework adapter 或产品示例仍保持显式应用层能力；Plugin Host 不会隐式安装 preset，preset 也不会选择默认 Renderer。

## 更后面的探索

自动/云端 Persistence、Collaboration、远程同步和更多 Layout/Renderer Provider 都需要独立场景、契约与验证（`@nodebraid/document` 已提供显式 `migrations` 跨版本文件格式迁移机制，而在线协作与云端存储仍不在当前范围内）。它们目前是探索方向，不是已承诺模块。
