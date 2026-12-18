---
title: '@nodebraid/renderer-canvas2d'
description: 将 NodeBraid Canvas 语义投影到原生 HTML5 Canvas 2D 位图表面的零依赖官方 Renderer Provider。
---

# `@nodebraid/renderer-canvas2d`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

`@nodebraid/renderer-canvas2d` 是 `@nodebraid/renderer-api` 的第二个官方 concrete Renderer Provider。它在不引入第三方图形库的前提下，将 Document、Session、Interaction Projection、Hit Test 与标准化浏览器输入投影到原生 HTML5 `<canvas>` 2D 表面，一方面实证检验 `@nodebraid/renderer-api` 对非 DOM 位图后端的通用性，另一方面为数千节点与上万连线的大图场景提供零 DOM 膨胀的高吞吐渲染路径。

## 何时使用

- 你的画布包含数千个 Node 与上万条 Edge，需要避免大规模 SVG DOM 树创建与布局开销；
- 你需要与 [`@nodebraid/renderer-svg`](/modules/renderer-svg) 完全语义对等的第二个官方渲染后端，通过仅替换 `createBasicCanvasPlugin(factory)` 中的 `RendererFactory` 无缝切换；
- 你希望基于原生 `CanvasRenderingContext2D` 编写自定义 Node 渲染回调（`renderNode`），同时保留 NodeBraid 统一的空间索引命中、边路由、叠加层定位与输入规范化。

如果你的产品需要直接操作 SVG DOM 或导出可编辑矢量 SVG，请继续选择 [`@nodebraid/renderer-svg`](/modules/renderer-svg)。

## 提供的能力

- 同步 `createCanvas2dRenderer(config)` Factory，直接满足 `RendererFactory<Canvas2dRendererConfig>`；
- 严格容器所有权：接收应用容器 `HTMLElement`（拒绝 `HTMLCanvasElement`），仅创建与管理单个自有 `<canvas data-nodebraid-renderer-canvas2d-root>` 子节点，不修改外部兄弟元素；
- HiDPI 物理表面管理：同步物理像素缓冲区（`Math.round(cssWidth * dpr)` × `Math.round(cssHeight * dpr)`）与应用 `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`，支持 `devicePixelRatio` / `maxDevicePixelRatio` 与 `ResizeObserver`，对外所有 `ScreenPoint`、`ScreenRect` 与 `targetSize` 始终使用逻辑 CSS 像素；
- 可选 `requestAnimationFrame` 帧合批（`frameBatching`，默认 `true`）：高频更新自动合批绘制，而 `hitTest()`、`getProjectionSnapshot()` 与 `resolveOverlayGeometry()` 始终同步读取最新已接受状态；
- 基于 [`@nodebraid/spatial-index`](/modules/spatial-index) 的视口裁剪绘制（可配置 CSS pixel `overscan`，默认 `120`）与高速空间命中；
- 基于 [`@nodebraid/edge-routing`](/modules/edge-routing) 的完整路由连线（`straight`、`orthogonal`、`bezier`、`orthogonal-avoid`、自环、折点、平行分道、箭头与标签）；
- 完整 4 方位 Port、节点级 Connection Anchor、选中边改接手柄与全部 `InteractionProjection` 变体（`node-drag`、`viewport-pan`、`connection-preview`、`edge-reconnection`、`box-selection`、`transient-overlay`）；
- Node 局部坐标系下的同步 `renderNode` 绘制钩子，每次调用经 `ctx.save()` / `ctx.restore()` 隔离，关闭 `frameBatching` 时异常触发原子回滚；
- 非致命 `contextlost` / `contextrestored` 恢复：自动调用 `event.preventDefault()`、通知可选 `onContextLost` / `onContextRestored`、丢失期间继续接受状态更新，并在恢复后立即按最新状态重绘；
- Provider-specific 的 `Canvas2dRendererError`（domain 为 `'renderer.canvas2d'`）与完整 `RendererError` 结构化契约。

## 依赖与组合

该 package 仅依赖 NodeBraid 内部值与协议契约（`@nodebraid/diagnostics`、`@nodebraid/edge-routing`、`@nodebraid/interaction-api`、`@nodebraid/kernel`、`@nodebraid/port-api`、`@nodebraid/renderer-api`、`@nodebraid/session-api`、`@nodebraid/spatial-index`），零第三方运行依赖；不依赖 Plugin Host、React Adapter 或 `@nodebraid/core`。

应用可以直接使用 `createCanvas2dRenderer`，也可以通过 [`@nodebraid/plugin-renderer`](/modules/plugin-renderer) 或 [`@nodebraid/preset-basic`](/modules/preset-basic) 接入 Canvas Runtime。NodeBraid 不会默认选择该 Provider，`@nodebraid/core` 也不会重导出它。

## 公共入口

```ts
import {
  createCanvas2dRenderer,
  Canvas2dRendererError,
  type Canvas2dContextRecoveryEvent,
  type Canvas2dDomEventPolicy,
  type Canvas2dEdgeConfig,
  type Canvas2dEdgePath,
  type Canvas2dEdgePresentation,
  type Canvas2dInputPolicies,
  type Canvas2dNodeRenderContext,
  type Canvas2dNodeRenderer,
  type Canvas2dRendererConfig,
  type Canvas2dRendererErrorCode,
} from '@nodebraid/renderer-canvas2d';

const target = document.querySelector<HTMLElement>('#canvas');
if (!target) throw new Error('Missing canvas container.');

const renderer = createCanvas2dRenderer({
  target,
  frameBatching: true,
  maxDevicePixelRatio: 2,
  overscan: 120,
  inputPolicies: {
    wheel: { preventDefault: true },
  },
});

try {
  // 通过 Renderer contract 交付 Document、Session 与 Interaction projection。
} finally {
  await renderer.dispose();
}
```

## 生命周期与错误语义

- `createCanvas2dRenderer(config)` 对配置对象及子字段执行单次读取与严格未知字段检查；非法配置抛出 `Canvas2dRendererError('INVALID_CONFIG')`，非容器元素或不可见容器抛出 `Canvas2dRendererError('INVALID_TARGET')`，重复挂载同一容器抛出 `Canvas2dRendererError('TARGET_OCCUPIED')`；
- `dispose()` 终态且幂等：立即取消挂起的 `requestAnimationFrame`、释放指针捕获、移除全部 DOM 与上下文监听器、断开 `ResizeObserver`、移除自有 `<canvas>`，并恢复调用方容器的 `tabindex` 与内联 `cursor`；
- 在 Examples Application 中可以通过 `/canvas2d` 路由体验与 `/basic-svg` 共享同一套 Runtime 与插件的完整 Canvas 2D 画布。

## 验证依据

- 单元测试验证公开类型契约、`RendererFactory` 兼容性、错误域/错误码与单次配置读取；
- 声明隔离检查验证公共 `.d.ts` 不泄漏 `SVGElement`、`PointerEvent` 或第三方库类型；
- 真实 Chromium 浏览器套件验证：目标所有权与幂等释放、CDP HiDPI（`devicePixelRatio >= 2`）物理缓冲区与逻辑坐标对齐、`ResizeObserver` 同步、`frameBatching` rAF 合批与同步查询、`renderNode` 状态隔离与原子回滚、`contextlost`/`contextrestored` 非致命恢复、5,000 节点 / 10,000 连线场景对比基准，以及与 `@nodebraid/renderer-svg` 仅替换 `RendererFactory` 的跨后端完整交互对等测试。
