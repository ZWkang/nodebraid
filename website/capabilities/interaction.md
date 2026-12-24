---
title: Interaction
description: 把 Renderer Input 与 Hit Result 解释为 Selection、Box Selection、Delete、Drag/网格吸附、Pan、Zoom、Edge Connection/Reconnection、Node Placement 与可扩展 Tool Host，同时保持稳定写入边界。
---

# Interaction

Interaction 能力回答“用户输入怎样变成画布语义行为”。它位于 Renderer Runtime 之上，消费后端中立的 Input 与 Hit Result；稳定 Document 变化仍通过 Command/Kernel，稳定 Selection 与 Viewport 仍通过 Session。

## 当前交付

| 层次         | Package                                                                        | 职责                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 值契约       | [`@nodebraid/interaction-api`](/modules/interaction-api)                       | Node Drag、Node Resize、Viewport Pan、Box Selection、Connection Preview、Edge Reconnection、`TransientPathOverlayProjection` 与连接反馈值契约 |
| Port 值契约  | [`@nodebraid/port-api`](/modules/port-api)                                     | 规范 Port 定义、`PortSnapshot` 与端点有效性纯查询辅助函数                                                                                     |
| Port 能力    | [`@nodebraid/plugin-port`](/modules/plugin-port)                               | Node/领域 Contribution 到 revision-bound Port Snapshot                                                                                        |
| Runtime 行为 | [`@nodebraid/plugin-interaction`](/modules/plugin-interaction)                 | Selection、Box Selection、Delete、Drag/Resize/网格吸附（`gridSnapService`）、Pan、Zoom、连线/改接、规则反馈、放置、快捷键与 Tool Host         |
| 复制行为     | [`@nodebraid/plugin-duplicate-selection`](/modules/plugin-duplicate-selection) | 独立 Duplicate Command、ID materialization、子图复制与 Ctrl/Cmd+D Binding                                                                     |
| 剪贴板行为   | [`@nodebraid/plugin-clipboard`](/modules/plugin-clipboard)                     | 应用拥有 codec/transport 的 Copy/Cut/Paste Command 与 Ctrl/Cmd+C / Ctrl/Cmd+X / Ctrl/Cmd+V Binding                                            |
| 排列与微调   | [`@nodebraid/plugin-arrange`](/modules/plugin-arrange)                         | 6 向对齐、2 向等距分布（`planNodeArrangement` / `arrangeNodesCommand`）与方向键微调插件（`createArrowNudgePlugin`）                           |
| 投影中介     | [`@nodebraid/plugin-renderer`](/modules/plugin-renderer)                       | 排他的 Interaction Projection Binding 与 Renderer 同步                                                                                        |
| 参考后端     | [`@nodebraid/renderer-svg`](/modules/renderer-svg)                             | 在真实 SVG Geometry 上显示 Preview（含改接手柄与瞬态路径覆盖），并统一 Hit/Input 坐标                                                         |

```text
Renderer Input + Hit Result
            │
            ▼
Interaction Runtime (select / Tool Host)
    ├── Preview ─────────▶ Interaction Projection Binding
    ├── Selection/Viewport ▶ Session Service
    └── stable Document result ─▶ typed Command ─▶ Kernel
```

## 行为边界

