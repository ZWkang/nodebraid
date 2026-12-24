---
title: '@nodebraid/plugin-interaction'
description: 把 Renderer Input 解释为 Selection、Box Selection、Delete、Drag/网格吸附、Pan、Wheel Zoom、Edge Connection/Reconnection、Node Placement、Shortcuts 与可扩展 Tool Host 的 Runtime Plugin。
---

# `@nodebraid/plugin-interaction`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

Renderer 只发布输入事实和 Hit Result，不应决定产品行为。该 Plugin 在 Renderer、Session、Command、Kernel 与 Port 之上拥有单一输入和投影权威、内置 `'select'` 模式状态机与 Activation-scoped Interaction Tool Host，把原始输入解释为后端中立的选择、拖动、视口与连线操作，同时避免第二条 Document 写路径。

## 提供的能力

- `interactionPlugin`：拥有单一输入与投影 authority，并在同一 Activation 内提供 `connectionFeedbackService`、`interactionShortcutService`、`nodePlacementService`、`gridSnapService`、`interactionHoverService`、`interactionModeService` 与 `interactionToolService`；
- `InteractionConfig` / `EffectiveInteractionConfig`：`dragThreshold`（默认 `4`）、`wheelZoomSensitivity`（默认 `0.002`）、`minZoom`（默认 `0.1`）、`maxZoom`（默认 `8`）、`wheelMode`（`'zoom' | 'pan-and-pinch'`，默认 `'zoom'`）、`touchGestures`（默认 `false`，开启后支持双指 `viewport-pinch` 缩放平移及单指 touch/pen 交互）、可选同步 `connectionRule`（`ConnectionRule`、`ConnectionRuleContext`、`ConnectionRuleReason`、`ConnectionDecision`）、可选 `connection`（`ConnectionConfig`：`materializeEdge: ConnectionMaterializer`，输入 `ConnectionMaterializationInput`）、可选初始 `gridSnap`（`GridSnap`，默认 `{ enabled: false }`）、可选初始 `mode`（`InteractionMode`，默认 `'edit'`）、可选 `autoPan`（`AutoPanConfig`，默认禁用，`edgeMargin` 默认 `36`、`maxSpeed` 默认 `640`）、可选 `boxSelection`（`BoxSelectionConfig`、`BoxSelectionMode`，默认 `{ mode: 'intersect', includeEdges: false }`）与可选 `minNodeSize`（`Size`，默认 `DEFAULT_MIN_NODE_SIZE` 即 `{ width: 24, height: 24 }`）；
- `moveNodesCommand`：ID 为 `interaction.nodes.move`（`MoveNodeInput`、`MoveNodesInput`、`MoveNodesResult`），一次同步 Transaction 更新全部目标 Node；
- `resizeNodeCommand`：ID 为 `interaction.node.resize`（`ResizeNodeInput`、`ResizeNodeResult`、`DEFAULT_MIN_NODE_SIZE`），在一次同步 Transaction 中原子提交单个 Node 的 `position + size`，零净变化返回 `null` 不增加历史，位置/尺寸并发变更或删除时以 `STALE_GESTURE` 拒绝（无关提交与同节点 `data` 修改不误阻塞）；
- `updateEdgeWaypointsCommand`：ID 为 `interaction.edge.waypoints.update`（`UpdateEdgeWaypointsInput`、`UpdateEdgeWaypointsResult`），带 `baseWaypoints` 陈旧守卫，传 `undefined`（或空数组）重置为自动路由，单次同步 Transaction 原子提交并支持一步 Undo/Redo；
- `createEdgeCommand`：ID 为 `interaction.edge.create`（`CreateEdgeInput`、`CreateEdgeResult`），一次同步 Transaction 创建完整 Edge；
- `reconnectEdgeCommand`：ID 为 `interaction.edge.reconnect`（`ReconnectEdgeInput`、`ReconnectEdgeResult`），一次同步 Transaction 改接已有 Edge 的一端并保留 Edge ID、type、opaque data 与另一端；
- `deleteSelectionCommand`：ID 为 `interaction.selection.delete`（`DeleteSelectionInput`、`DeleteSelectionResult`），一次同步 Transaction 删除规范目标闭包；
- `selectAllCommand`：ID 为 `interaction.selection.select-all`，将当前 Document 中的全部 Node（`edgeIds: []`）写入 Session Selection，不产生 Kernel Commit 或 History Entry；
- `interactionShortcutService` 与 `defineInteractionShortcut`（`InteractionKeyboardShortcut`、`InteractionShortcutBinding`、`InteractionShortcutRegistration`、`InteractionShortcutService`）：统一注册与调度无输入 typed Command 快捷键；
- `nodePlacementService`（`NodeMaterializationInput`、`NodeMaterializer`、`NodePlacement`、`NodePlacementResult`、`NodePlacementService`）：单次点击空白画布放置 Node；
- `connectionFeedbackService`（`ConnectionFeedbackService`）：订阅连接/改接预览与拒绝快照；
- `gridSnapService`（`GridSnap`、`GridSnapService`）：读取、订阅与动态更新拖动网格吸附策略；
- `interactionHoverService`（`HoverSnapshot`、`InteractionHoverService`）：读取与订阅当前悬停目标快照；
- `interactionModeService`（`InteractionMode`、`InteractionModeService`）：读取、订阅与动态切换 `'edit' | 'read-only'` 交互模式；
- `interactionToolService`（`InteractionTool`、`InteractionToolCancelReason`、`InteractionToolContext`、`InteractionToolRegistration`、`InteractionToolService`、`InteractionToolSnapshot`）：在单一投影权威下注册与切换互斥自定义工具（ADR-0097）；
- `InteractionError` / `InteractionErrorCode`（共 30 个结构化错误码，含 `INVALID_RESIZE`，见下表）；
- `interactionDiagnosticEvents`：`pointerRejected`、`inputRejected`、`gestureCancelled`、`connectionFeedbackFault`、`connectionMaterializerFault`、`gridSnapFault`、`hoverFault`、`modeFault`、`nodePlacementFault`、`toolFault`、`commandFault`。

