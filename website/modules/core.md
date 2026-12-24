---
title: '@nodebraid/core'
description: NodeBraid 当前已交付公共能力的统一 facade。
---

# `@nodebraid/core`

`@nodebraid/core` 是普通 NodeBraid 应用的首选公共入口。它把已经交付的值契约、Plugin Host、Runtime Plugin、Basic Canvas Composition 与通用 Layout contract 汇总到一个 facade，同时保留各窄 package 的原始类型和行为。

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

应用不应为了创建一个 Canvas Runtime 而先记住整张 package 依赖图。`@nodebraid/core` 提供一个稳定入口，让应用可以在同一模块中取得 Basic Canvas Composition、Kernel、Document、Port、Session、Command、Node Editing、History、Interaction、Duplicate Selection、Clipboard、Layout、Renderer contract、Diagnostics 与 Plugin Host API。

它是 facade，不是另一个 Runtime：重导出的值、类型、错误和生命周期实现仍由各自的窄 package 拥有。

## 何时使用

- 编写 NodeBraid 应用或产品集成，并需要组合多项官方能力。
- 跑通从 Plugin Host 到 Kernel Transaction 的最小链路。
- 希望先使用统一入口，等依赖边界明确后再按需改为窄 package import。

如果正在编写 NodeBraid 内部 package，或只需要一条非常窄的底层契约，应直接依赖对应 package，避免下层模块反向依赖公共 facade。

## 提供能力

`@nodebraid/core` 当前重导出：

- `@nodebraid/diagnostics` 的结构化错误与 Diagnostic Event 契约；
- `@nodebraid/spatial-index` 的零依赖增量 AABB 空间索引与 `WorldBounds` 契约；
- `@nodebraid/edge-routing` 的零依赖、渲染器无关自动边路由（`straight` / `orthogonal` / `orthogonal-avoid` / `bezier`）与命中距离几何引擎；
- `@nodebraid/kernel` 的纯图模型、Transaction、Canvas View、Canvas Query 与 Change Set；
- `@nodebraid/document` 的完整图文本与应用 Data Codec；
- `@nodebraid/canvas-fragment` 的纯内存 selected-Node 子图值；
- `@nodebraid/session-api` 的不可变 Session 值与纯几何/Viewport 辅助函数；
- `@nodebraid/renderer-api` 的后端中立 Renderer contract；
- `@nodebraid/interaction-api` 的后端中立 Interaction Projection 与连接反馈值；
- `@nodebraid/port-api` 的 Port 定义/Snapshot 值与 `@nodebraid/plugin-port` Runtime；
- `@nodebraid/validation-api` 的图级校验值契约与 `@nodebraid/plugin-validation` Runtime；
- `@nodebraid/runtime-cordis` 的 NodeBraid-owned Plugin Host API；
- Kernel、Port、Validation、Command、Node Editing（含 Node/Edge data 编辑）、Node Grouping、Session、Renderer、Interaction（含改接、连接规则与反馈、单次放置、快捷键、网格吸附与可扩展 Tool Host）、Duplicate Selection、Clipboard、Arrange（6 向对齐、2 向等距分布与方向键微调）与 History（含栈上限、提交合并与 `historyGroupService`）Runtime Plugin；
- `@nodebraid/renderer-svg` 的离屏快照导出 API（`exportSvgSnapshot`、`exportPngSnapshot`、`SvgRendererError` 及导出与样式配置类型）；
- `@nodebraid/preset-basic` 的后端中立 Basic Canvas Composition；
- 通用 Layout API 与 Layout Runtime Plugin。

具体 Layout Provider 保持独立：`dagreLayoutEngine` 和 `elkLayoutEngine` 不在 facade 中。具体 Renderer Provider 工厂（`createSvgRenderer` 与 `@nodebraid/renderer-canvas2d` 的 `createCanvas2dRenderer`）同样不由 core 选择或重导出。

## 依赖与组合

```text
Application
    │
    ▼
@nodebraid/core (facade)
    ├── Diagnostics / Kernel / Document / Fragment / Port / Session / Interaction / Renderer contracts
    ├── Plugin Host
    ├── official Runtime Plugins
    ├── Basic Canvas Composition
    └── generic Layout contracts and integration
```

从 core import 不会创建全局状态，也不会安装任何默认 Plugin。应用仍要创建自己的 Plugin Host，可以显式安装 Basic Canvas Composition 或逐项安装所需能力；Provider 选择始终由应用负责。

高级消费者可以绕过 facade，直接依赖 `@nodebraid/kernel`、`@nodebraid/runtime-cordis` 或其他窄 package。两种入口共享同一份实现，不形成两套运行时。

## 公共入口

Package 只有一个公开子路径：`@nodebraid/core`。代表性的公共入口包括：

