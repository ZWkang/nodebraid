---
title: '@nodebraid/renderer-api'
description: NodeBraid-owned、backend-neutral 的 Renderer Provider contract。
---

# `@nodebraid/renderer-api`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

不同渲染后端拥有不同 Target、场景对象和原生事件。`@nodebraid/renderer-api` 定义一条最小 NodeBraid seam：Provider 接收 Document 与 Session 的 Canvas 语义投影，输出标准化 Renderer Input 与 Hit Result，而不会把 DOM、Canvas Context、Konva/Pixi 对象或第二条状态写入路径扩散给调用方。

该 package 是 contract，不是渲染实现。

## 何时使用

- 你要实现 SVG、Canvas2D、WebGL、Headless 或其他 Renderer Provider；
- 你需要声明 Provider-specific、强类型的 Factory config 与 Target；
- 你要实现连续 revision 更新、Session projection、输入标准化和 Hit Test；
- 你要与 `@nodebraid/plugin-renderer` 组合，而不让 Provider 依赖 Plugin Host。

普通应用只在选择或实现 Provider 时直接接触该 seam。仅使用这个 package 不会创建可见画布。

## 提供的能力

- `CanvasRenderer`：Document/Session/Interaction 投影、可选 `updateDecorations?(snapshot)` 非持久化运行态装饰通道、只读 `getProjectionSnapshot()` / `subscribeProjection()` / `resolveOverlayGeometry()`、Input subscription、Hit Test、Pointer Capture、Focus 与 terminal dispose；
- `NodeDecoration`、`EdgeDecoration`、`WorldDecoration`（`'cursor' | 'badge'`）、`DecorationLayerInput`、`DecorationLayerSnapshot` 与 `DecorationSnapshot`：与 Document、History、Session 及 `InteractionProjection` 完全解耦的不可变运行态装饰值契约；
- `RendererProjectionSnapshot`、`ScreenRect`、`OverlayAnchorTarget` 与 `OverlayGeometry`：基于 Effective Renderer State 的引用稳定视口/尺寸投影与 `node` / `edge-label` / `port` 浮层几何值契约；
- `RendererFactory<Config>`：用 Provider-specific immutable config 创建一份 Renderer Instance；
- `RendererDocumentUpdate`：`reset` 完整建立 Baseline，`commit` 交付一个完整 Canvas Commit；
- `RendererInput`：`PointerInput`、`PointerLeaveInput`、`DoubleClickInput`、`ContextMenuInput`、`WheelInput`、`KeyboardInput` 与 `FocusInput` discriminated union；
- `InputDisposition`：独立控制 listener 可在行为入队前同步请求阻止当前输入的后端默认动作，而不接触 native Event；
- `ScreenPoint`（从 `@nodebraid/session-api` 原位重导出）、`InputModifiers`、`PointerButton` 与 `PointerType`；
- `HitResult`：Canvas、Node、Edge、Port、node-level Connection Anchor、Edge Endpoint、Edge Waypoint（`type: 'edge-waypoint'`，`edgeId`、`index`）或四角 Resize Handle（`type: 'resize-handle'`，`handle: ResizeHandle`）语义目标与 World Point；
- `RendererError`：Provider contract failure 的稳定错误身份。

Document update 调用返回时，Renderer 的逻辑状态必须已经接受更新，使后续 Hit Test 能观察新状态；实际像素绘制仍可由 Provider 批处理。

## 依赖与组合

该 package 依赖 `@nodebraid/kernel` 的 Canvas View/Commit 与实体 identity、`@nodebraid/session-api` 的共享 Session Snapshot、`@nodebraid/interaction-api` 的 Projection 值、`@nodebraid/port-api` 的 Port Snapshot，以及 `@nodebraid/diagnostics` 的结构化错误。它不依赖 Runtime、Plugin Host、具体后端、框架或 `@nodebraid/core`。

Provider package 应只依赖本 contract，自行导出具名 Factory 与具体 Config。当前 [`@nodebraid/renderer-svg`](/modules/renderer-svg) 与 [`@nodebraid/renderer-canvas2d`](/modules/renderer-canvas2d) 都是这条边界的官方实现；应用可再通过 [`@nodebraid/plugin-renderer`](/modules/plugin-renderer) 把 Factory 接入 Runtime。

## 公共入口