Shortcut consumer Plugin 可以注册不可变 physical-code + modifier alternatives 与无输入 typed Command，并可显式声明 `allowInReadOnly`（默认 `false`）与 `allowRepeat`（默认 `false`）。Interaction 统一处理 Binding 冲突、连发策略、只读写门控、Active Gesture、capability unavailable、execution abort 与 Input Disposition；consumer 不直接订阅 Renderer。

当前行为还包括 Port-aware 与 Node-level Edge Connection 及 Edge Reconnection（默认支持 mouse，开启 `touchGestures: true` 后同时支持 touch/pen）：Renderer 为带 Port 定义的 Node 提供 Port Hit，为无 Port Node 提供 source/target Anchor，并为已选中 Edge 提供 `edge-endpoint` 改接手柄；应用 materializer 拥有新建 Edge 的 ID/type/data，Interaction 验证 source/target role、当前 Port 定义与可选 `connectionRule`，并只在 pointerup 提交一次 typed Command（`createEdgeCommand` 或 `reconnectEdgeCommand`）。

Primary pointer 从空白 Canvas 拖动超过 threshold 后进入 Box Selection；Preview 只包含 World Rect，pointerup 按当前 Kernel View 的 Node position/size 及可选 `boxSelection` 配置（`mode: 'intersect' | 'contain' | 'directional'`、`includeEdges`；默认 `{ mode: 'intersect', includeEdges: false }` 保持与 ADR-0071 100% 兼容）更新 Session。`'directional'` 按从左向右拖为 `'contain'`、从右向左拖为 `'intersect'` 切换；开启 `includeEdges: true` 时按两端节点中心与 `edge.waypoints` 折线同步匹配连线并按规范 ID 排序。Shift、Control 或 Meta 与既有 Additive Modifier 语义一致，合并已有 Selection；中键和 Space Pan 优先。

