---
title: '@nodebraid/session-api'
description: Renderer-independent 的 Selection、Viewport、Session Snapshot 值契约与纯几何/Viewport 辅助函数。
---

# `@nodebraid/session-api`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

`@nodebraid/session-api` 定义 Session 的不可变值形状，以及遵循 ADR-0018 逻辑屏幕单位和 ADR-0027 节点世界坐标语义的纯几何与 Viewport 算法，让应用、Runtime Plugin 与 Renderer contract 共享同一种语义，而不把 Plugin Host 或 mutation 能力带进底层 API。

::: info 当前状态
已实现。该 package 提供不可变值契约与纯几何/Viewport 辅助函数，不创建 Session、不向 `SessionService` 注入 `targetSize`，也不拥有任何 Runtime 生命周期。
:::

## 解决什么问题

Renderer 和应用需要读取 Selection/Viewport 并执行世界/屏幕坐标换算、缩放居中、适应画布（Fit View）、节点定位与缩略图投影，但不应该因此依赖 Session Service、Plugin Host 或在应用代码里重复维护坐标数学。`@nodebraid/session-api` 提供各方共同依赖的最小不可变值契约与纯计算辅助函数。

## 适用场景

- 编写 Renderer Provider、序列化 adapter 或纯函数，描述当前 Session Snapshot。
- 在应用或渲染器中执行 `worldToScreen` / `screenToWorld`、可见世界矩形、节点包围盒、锚点缩放、居中定位与 Fit View 计算。
- 让 Runtime、Interaction 与 Renderer package 共享同一 `Viewport`、`WorldRect` 和 `ScreenPoint` 类型来源。
- 为框架 adapter 建立只读外部 Store snapshot 类型。

## 它提供什么

类型契约：

| 类型                      | 语义                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `SelectionSnapshot`       | 当前选中的 NodeId 与 EdgeId 集合；数组顺序只用于确定性观察，不表达主选项或选择顺序 |
| `Viewport`                | `{ x, y, zoom }` 逻辑视图变换；浏览器 Provider 将 x/y 解释为 CSS pixel             |
| `SessionSnapshot`         | 由一份 Selection Snapshot 与一份 Viewport 组成的不可变本地视图状态                 |
| `ScreenPoint`             | 逻辑屏幕坐标 `{ x, y }`，不含设备像素或 backing store 缩放                         |
| `WorldRect`               | 方向无关的世界坐标矩形 `{ x, y, width, height }`                                   |
| `ZoomLimits`              | 可选缩放上下限 `{ minZoom?: number; maxZoom?: number }`，由调用方传入              |
| `ViewportTranslateExtent` | 逻辑屏幕平移边界 `{ minX, minY, maxX, maxY }`（约束 `Viewport.x` 与 `Viewport.y`） |
| `ViewportConstraints`     | 组合可选 `zoomLimits?: ZoomLimits` 与 `translateExtent?: ViewportTranslateExtent`  |
| `FitViewportOptions`      | `ZoomLimits & { padding?: number }`，`padding` 默认为 `0`                          |

纯几何与 Viewport 函数（均返回冻结对象并对 `-0` 归一化为 `0`）：

- `clampViewport(viewport, constraints?)`：按 `ViewportConstraints`（`zoomLimits` 与 `translateExtent`）校验并钳制 `Viewport`；
- `createWorldRect(start, end)`：由两个世界坐标点构造方向无关的 `WorldRect`；
- `worldToScreen(point, viewport)` / `screenToWorld(point, viewport)`：按 ADR-0018 公式 `screen = world * zoom + offset` 互转；
- `getVisibleWorldRect(viewport, targetSize)`：计算当前逻辑目标尺寸在世界坐标中的可见矩形；
- `getNodesBounds(nodes)`：按 ADR-0027 左上角世界坐标与可选尺寸计算节点包围盒，空数组返回 `null`；
- `zoomViewportAtPoint(viewport, anchor, factor, limits?)` / `zoomViewportAtCenter(viewport, targetSize, factor, limits?)`：保持锚点世界坐标不变执行缩放；
- `centerViewportOnPoint(viewport, point, targetSize)`：保留当前缩放倍率并将目标世界坐标居中；
- `fitViewportToRect(rect, targetSize, options?)` / `fitViewport(nodes, targetSize, options?)`：按可选 `padding` 与 `ZoomLimits` 居中适应矩形或节点集合；空节点集合返回 `null`，零尺寸矩形按 `maxZoom ?? 1`（受 `minZoom` 约束）安全居中。

