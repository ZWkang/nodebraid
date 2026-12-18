---
status: accepted
---

# 通过后端无关的 Renderer Projection 与 Overlay Geometry 契约同步 HTML 浮层

NodeBraid 的混合渲染方案（架构文档第 5.5 节）允许应用在任意 Renderer 之上叠加 HTML/React 浮层（如节点内联标题编辑、边标签编辑、表单浮层与缩略图），但此前只有提交后的 `KernelView` 与 `SessionSnapshot` 可被外部观察。拖拽节点或平移画布期间，瞬态 `InteractionProjection` 只存在于 Renderer 内部（ADR-0059），导致浮层要么冻结滞后，要么在业务组件中重复手写视口数学与 `ResizeObserver`。本决定在保持 ADR-0031（Renderer 语义化、无写权、不暴露后端 DOM/场景对象）与 ADR-0083（React Adapter 仅提供 Hook，不引入 JSX 节点组件或 Context）的前提下，补齐后端无关的投影同步与浮层几何查询 seam。

## 决策

1. **在 `@nodebraid/renderer-api` 与 `@nodebraid/plugin-renderer` 扩展只读查询与订阅**：
   - 新增不可变值类型 `ScreenRect`、`RendererProjectionSnapshot`（`viewport`、`targetSize`、`visibleWorldRect`、`documentRevision`、`interactive`）、`OverlayAnchorTarget`（`{ type: 'node', nodeId }` | `{ type: 'edge-label', edgeId }` | `{ type: 'port', nodeId, portId }`）与 `OverlayGeometry`（`worldRect`、`screenRect`、`worldPoint`、`screenPoint`、`visible`），全部仅使用 NodeBraid 值类型与 Target 局部逻辑 CSS 像素坐标，不泄漏任何 DOM、SVG 或后端场景句柄，并由 `@nodebraid/core` 随两包自动重导出。
   - 在 `CanvasRenderer` 与 `RendererService` 新增三个只读方法：
     - `getProjectionSnapshot(): RendererProjectionSnapshot`：返回反映当前 Effective Renderer State 的不可变冻结快照（`viewport` 在 `viewport-pan` 期间取实时预览视口，`visibleWorldRect` 复用 `@nodebraid/session-api` 的 `getVisibleWorldRect`），语义未变时保持对象引用稳定，以直接适配 `useSyncExternalStore` 且在读取期间不触发同步 DOM 写入或事件派发。
     - `subscribeProjection(listener: () => void): () => void`：在 Document 重置/提交、Session 变化、实时 `updateInteraction` 帧与 Target 尺寸变化（如 `ResizeObserver`）时通知监听者；在 `RendererService` 层受 `SERVICE_DISPOSED` / `SYNC_FAILED` 守卫约束，隔离监听者异常并通过 `nodebraid.plugin.renderer.projection-listener.fault` 诊断事件上报，Activation 释放时自动退订。
     - `resolveOverlayGeometry(target: OverlayAnchorTarget): OverlayGeometry | null`：单次读取并校验目标输入（非法目标抛 `RendererError('INVALID_OVERLAY_TARGET')`），从 Effective Renderer State（含实时 `node-drag` 候选位置与路由后边几何 `labelPoint`）计算锚点世界坐标与 Target 局部逻辑 CSS 屏幕坐标及 `visible` 相交标志；目标实体或端口不存在时返回 `null`。
2. **在 `@nodebraid/renderer-svg` 落地实时有效投影**：
   - 将 `target-mapping` 扩展为一次读取 `{ matrix, size }`，在 `updateDocument`、`updateSession`、`updateInteraction`、`ResizeObserver` 与映射刷新路径维护缓存的 `RendererProjectionSnapshot`。
   - `node-drag` 连续帧期间保持未变 `RendererProjectionSnapshot` 的引用稳定（避免只关注视口的消费者无谓重渲染），同时继续通知 `subscribeProjection` 监听者，使 `resolveOverlayGeometry` 消费者在每一帧都能观察移动中的节点、端口和边标签。
   - 坐标换算与可见世界矩形复用 `@nodebraid/session-api` 的 `getVisibleWorldRect` 与 `worldToScreen`，消除重复数学。
3. **在 `@nodebraid/adapter-react` 提供纯 Hook 与 CSS Transform 辅助**：
   - 新增 `useRendererProjection(renderer)`、`useOverlayGeometry(renderer, target)` 与 `formatViewportCssTransform(viewport)`；通过 `@nodebraid/plugin-renderer` 的窄 `RendererService` 契约对接，不依赖 DOM 或具体 Renderer Provider。
   - `useOverlayGeometry` 按目标原始值字段稳定缓存查询目标（支持内联对象字面量与 `null` 目标而不重复订阅），并通过值相等缓存返回值以跳过无变化重渲染。
   - 延续 ADR-0083：不提供 `getServerSnapshot`，SSR 显式失败；不引入 Provider、Context、JSX Overlay 容器或 React 节点组件。

## 权衡与取舍

- **不暴露 DOM / `SVGSVGElement` / 场景对象引用**：否则会把 SVG/Canvas2D/Konva 后端差异泄漏给浮层代码，违背 ADR-0031 并破坏多后端替换能力。
- **不把实时预览写回 Session 或 Kernel**：瞬态交互预览仍归属 Renderer 的 Effective Renderer State（ADR-0059），权威 Document 与 Session 只在手势提交时变化，避免撤销栈与命令语义被 60fps 帧污染。
- **不通过 `useRendererProjection` 推送每帧完整节点表**：只暴露轻量投影元信息与按需 `resolveOverlayGeometry(target)` 查询，避免把全图坐标广播给只定位单个浮层的消费者；需要全图实时预览的缩略图可仅在 `projection.interactive` 为真时按投影通知读取有效节点几何。
- **`Examples Application` 验证**：将 `InlineNodeTitle` 与 `CanvasMinimap` 迁移至 `useOverlayGeometry` 与 `useRendererProjection`，移除重复的视口换算与 `ResizeObserver`，并以真实 Chromium 测试覆盖实时拖拽、实时平移、缩放与 React Strict Mode 重挂载。