Renderer 拥有 Focus 且没有 Active Gesture 时，无任何修饰键的 logical `key` 或 physical `code` 命中 `Delete` 或 `Backspace` 会删除当前 Selection（`isComposing === true` 的组合输入会被静默忽略且不阻止浏览器默认行为，`'read-only'`、`repeat` 或 Active Gesture 期间按 `inputRejected` 拒绝且不取消 Gesture，且优先级低于 `interactionShortcutService` 注册的自定义快捷键）。显式选中 Edge 以及选中 Node 与其全部传递 `parentId` 子孙闭包的全部 incident Edge 先删，再按规范顺序原子删除整个节点闭包（保留子节点请使用 `ungroupNodeCommand`）；精确 source Snapshot 的目标 identity 证据会同时校验节点闭包、直接子节点闭包与关联边闭包，拒绝竞争目标变化、并发子孙改动与同值 ABA replacement，但不拒绝无关 Commit。空 Selection 不建立 revision/History Entry，携带修饰键的 `Delete`/`Backspace` 不触发内置删除。交互节点拖动在 `pointer.down` 时自动展开选中节点及其全部传递子孙闭包（去重并规范排序，消除双重偏移），而编程调用 `moveNodesCommand` 仍保持显式语义；拖拽期间外部提交改动任意拖拽节点的位置或父子隶属关系时将手势取消为陈旧手势。无修饰键且非组合输入的 `Space` `key.down` 会同步返回 `{ defaultAction: 'prevent' }`，避免可滚动页面中按住空格抓手平移时触发滚动。同样在聚焦且无 Active Gesture 时，内置 `Ctrl/Cmd+A`（`KeyA` + 仅 `Control` 或 `Meta`）同步阻止默认动作并执行 `selectAllCommand` 选中全部 Node；优先级低于 `interactionShortcutService` 注册的自定义快捷键，`repeat` 或 Active Gesture 期间按 `inputRejected` 拒绝。

## 依赖与写入方向

Plugin 静态要求 Renderer、Session、Command、Kernel 与 Port Service，提供 `connectionFeedbackService`、`interactionShortcutService`、`nodePlacementService`、`gridSnapService`、`interactionHoverService`、`interactionModeService` 与 `interactionToolService`，不公开内部 Active Gesture 状态。

```text
RendererService ─▶ Input / Hit / Capture / Projection
SessionService  ◀─ Selection / Viewport
CommandService  ◀─ Move/Create/Reconnect/Delete Commands ─▶ KernelService
```

Pointermove 只替换 Interaction Projection。pointerup 先清 Preview 并回到 idle，再把 Box Selection/Viewport 写入 Session，或执行一次 Move/Create/Reconnect Command。`moveNodesCommand` 读取当前完整 Node，只替换 position，并用每个 Node 的 base position 拒绝竞争写。

## 生命周期与错误

单指手势在同一 Activation 下仅由一个 Gesture Pointer 拥有；开启 `touchGestures: true` 时额外支持双指 `viewport-pinch` 缩放/平移及单指 touch/pen 手势，同时 `wheelMode: 'pan-and-pinch'` 支持触控板平移与双指捏合缩放。额外非法 Pointer 与 Gesture 中的 Wheel 有稳定诊断；pointercancel、lost capture、stale Node/Viewport、Plugin unload 或依赖丢失都不会提交 Preview。复合 cleanup 停止订阅、清 Binding、释放 Capture、撤回活跃自定义工具、清状态并等待 Command Registration；并列失败以 `AggregateError` 完整暴露。依赖恢复创建全新 idle Activation。

| Code                                                                        | 触发场景                                                                          |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `INVALID_CONFIG`                                                            | `InteractionConfig` 字段未知或阈值、缩放、规则、materializer/吸附非法             |
| `INVALID_MOVE` / `INVALID_RESIZE` / `INVALID_CONNECTION` / `INVALID_DELETE` | Move、Resize Node、Create/Reconnect Edge 或 Delete Selection Command 输入结构非法 |
| `CONNECTION_REJECTED` / `INVALID_CONNECTION_DECISION`                       | 同步 `connectionRule` 拒绝连线或返回非法决策对象                                  |
| `CONNECTION_FEEDBACK_DISPOSED`                                              | 在 Activation 结束后读取或订阅旧 `connectionFeedbackService`                      |
| `INVALID_SHORTCUT` / `SHORTCUT_ALREADY_REGISTERED` / `SHORTCUT_DISPOSED`    | 快捷键定义非法、组合冲突或在 Activation 结束后注册                                |
| `INVALID_NODE_PLACEMENT` / `PLACEMENT_BUSY` / `PLACEMENT_DISPOSED`          | 放置 materializer 非法、存在活动手势冲突或 Activation 已结束                      |
| `INVALID_GRID_SNAP` / `GRID_SNAP_DISPOSED`                                  | `gridSnapService.set()` 参数非法或在 Activation 结束后访问服务                    |
| `INVALID_INTERACTION_MODE` / `INTERACTION_MODE_DISPOSED` / `READ_ONLY`      | 交互模式值非法、Activation 结束后访问模式服务或在只读模式下拒绝写操作             |
| `HOVER_DISPOSED`                                                            | 在 Activation 结束后读取或订阅旧 `interactionHoverService`                        |
| `INVALID_TOOL` / `RESERVED_TOOL_ID` / `TOOL_ALREADY_REGISTERED`             | 工具定义非法、尝试注册保留 ID `'select'` 或重复注册同 ID 工具                     |
| `TOOL_NOT_FOUND` / `TOOL_INACTIVE` / `TOOL_DISPOSED`                        | 切换未知工具、非活跃工具调用上下文或工具注册/Activation 已释放                    |
| `STALE_GESTURE` / `STALE_SELECTION`                                         | 提交时 Node/Edge 起点或 Selection 证据已被竞争 Commit 替换                        |