## 依赖与组合

该 package 只依赖 `@nodebraid/kernel` 的类型（`NodeId`、`EdgeId`、`Point`、`Size`、`CanvasNode`），不依赖 `@nodebraid/plugin-kernel`、`@nodebraid/runtime-cordis` 或 `@nodebraid/core`。

- [`@nodebraid/plugin-session`](/modules/plugin-session) 使用这些类型提供 mutation、验证、订阅与 Activation 生命周期。
- [`@nodebraid/interaction-api`](/modules/interaction-api) 原位重导出 `WorldRect` 与 `createWorldRect`。
- [`@nodebraid/renderer-api`](/modules/renderer-api) 使用同一 `SessionSnapshot` 并原位重导出 `ScreenPoint`。
- [`@nodebraid/core`](/modules/core) 无冲突重导出上述全部类型与函数。

## 公共入口

```ts
import { fitViewport, screenToWorld, worldToScreen, type SessionSnapshot } from '@nodebraid/session-api';

const snapshot: SessionSnapshot = {
  selection: { nodeIds: [], edgeIds: [] },
  viewport: { x: 0, y: 0, zoom: 1 },
};

const screen = worldToScreen({ x: 100, y: 50 }, snapshot.viewport);
const world = screenToWorld(screen, snapshot.viewport);
const fitted = fitViewport([], { width: 800, height: 600 });
```

值类型接口本身不会自动冻结或验证手工拼装的对象；上述纯函数在入口显式校验有限数值、正值约束与范围约束，并在不合法输入（非有限数、`zoom <= 0`、`factor <= 0`、`targetSize <= 0`、`padding < 0`、`padding * 2 >= targetSize`、`minZoom <= 0`、`maxZoom <= 0` 或 `minZoom > maxZoom`）时抛出 `RangeError`。

## 状态与生命周期语义

- `SessionSnapshot` 不携带 Document revision，也没有 mutation method。
- Selection 的 Node/Edge 数组表达成员集合；确定排序、去重、存在性校验和不可变冻结由 Session 实现负责。
- Viewport 遵循 `screen = world × zoom + offset`；不在 `session-api` 中硬编码产品级缩放范围或默认边距（`padding` 默认为 `0`）。
- 值契约与纯函数自身没有 Activation、Service handle、订阅、清理或重新激活语义。
- 官方 `plugin-session` 产生的 Snapshot 在逻辑值未变化时保持根引用稳定，便于外部 Store adapter 做引用比较；这个行为来自 Runtime Plugin，而不是类型定义本身。

## 限制与非目标

- 不导出 `sessionPlugin`、`sessionService`、setter、subscriber 或结构性错误，也不向 `SessionService` 注入 `targetSize`。
- 不验证 Selection 是否引用当前 Canvas View。
- 不定义主选项、选择先后、hover、focus、preselection、drag state 或工具状态。
- 不硬编码产品级缩放上下限或默认边距，也不接触 `devicePixelRatio` 或 Renderer backing store。
- Session Snapshot 不是 Document Snapshot、Renderer Snapshot 或可持久化用户会话。

## 验证依据

- [公共导出](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/src/index.ts)导出 Session 值类型与纯几何/Viewport 辅助函数。
- [值契约源码](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/src/contracts.ts)与[几何实现](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/src/geometry.ts)固定逻辑屏幕单位、左上角世界坐标、`-0` 归一化与 `RangeError` 校验边界。
- [package 行为测试](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/tests/geometry.test.ts)覆盖坐标互转、节点包围盒、锚点缩放、居中与 Fit View 边界条件，不启动 Runtime。
- ADR-0035 决定在 Runtime Plugin 之外拥有 Session 值契约，ADR-0017、ADR-0018 与 ADR-0027 分别固定 Selection、Viewport 与 Node 位置语义。