- Pointermove 只更新 Projection，不持续写 Kernel 或 Session。
- Primary pointer 从空白 Canvas 拖动会以 World Rect 建立 Box Selection；pointerup 按当前 Kernel View 的 Node Geometry（及可选 `boxSelection` 模式 `'intersect' | 'contain' | 'directional'` 与 `includeEdges` 折线匹配）更新 Session，不产生 Transaction 或 History；开启可选 `autoPan` 后，边缘拖拽可在 `node-drag`、`box-selection`、`connection` 与 `edge-reconnection` 期间平滑驱动 `session.setViewport` 并保持预览与提交坐标一致。
- Node Drag 在 pointerup 执行一次 `interaction.nodes.move`，一次 Transaction 自然形成至多一个 History Entry；开启 `gridSnapService` 时拖动锚点吸附到网格步长并保持多选相对位移，拖拽中途按住 `Shift` 可按主轴锁定 X 或 Y 且不漂移被锁定轴坐标。
- Node Resize 在单选带尺寸节点并拖动四角 `resize-handle` 超过 `dragThreshold` 后实时发布 `node-resize` 投影（按 `minNodeSize` 钳制不翻转且兼容手势起点 `gridSnap`），松手经 `interaction.node.resize` 单次原子提交 `position + size` 并支持一步 Undo/Redo；零净变化返回 `null` 不增加历史，`Escape`、`pointer.cancel` 或切只读还原原几何。
- Edge Waypoint 编辑仅在选中边展示折点手柄并保持端口/锚点命中优先；支持拖动既有折点、在选中边拖拽或双击插入新折点及双击/`Delete`/`Backspace` 删除折点（清空后恢复自动路由），均经 `interaction.edge.waypoints.update` 单次原子提交并支持一步 Undo/Redo，兼容 `gridSnap`、只读门控与 `STALE_GESTURE` 守卫。
- 指针（默认 mouse，开启 `touchGestures: true` 后同时支持 touch/pen）可从 Port 或 node-level source Anchor 建立 Connection Preview，应用 materializer 提供完整 Edge，`interaction.edge.create` 以一次 Transaction 提交；已选中 Edge 可经端点手柄进入 Edge Reconnection，经 `interaction.edge.reconnect` 原子改接并保留原 ID、type、data 与未改动端点。
- 可选同步 `connectionRule` 在预览与提交阶段校验新建与改接连线，拒绝与候选状态通过 `connectionFeedbackService` 暴露。
- `nodePlacementService` 将单次空白画布点击放置路由在既有手势机内，成功时经 `createNodeCommand` 原子创建并选中新节点。
- `interactionToolService`（ADR-0097）在单一输入与投影权威下提供可扩展 Interaction Tool Host：保留内置 `'select'` 工具，支持互斥注册与切换外部自定义工具，并通过 `TransientPathOverlayProjection` 支持套索等瞬态路径可视化；切换、`Escape`、Document reset 或释放时同步撤回上下文、清空投影并回退 `'select'`。
- Renderer 拥有 Focus 且没有 Active Gesture 时，Delete 执行 `interaction.selection.delete`：先删除显式或 incident Edge，再删除选中 Node，并自然形成一个可 Undo/Redo 的 History Entry。
- 独立 Duplicate Selection Plugin 通过 `selection.duplicate` 复制 selected-Node induced subgraph；应用只提供完整 ID mapping，Ctrl/Cmd+D 通过 Interaction Shortcut Binding 接入同一 Command。
- Clipboard Plugin 通过 [`@nodebraid/canvas-fragment`](/modules/canvas-fragment) 复用同一子图语义；Copy 捕获 committed Fragment，Cut 在捕获并成功写入剪贴板后原子删除所选子图，Paste 在一个 Transaction 中 materialize 后更新 Selection。文本 codec、`navigator.clipboard` Adapter 与 opaque data 规则由应用显式提供。
- Arrange Plugin（[`@nodebraid/plugin-arrange`](/modules/plugin-arrange)）提供纯规划 `planNodeArrangement`、原子命令 `arrangeNodesCommand`（覆盖 6 向对齐与 2 向等距分布）与 `createArrowNudgePlugin`（方向键 / `Shift+方向键` 连发微调，可选跟随 `gridSnapService` 与按 `mergeWindowMs` 通过 `historyGroupService` 合并 Undo/Redo）；两者均按顶层选中祖先向传递子孙联动位移并受只读模式门控。
- Middle button 或 Space+primary 可建立 Pan；Wheel Zoom 按 Screen Point 锚定并受显式配置约束（并支持 `wheelMode: 'pan-and-pinch'` 与可选 `touchGestures: true` 双指缩放/平移）。
- 键盘导航与视口缩放快捷键（ADR-0125）：默认启用 `keyboardNavigation`（`Tab` / `Shift+Tab` 按规范 Node→Edge ID 顺序遍历选中，空图不拦截 `Tab`；`Enter` 对单选实体发出 `entityActivated` 并触发 `onActivate` 回调）与 `zoomShortcuts`（`Mod+=`/`+`、`Mod+-`、`Mod+0`、`Mod+1` 中心缩放与适应视图，兼容只读模式与 `sessionService` 约束）；自定义快捷键优先，可按需配置禁用。
- 单指手势在同一 Activation 只有一个 Gesture Pointer（开启 `touchGestures: true` 时额外支持双指 `viewport-pinch`）；额外非法 Pointer、Gesture 中的 Wheel、pointercancel、lost capture 与 stale evidence 都有明确语义和诊断。
- 依赖消失或 Plugin unload 会停止输入、清 Preview、撤回活跃自定义工具、释放 Capture、清本地状态并注销 Command；恢复后创建全新 idle Activation。

## 非目标

首版 Clipboard 不包含 Serialized Document、Persistence、跨版本文本承诺、HTML/image format、rich text 或通用 JSON codec。核心 Interaction 不包含自环连线、Port 框选、内置套索工具（自定义工具可通过 `interactionToolService` 组合实现）、对象/辅助线对齐吸附、HTML overlay、内置文本编辑、协作 presence 或产品 UI。

## 验证

成功链路由真实 Plugin Host、Kernel、Command、Session、Renderer、History 与 SVG Provider 在 Chromium 中组合验证。结构、恢复和 cleanup fault 只通过公开 seam 注入；fake Renderer 不作为 Selection、Drag、Pan、Zoom 或 Capture 成功的证明。