## 网格吸附（`gridSnapService`）

`GridSnap` 为 `{ readonly enabled: false } | { readonly enabled: true; readonly step: number }`（启用时 `step` 必须是有限正数，禁用时不得携带 `step`）。可通过 `InteractionConfig.gridSnap` 提供初始值（默认关闭），或在 Activation 期间通过 `gridSnapService.set(next)`、`getSnapshot()` 与 `subscribe(listener)` 动态切换和订阅。

节点拖动开始时捕获当前 `GridSnap` 快照：启用时将拖动锚点 Node 的候选世界坐标对齐到 `step` 的整数倍，并把同一吸附位移应用到所有随动选中 Node，保持多选相对间距。活跃 `node-drag` 期间按住 `Shift`（实时响应 `pointer.move` 与 `ShiftLeft`/`ShiftRight` `key.down`/`key.up`）可将位移锁定到主轴（`|dx| >= |dy|` 锁 Y 轴，否则锁 X 轴），松开 `Shift` 立即恢复自由二维移动，且被锁定轴保持精确 `basePosition` 不发生网格吸附漂移。非法配置抛出 `INVALID_GRID_SNAP`，Activation 结束后访问抛出 `GRID_SNAP_DISPOSED`，订阅回调抛错经 `interactionDiagnosticEvents.gridSnapFault` 上报。

## 节点缩放（`resizeNodeCommand`）

单选带显式尺寸的 Node 时，拖动 Renderer 报告的 `resize-handle`（`nw` / `ne` / `se` / `sw`）超过 `dragThreshold` 后会实时发布 `NodeResizeInteractionProjection`，受手势起点 `gridSnapService` 快照与 `InteractionConfig.minNodeSize`（默认 `24×24`）钳制且不翻转越过对边。松手后清除预览并经 `resizeNodeCommand`（`interaction.node.resize`）单次原子提交 `position + size`，一步 Undo/Redo 完整恢复；零净变化返回 `null` 不产生历史条目；`Escape`、`pointer.cancel`、切 `'read-only'` 模式或并发改动目标节点位置/尺寸（或删除节点）均取消手势并还原原几何，而无关提交与同节点 `data` 修改不误阻塞。`'read-only'` 模式下按下缩放手柄发出 `inputRejected`（`gestureType: 'node-resize'`、`reason: 'read-only'`）。

## 边折点编辑（`updateEdgeWaypointsCommand`）

选中 Edge 后，拖动既有 `edge-waypoint` 手柄或在选中连线上直接拖拽超过 `dragThreshold` 可实时发布 `EdgeWaypointDragInteractionProjection`（兼容 `gridSnap`）并在松手时经 `updateEdgeWaypointsCommand`（`interaction.edge.waypoints.update`）单次原子提交；双击选中连线可在最近线段插入折点，双击或对焦点/悬停折点按 `Delete`/`Backspace` 可移除折点并在清空全部折点时传 `undefined` 恢复自动路由。所有插入、拖拽与删除均满足单步 Undo/Redo；并发修改目标边或折点按 `STALE_GESTURE` 取消或拒绝，`Escape` / `pointer.cancel` 与只读模式均不提交更改。

## 边缘自动平移（`autoPan`，ADR-0122）

通过 `InteractionConfig.autoPan`（`{ enabled, edgeMargin?, maxSpeed? }`，默认禁用，`edgeMargin` 默认 `36` 逻辑像素、`maxSpeed` 默认 `640` 逻辑像素/秒）启用拖拽边缘自动平移：