```ts
import {
  RendererError,
  type CanvasRenderer,
  type ContextMenuInput,
  type DecorationLayerInput,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type DoubleClickInput,
  type EdgeDecoration,
  type FocusInput,
  type HitResult,
  type InputDisposition,
  type InputModifiers,
  type KeyboardInput,
  type NodeDecoration,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type PointerButton,
  type PointerInput,
  type PointerLeaveInput,
  type PointerType,
  type RendererCursor,
  type RendererDocumentUpdate,
  type RendererErrorCode,
  type RendererFactory,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type RendererProjectionSnapshot,
  type ResizeHandle,
  type ScreenPoint,
  type ScreenRect,
  type WheelInput,
  type WorldDecoration,
  type WorldDecorationKind,
} from '@nodebraid/renderer-api';
```

这些 contract 也由 `@nodebraid/core` 重导出；concrete Provider 不会被 core 隐式带入。

## 生命周期与错误语义

一份 Renderer Instance 在 Factory 创建时绑定一个固定 Target。Target 放在 Provider Config 中，公共 interface 不提供 universal mount。切换 Target 或 Provider，需要释放旧实例并创建新实例。

Provider 必须把 `reset` 视为完整 Baseline；后续 `commit.before` revision 必须与已接受 Baseline 连续，并在完整验证后一次性接受。重复、stale、跳号或内部证据不一致的 Commit 不能被忽略或部分应用。

Renderer Input Subscription 先同步运行 Disposition 控制 listener，再把行为 Input 放入 FIFO 广度优先队列。这个两阶段 seam 让重入原生事件在自己的 handler 返回前决定默认动作，同时保持所有行为 listener 先观察 N 再观察 N+1。任一有效 prevent Disposition 成为最终结果，listener 错误或 malformed disposition 不会吞掉它；Provider 先应用结果再暴露错误。`dispose()` 是 terminal、异步且幂等的；开始释放后，更新、命中和新增订阅应以 `RENDERER_DISPOSED` 显式失败。

| Code                             | 适用失败                                      |
| -------------------------------- | --------------------------------------------- |
| `INVALID_DOCUMENT_UPDATE`        | reset/commit 结构或 revision evidence 无效    |
| `DOCUMENT_OUT_OF_SYNC`           | Commit 与当前 Renderer Baseline 不连续        |
| `INVALID_SESSION_SNAPSHOT`       | Session 值无效或无法由当前 Document 解析      |
| `INVALID_SCREEN_POINT`           | Hit Test 输入坐标无效                         |
| `INVALID_OVERLAY_TARGET`         | Overlay Anchor Target 结构或标识无效          |
| `INVALID_PROJECTION_SUBSCRIBER`  | Projection listener 无效                      |
| `INVALID_INPUT_SUBSCRIBER`       | Input listener 无效                           |
| `INVALID_INPUT_DISPOSITION`      | listener 返回的 Input Disposition 无效        |
| `INVALID_POINTER`                | Pointer capture/release 请求无效              |
| `INVALID_INTERACTION_PROJECTION` | Interaction Projection 结构无效               |
| `INTERACTION_OUT_OF_SYNC`        | Projection 的 Document/Viewport evidence 失效 |
| `INVALID_DECORATION_SNAPSHOT`    | Decoration Snapshot 结构、层标识或实体项无效  |
| `INVALID_CURSOR`                 | `setCursor()` 传入的 `RendererCursor` 值无效  |
| `RENDERER_DISPOSED`              | Renderer Instance 已开始终态释放              |

这些约束由 concrete Provider 实现。结构校验必须发生在修改 Baseline 或逻辑状态之前；Provider Factory、后端投影和 dispose 的原始失败保留身份。

## 限制与非目标

- 当前官方交付 SVG（`@nodebraid/renderer-svg`）与原生 HTML5 Canvas 2D（`@nodebraid/renderer-canvas2d`）两个 Provider，不包含默认选择策略；
- 不提供默认 Provider、Factory Registry、通用 Config schema 或配置合并；
- 不定义 DOM、SVG、Canvas、WebGL 或 framework 类型；
- 不暴露 Document/Session 写权、Command execution 或 native event；Interaction update 只接受瞬态语义 Projection；
- 不包含 text input、IME、clipboard、pressure、tilt、coalesced event 或时间戳；
- 不定义 renderer scene、z-order、Handle、动画和业务 Node 外观。

## 验证依据

package 类型测试锁定 Factory config、Document/Session update 类型、无 universal mount 与无后端类型泄漏；运行测试锁定标准化 Input 值和 `RendererError` 的 domain/code/details。accepted Renderer ADR 进一步定义连续 Commit、Target ownership、输入顺序和 disposal contract；SVG 与 Canvas 2D 两个 Provider 的真实 Chromium 测试与跨后端对等套件证明该 contract 已被多后端完整消费。
