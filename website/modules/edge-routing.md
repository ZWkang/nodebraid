---
title: '@nodebraid/edge-routing'
description: 零依赖、渲染器无关的确定性自动边路由、折点约束、自环路径与共享命中几何引擎。
---

# `@nodebraid/edge-routing`

`@nodebraid/edge-routing` 是一个零运行时依赖、零 DOM 依赖且无副作用的纯算法 package，同时通过 [`@nodebraid/core`](/modules/core) 重导出。它为任意渲染后端（SVG、Canvas 2D、WebGL 等）提供确定性的边路由与命中距离计算。

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

复杂流程图中仅靠直线或固定曲线容易与节点重叠，也无法表达自环边与用户手调折点。`@nodebraid/edge-routing` 将路径计算与几何命中统一沉淀到纯函数层：

- 支持 `'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid'` 四种路由策略；
- 支持端口出射法向（`sourceNormal` / `targetNormal`）、折点约束路径（`waypoints`）、平行分道（`parallel`）与自环路径（`isSelfLoop`）；
- 统一输出不可变的 `segments`、`arrow`、`sourceHandle`、`targetHandle`、`labelPoint` 与 `bounds`，供渲染与命中测试共享同一几何事实源；
- 提供 `distanceToEdgeRoute()` 精确点到路径/箭头距离计算，以及纯字符串格式化辅助函数 `formatEdgeRouteSvgPath()`、`formatEdgeRouteArrowSvgPath()`。

## 公共入口

| 类别 | 公共入口                                                                                                                                                                                               |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 路由 | `routeEdge`、`EdgeRoutingStrategy`、`EdgeRouteInput`、`EdgeRouteResult`、`EdgeRouteSegment`、`EdgeRouteLineSegment`、`EdgeRouteCubicSegment`                                                           |
| 几何 | `distanceToEdgeRoute`、`formatEdgeRouteSvgPath`、`formatEdgeRouteArrowSvgPath`、`EdgeRoutePoint`、`EdgeRouteNormal`、`EdgeRouteBounds`、`EdgeRouteObstacle`、`EdgeRouteArrow`、`EdgeRouteParallelLane` |
| 错误 | `EdgeRoutingError`、`EdgeRoutingErrorCode`                                                                                                                                                             |

## 依赖与边界

- 不依赖 Runtime、Plugin Host、DOM 或任何渲染后端。
- 纯函数且完全确定：相同输入始终产出相同几何，不依赖随机数或全局状态。
- 非法输入抛出 `EdgeRoutingError('INVALID_ROUTE_INPUT')`，非有限计算结果抛出 `EdgeRoutingError('NON_FINITE_ROUTE')`。