- 在活跃 `node-drag`、`box-selection`、`connection` 与 `edge-reconnection` 期间，当指针进入 `renderer.getProjectionSnapshot().targetSize` 的边缘触发区时，按接近边缘程度平滑调用 `session.setViewport` 增量平移（遵守 `SessionConfig.translateExtent` 约束，对帧间隔钳制至最多 `50ms`，优先使用 `requestAnimationFrame` 并回退到 `setTimeout`），同时按最新视口同步重算预览世界坐标与命中目标，确保预览几何与最终提交坐标一致；
- `box-selection` 期间由自动平移自身驱动的视口更新会推进框选视口基线，不误判 stale 取消，同时锚定世界坐标起点；外部调用 `session.setViewport` 仍按既有规则触发 stale 取消；
- 在 `pointer.up`、`pointer.cancel`、`Escape`、`focus.lost`、切 `'read-only'`、切工具或 `dispose()` 时立即停止并清理全部定时帧。

## 可扩展 Interaction Tool Host（`interactionToolService`，ADR-0097）

`interactionPlugin` 仍是每个 Renderer Activation 唯一的 `renderer.bindInteractionProjection()` 写入者与唯一的 `renderer.subscribeInput()` 消费者。内置保留工具 `'select'` 承载全部默认交互（选择、框选、拖拽、网格吸附、平移、缩放、连线、改接、删除、快捷键与单次放置）。

- 外部插件通过 `interactionToolService.register(tool)` 注册自定义工具（ID 不得为空、不得占用 `'select'`、不得重复），获得可显式 `dispose()` 的 `InteractionToolRegistration`；
- 通过 `setActiveTool(toolId)` 互斥切换当前工具，并通过 `getSnapshot(): InteractionToolSnapshot`（`{ activeToolId, toolIds }`）与 `subscribe(listener)` 观察变化；
- `InteractionTool` 可实现 `onActivate(context)`、`onDeactivate()`、`onInput(input, context)`、`decideDisposition(input)` 与 `onCancel(reason)`（`reason` 为 `'switch' | 'escape' | 'reset' | 'dispose'`）；
- `InteractionToolContext` 在活跃周期内提供 `kernel`、`session`、`commands`、`ports`、`diagnostics` 及受中介的 `setProjection(projection | null)`、`capturePointer`、`releasePointer`、`hitTest`、`focus`（支持写入 `TransientPathOverlayProjection` 等语义投影）；
- 工具切换、`Escape`、Document `reset`（包括 `establishHistoryBaselineCommand`）或释放时，宿主同步撤销旧上下文、清空投影、自动释放该工具捕获的全部指针、调用取消/失活回调并回退到 `'select'`；旧周期或失活上下文的写入抛出 `TOOL_INACTIVE`，已释放注册或 Activation 抛出 `TOOL_DISPOSED`。`onInput`、`decideDisposition` 与订阅回调异常由宿主捕获并经 `interactionDiagnosticEvents.toolFault` 上报，而 `onActivate`、`onCancel`、`onDeactivate` 生命周期钩子的异常会同步向调用方抛出（清理并列失败时聚合为 `AggregateError`）。

## 单次 Node Placement

`nodePlacementService.begin(materializeNode)` 开始一次请求。handle 提供 `cancel()` 和 `result` Promise，结果为 `{type: 'created', nodeId, commit}` 或 `{type: 'cancelled'}`；原始失败通过 reject 暴露。应用同步 materializer 接收 `{worldPoint}` 并返回完整 Node。安装 Node Editing 以提供公开 Create Node Command；Basic Composition 已包含它。

Interaction 统一路由放置与普通手势。primary 点击在空白处开始和结束、且未超过现有拖动阈值，才创建一次并选中新 Node。实体点击与拖动不放置，也不同时选择/拖动；Esc 取消。待放置期间保留平移缩放，候选点击不跨 Viewport 变化提交。示例以点击点为 Node 左上角，使用光标与提示反馈。

## 连接规则与反馈

在 Basic Composition 的 `interaction.connectionRule` 中提供同步函数。它接收 `{ source, target, view, ports, reconnectingEdgeId? }`，返回 `{ type: 'allow' }` 或 `{ type: 'deny', reason: { code, message } }`。两个原因字段都必须是非空字符串。规则随安装固定，仅依据输入及固定配置计算，避免写图或分配 ID。改接已有连线时，`reconnectingEdgeId` 标示正在改接的 Edge，便于规则排除自身。