| 能力         | 代表入口                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Plugin Host  | `createPluginHost`、`definePlugin`、`defineService`                                                                                                                                                                                                                                                                                                                                              |
| Kernel       | `createCanvasKernel`、`kernelPlugin`、`kernelService`、`nodeId`、`edgeId`、`canvasNodesEqual`、`canvasEdgesEqual`、`getNodeParent`、`getNodeAncestors`、`getNodeDescendants`、`getRootNodes`、`getPredecessors`、`getSuccessors`、`getEdgesByPort`、`getEdgesBetween`、`topologicalSort`、`findDirectedCycles`、`getConnectedComponents`                                                         |
| Document     | `serializeCanvasDocument`、`deserializeCanvasDocument`、`CanvasDocumentError`                                                                                                                                                                                                                                                                                                                    |
| Port         | `portPlugin`、`portService`、`createPortContributionPlugin`、`getNodePortSnapshot`、`getPortDefinition`、`hasPortDefinitions`、`isConnectionTargetDefined`                                                                                                                                                                                                                                       |
| Command      | `defineCommand`、`commandPlugin`、`commandService`                                                                                                                                                                                                                                                                                                                                               |
| Node Editing | `nodeEditingPlugin`、`createNodeCommand`、`updateNodeDataCommand`、`updateEdgeDataCommand`、`NodeEditingError`                                                                                                                                                                                                                                                                                   |
| Session      | `sessionPlugin`、`sessionService`、`worldToScreen`、`screenToWorld`、`getVisibleWorldRect`、`getNodesBounds`、`zoomViewportAtPoint`、`zoomViewportAtCenter`、`centerViewportOnPoint`、`fitViewportToRect`、`fitViewport`、`createWorldRect`                                                                                                                                                      |
| History      | `historyPlugin`、`historyService`、`historyGroupService`、`undoCommand`、`redoCommand`、`establishHistoryBaselineCommand`、`HistoryConfig`                                                                                                                                                                                                                                                       |
| Layout       | `createLayoutInput`、`defineLayoutEngine`、`createLayoutPlugin`、`LayoutError`                                                                                                                                                                                                                                                                                                                   |
| Renderer     | `createRendererPlugin`、`rendererService`、`RendererError`、`RendererPluginError`、`DecorationSnapshot`、`DecorationLayerBinding`                                                                                                                                                                                                                                                                |
| Interaction  | `interactionPlugin`、`moveNodesCommand`、`resizeNodeCommand`、`DEFAULT_MIN_NODE_SIZE`、`createEdgeCommand`、`reconnectEdgeCommand`、`deleteSelectionCommand`、`selectAllCommand`、`connectionFeedbackService`、`gridSnapService`、`nodePlacementService`、`interactionShortcutService`、`defineInteractionShortcut`、`interactionToolService`、`InteractionError`、`interactionDiagnosticEvents` |
| Duplicate    | `createDuplicateSelectionPlugin`、`createDuplicateSelectionShortcutPlugin`、`duplicateSelectionCommand`、`DuplicateSelectionError`                                                                                                                                                                                                                                                               |
| Clipboard    | `captureCanvasFragment`、`materializeCanvasFragment`、`createClipboardPlugin`、`createClipboardShortcutPlugin`、`copySelectionToClipboardCommand`、`cutSelectionCommand`、`pasteClipboardCommand`                                                                                                                                                                                                |
| Arrange      | `planNodeArrangement`、`arrangeNodesCommand`、`arrangePlugin`、`createArrowNudgePlugin`、`ArrangeError`                                                                                                                                                                                                                                                                                          |
| Export       | `exportSvgSnapshot`、`exportPngSnapshot`、`SvgRendererError`                                                                                                                                                                                                                                                                                                                                     |
| Composition  | `createBasicCanvasPlugin`、`BasicCanvasPluginOptions`                                                                                                                                                                                                                                                                                                                                            |
| Diagnostics  | `NodeBraidError`、`diagnosticEvents`、`describeError`                                                                                                                                                                                                                                                                                                                                            |
| Spatial      | `createSpatialIndex`、`WorldBounds`、`SpatialEntry`、`SpatialIndex`                                                                                                                                                                                                                                                                                                                              |
| Edge Routing | `routeEdge`、`distanceToEdgeRoute`、`formatEdgeRouteSvgPath`、`formatEdgeRouteArrowSvgPath`、`EdgeRoutingStrategy`、`EdgeRoutingError`                                                                                                                                                                                                                                                           |

完整导出等于 facade 源码中各 public package 的显式 `export *`；没有额外的隐藏子路径。

## 生命周期与错误语义

`@nodebraid/core` 不新增生命周期。通过它创建的 Plugin Host、Plugin Installation、Kernel 或其他能力，完全沿用所属 package 的公共语义：

- Plugin Installation 仍以 `pending`、`active`、`failed`、`disposed` 表达状态；
- Kernel Transaction 仍保持同步、原子提交；
- NodeBraid 结构性错误仍以稳定的 `domain + code` 标识；
- Plugin Setup、Command Handler、Provider 和 Abort 等外部失败仍保留原始值；
- 多个并列清理错误仍以 `AggregateError` 暴露。

Facade 测试会同时从 `@nodebraid/core` 验证这些对象的类型与行为，避免重导出造成契约漂移。

## 限制与非目标

- 不自动安装 Kernel、Command、Session、History、Interaction、Layout 或 Renderer Plugin。
- 不隐式安装 Basic Canvas Composition，也不选择默认 Renderer。
- 不重导出 Dagre、ELK 等具体 Layout Provider。
- 不选择或重导出 concrete Renderer Provider 工厂（`createSvgRenderer`、`createCanvas2dRenderer`）。
- 不提供框架 Adapter、UI 组件、自动/云端持久化或协作能力。
- 不把 Cordis 类型暴露给应用。
- 当前不能作为 NodeBraid package 从 npm 安装。

## 验证依据

- Facade 源码逐项重导出当前 public packages。
- `packages/core/tests/index.test.ts` 从 facade 验证 Diagnostics、Plugin Host、Kernel、Session、Renderer、Interaction、Command 与 History 公共 seam。
- `packages/core/tests/layout.test.ts` 验证通用 Layout API 可见，同时 Dagre 与 ELK Provider 不会泄漏。
- `packages/core/tests/preset-basic.test.ts` 验证 Basic Canvas Composition 可见，同时 SVG Provider 不会泄漏。
- declaration artifact 检查验证构建后的公开类型边界。
