---
title: '@nodebraid/interaction-api'
description: Backend-neutral Interaction Projection 与连接反馈纯值契约。
---

# `@nodebraid/interaction-api`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

瞬态 Drag、Resize、Pan、框选、连线/改接与自定义工具路径覆盖需要进入 Renderer，连接反馈也需要稳定的只读快照，但不应把 Runtime 状态机、DOM Event 或具体后端对象写进 Renderer API。该 package 只拥有 NodeBraid 的不可变 Projection 与连接反馈值，让 Interaction 行为与 Renderer Provider 通过一条稳定值 seam 对接。

## 提供的能力

- `InteractionProjection`：由 8 个变体组成的 discriminated union：`node-drag | node-resize | viewport-pan | connection-preview | edge-reconnection | edge-waypoint-drag | box-selection | transient-overlay`；
- `NodeDragInteractionProjection` 与 `NodeDragProjectionNode`：规范 Node ID、base position 与绝对 candidate position；
- `NodeResizeInteractionProjection`（`type: 'node-resize'`）：记录单节点交互缩放的 `nodeId`、`basePosition`、`baseSize`、`position` 与 `size`；
- `ViewportPanInteractionProjection`：base Viewport 与绝对 candidate Viewport；
- `WorldRect`、`createWorldRect` 与 `BoxSelectionInteractionProjection`：方向无关的 World-space 框选矩形（`WorldRect` 与 `createWorldRect` 从 `@nodebraid/session-api` 原位重导出，保留水平或垂直零面积语义）；
- `ConnectionAnchorRole`（`'source' | 'target'`）与 `ConnectionAnchorIdentity`（扩展 `@nodebraid/port-api` 的 `ConnectionTargetReference`，附带 role）；
- `ConnectionPreviewInteractionProjection`（`type: 'connection-preview'`）与 `ConnectionPreviewTarget`（`none | valid | invalid`，`invalid` 携带可选 `ConnectionFeedbackReason`）；
- `EdgeReconnectionInteractionProjection`（`type: 'edge-reconnection'`）：记录 `edgeId`、移动的 `endpoint`、`fixedAnchor`、`pointerWorldPoint` 与候选 `target`；
- `EdgeWaypointDragInteractionProjection`（`type: 'edge-waypoint-drag'`）：记录选中边折点交互编辑的 `edgeId`、`baseWaypoints` 与候选 `waypoints`；
- `TransientPathOverlayProjection`（`type: 'transient-overlay'`）与 `TransientOverlayPath`（`{ points, closed?, kind }`）：供自定义工具（如套索选择）表达受控语义路径覆盖，不泄漏通用绘图指令（ADR-0097）；
- `ConnectionFeedbackReason`（`{ origin: 'structure' | 'rule'; code; message }`）、`ConnectionFeedbackTarget` 与 `ConnectionFeedbackSnapshot`（`idle | preview | rejected`，改接时可携带 `edgeId` 与 `endpoint`）。

```ts
import type { InteractionProjection } from '@nodebraid/interaction-api';

const preview: InteractionProjection = {
  type: 'viewport-pan',
  baseViewport: { x: 0, y: 0, zoom: 1 },
  viewport: { x: 24, y: 12, zoom: 1 },
};
```

## 依赖与边界

Package 只依赖 `@nodebraid/kernel` 的 `EdgeId`/`NodeId`/`Point`/`Size`、`@nodebraid/port-api` 的 `ConnectionTargetReference` 与 `@nodebraid/session-api` 的 `Viewport`/`WorldRect`/`createWorldRect`。它不依赖 Renderer、Runtime、Plugin Host、DOM、具体 Provider 或 `@nodebraid/core`，也不拥有 Active Gesture、Command、Selection、网格吸附状态、Tool Host 切换或 lifecycle。

`@nodebraid/renderer-api` 消费这些值作为 Provider update contract，`@nodebraid/plugin-interaction` 创建它们，`@nodebraid/plugin-renderer` 中介唯一写入者。

## 限制与验证

当前契约覆盖 Node Drag、Node Resize、Edge Waypoint Drag、Viewport Pan、Box Selection、带可选 `portId` 的 Connection Preview 与 Edge Reconnection、受控 `TransientPathOverlayProjection` 以及 `ConnectionFeedbackSnapshot`。本 package 作为纯值契约不拥有 Port Runtime 注册、网格吸附策略、Interaction Tool Host 注册/切换、hover 或任意后端 handle——上述 Runtime 能力分别由 `@nodebraid/plugin-port` 与 `@nodebraid/plugin-interaction` 拥有；类型/声明检查拒绝 Renderer、DOM 与具体 Provider 泄漏。