直接执行 Create Edge / Reconnect Edge Command 也会按最新状态调用规则，即使没有配置鼠标 materializer。拒绝时 Promise 以 `CONNECTION_REJECTED` 失败，details 包含 `reasonCode` 与 `reasonMessage`。无效结果产生 `INVALID_CONNECTION_DECISION`；回调抛出的异常保留身份。Import、Paste、Duplicate、History 和直接 Transaction 沿用各自契约。

通过 `connectionFeedbackService` 的 `getSnapshot()` 和 `subscribe(listener)` 读取 idle、preview 或 rejected。图或 Port 变化会刷新静止指针的候选。以纯文本展示 invalid 或 rejected 的 reason.message。订阅不立即调用；Activation 结束后重新获取服务。

## 键盘导航与视口缩放快捷键（ADR-0125）

通过 `InteractionConfig.keyboardNavigation`（`{ enabled?: boolean; onActivate?: (target: KeyboardActivationTarget) => void }`，默认 `{ enabled: true }`）与 `InteractionConfig.zoomShortcuts`（`{ enabled?: boolean; zoomStep?: number; fitPadding?: number }`，默认 `{ enabled: true, zoomStep: 1.25, fitPadding: 48 }`）提供纯键盘画布遍历、语义激活与缩放（`@nodebraid/preset-basic` 按单次读取快照透传）：

- 非 IME 组合输入且无活跃手势时，`Tab` / `Shift+Tab` 按确定规范顺序（全部 Node 按 canonical ID 升序，随后全部 Edge 按 canonical ID 升序）循环移动单选焦点；图为空时不拦截 `Tab`，避免键盘焦点陷阱；
- 非连发 `Enter` 对当前单选已提交实体发出 `interactionDiagnosticEvents.entityActivated` 并调用可选 `onActivate(target)`（`'edit'` 与 `'read-only'` 模式下均可用；回调抛错经 `keyboardNavigationFault` 隔离上报）；
- `Mod+=`/`+`（放大）、`Mod+-`（缩小）、`Mod+0`（重置 100%）与 `Mod+1`（按 `fitPadding` 适应视图）围绕视口中心调用 `session.setViewport`，遵循 `minZoom`/`maxZoom` 与 `SessionConfig` 约束；通过 `interactionShortcutService` 注册的自定义快捷键优先于内置遍历与缩放。

## 工作流连线磁吸与拖放目标检测（ADR-0126）

- `InteractionConfig.connection` 支持可选 `magneticRadius?: number`（屏幕像素半径，默认 `0` 关闭）与 `onDropOnCanvas?: (context: ConnectionCanvasDropContext) => void`（仅非只读模式）：未直接命中合法端口时在半径内按 `PortRole` 与 `connectionRule` 吸附最近合法端口且不被近处不兼容端口遮蔽；拖至空白画布松手且未吸附时触发 `onDropOnCanvas` 供应用快捷建点并连接。
- `InteractionConfig.nodeDrop` 支持可选 `reparentToGroup?: { enabled: boolean; isGroupNode?: (node: Readonly<CanvasNode>) => boolean }` 与 `onDropOnEdge?: (context: NodeEdgeDropContext) => void`：拖拽节点进入合法目标分组容器或靠近非关联连线时通过 `NodeDragInteractionProjection.dropTarget` 发布非交互高亮（SVG 渲染器渲染 `data-nodebraid-drop-target`）；松手时在单次 `moveNodesCommand` 事务内原子更新 `position + parentId`（含防环与陈旧守卫、单步 Undo/Redo），并在单节点拖放至连线上提交完成后触发 `onDropOnEdge`。

## 非目标与验证

当前不包含 self-loop（内置结构约束拒绝自环；业务连线规则由应用通过 `connectionRule` 注入）、Port 框选、内置套索工具（自定义工具可通过 `interactionToolService` 组合实现）、对象/辅助线对齐吸附、Clipboard、确认弹窗、soft delete、HTML overlay、内置文本编辑、协作 presence 或产品 UI。成功行为由真实 Chromium 中的完整 Runtime + SVG seam 与 package 单元测试验证。
