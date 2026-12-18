---
status: accepted
---

# 新增零依赖原生 HTML5 Canvas 2D 官方渲染后端（`@nodebraid/renderer-canvas2d`）

NodeBraid 的核心定位是渲染器无关的流程画布引擎（[ADR-0031](./0031-keep-renderer-semantic-and-write-free.md)），此前仓库中仅有 `@nodebraid/renderer-svg` 一个官方 Renderer Provider。这带来两项缺口：第一，`@nodebraid/renderer-api` 的帧合批、HiDPI 物理表面管理、单 `<canvas>` 无子 DOM 光标控制与上下文丢失恢复能力尚未经过非 DOM 渲染后端的实证检验；第二，在宽视口下同时展示数千个 Node 与上万条 Edge 时，即便启用 SVG 视口裁剪（[ADR-0117](./0117-add-opt-in-svg-viewport-culling.md)），大量视口内 SVG DOM 节点仍受限于浏览器排版与样式计算开销。

本决定交付第二个官方 Renderer Provider `@nodebraid/renderer-canvas2d`，以原生 HTML5 Canvas 2D 位图画布验证 `@nodebraid/renderer-api` 的通用性并提供高吞吐渲染选项。

## 决策

1. **选择零第三方运行依赖的原生 HTML5 Canvas 2D（不引入 Konva）**：
   - 新增独立包 `@nodebraid/renderer-canvas2d`（`packages/renderer-canvas2d/`），仅依赖现有 NodeBraid 工作区契约包（`@nodebraid/diagnostics`、`@nodebraid/edge-routing`、`@nodebraid/interaction-api`、`@nodebraid/kernel`、`@nodebraid/port-api`、`@nodebraid/renderer-api`、`@nodebraid/session-api`、`@nodebraid/spatial-index`），零第三方运行依赖。
   - 不引入 Konva 等外部场景图框架，避免第二套可变场景树与 NodeBraid 空间索引、路由缓存重叠，并保持与 `@nodebraid/renderer-svg` 对称的 Provider 架构与可控的 HiDPI / rAF 渲染循环。
2. **保持 `@nodebraid/renderer-api` 与 `@nodebraid/core` 完全后端无关**：
   - 验证既有 `CanvasRenderer`、`RendererProjectionSnapshot`、`resolveOverlayGeometry`、`setCursor` 与语义 `RendererInput` 契约对单 `<canvas>` 位图后端完全完备，无需破坏性变更。
   - 严守 [ADR-0031](./0031-keep-renderer-semantic-and-write-free.md)：不向 `@nodebraid/renderer-api` 或 `@nodebraid/core` 泄漏任何 `CanvasRenderingContext2D`、`HTMLCanvasElement` 或 DOM 类型；`@nodebraid/core` 不依赖亦不重导出 `@nodebraid/renderer-canvas2d`（与 `@nodebraid/renderer-svg` 对称）。
3. **公开契约、严格所有权与 HiDPI 表面管理**：
   - 导出同步工厂 `createCanvas2dRenderer(config: Readonly<Canvas2dRendererConfig>): CanvasRenderer`（直接满足 `RendererFactory<Canvas2dRendererConfig>`）、`Canvas2dRendererError` / `Canvas2dRendererErrorCode` 与配置/回调类型（`target`、`edgeHitTolerance`、`connectionAnchorHitTolerance`、`devicePixelRatio`、`maxDevicePixelRatio`、`frameBatching`、`overscan`、`inputPolicies`、`renderNode`、`edges`、`onContextLost`、`onContextRestored`），对配置对象及子结构执行单次读取与严格未知字段校验。
   - `target` 为调用方拥有的容器 `HTMLElement`（显式拒绝 `HTMLCanvasElement`，避免子 `<canvas>` 成为不可见回退内容）。Provider 仅在 `target` 内创建并管理单个自有 `<canvas data-nodebraid-renderer-canvas2d-root>`，不修改外部兄弟节点；通过 `ResizeObserver` 与窗口尺寸变化同步物理画布缓冲区（`Math.round(cssWidth * dpr)` × `Math.round(cssHeight * dpr)`）并应用 `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`，对外所有 `ScreenPoint`、`ScreenRect` 与 `targetSize` 始终保持逻辑 CSS 像素。
   - `dispose()` 终态且幂等：移除自有 `<canvas>`、取消挂起的 `requestAnimationFrame`、断开 `ResizeObserver`、解绑所有事件监听、释放已捕获指针，并恢复 `target` 原先的 `tabindex` 与内联 `cursor` 样式。
4. **同步语义状态与可选 `requestAnimationFrame` 帧合批**：
   - 默认 `frameBatching: true`：多次连续 Document/Session/Interaction 更新合批至单次 `requestAnimationFrame` 重绘，避免高频拖拽与缩放重复刷屏；所有语义查询（`hitTest`、`getProjectionSnapshot`、`resolveOverlayGeometry`）与 `subscribeProjection` 通知始终立即读取最新同步接受的 Effective Renderer State，绝不滞后于挂起帧。
   - 当 `frameBatching: false` 时同步立即绘制；若自定义 `renderNode` 抛出异常，Renderer 原子回滚已接受状态并重绘上一个已接受画面，将原始异常显式抛出。
5. **全量语义对等、空间索引裁剪绘制与非致命上下文丢失恢复**：
   - 复用 `@nodebraid/spatial-index` 在每帧绘制时仅遍历有效可视世界矩形（向外扩展 `overscan / zoom`，默认 `overscan = 120` CSS px）内的 Node 与 Edge，并在 `hitTest` 中保持与 SVG 一致的命中优先级（Port / Connection Anchor / Selected Edge Endpoint → Node → Edge → Canvas）与逆 ID 平局裁决。
   - 复用 `@nodebraid/edge-routing` 与四向 Port 几何（[ADR-0099](./0099-add-edge-waypoints-and-renderer-agnostic-edge-routing.md)、[ADR-0115](./0115-extend-port-placement-order-invalidation-and-caching.md)），完整支持 4 方位 Port、连接锚点、选中边改接手柄、全部 `InteractionProjection` 变体（`node-drag`、`viewport-pan`、`connection-preview`、`edge-reconnection`、`box-selection`、`transient-overlay`）、全部语义输入与 `InputDisposition`（[ADR-0113](./0113-extend-renderer-semantic-input-hover-and-cursor.md)）及严格预检回滚（[ADR-0048](./0048-require-explicit-svg-projection-geometry.md)）。
   - `renderNode` 在以 Node 左上角为原点的局部坐标系下执行，每次调用由 `ctx.save()` / `ctx.restore()` 隔离绘制状态，命中与几何边界仍遵循显式矩形 `size`（对称 [ADR-0086](./0086-own-custom-svg-content-with-provider-geometry.md)）。
   - 监听自有 `<canvas>` 的 `contextlost` 与 `contextrestored` 事件：丢失时调用 `event.preventDefault()` 声明可恢复、取消挂起绘制帧并通知可选 `onContextLost`，同时继续接受 Document/Session/Interaction 更新以保持语义状态最新；恢复时重新同步 2D 上下文与 HiDPI 缓冲区、按最新已接受快照立即重绘并通知可选 `onContextRestored`，不破坏 Runtime 或写入 Document。

## 权衡与取舍

- **接受容器 `HTMLElement` 而非直接要求 `<canvas>`**：与“Provider 仅管理自己在 Target 下创建的自有投影子树”的所有权模型一致（对称 SVG 在调用方 `<svg>` 下创建自有 `<g>`），确保 `dispose()` 可以干净移除自有 `<canvas>` 而不破坏调用方挂载节点，也支持与 HTML 浮层（如 `InlineNodeTitle`、`CanvasMinimap`）自然同容器协作。
- **不将绘制主题抽成庞大配置树**：遵循最小完整契约原则，内置清晰可读的默认矢量绘制外观，通过 `renderNode` 和 `edges` 提供自定义节点与连线展示 seam，避免引入未经验证的主题配置面。
- **始终基于空间索引做视口裁剪绘制**：位图画布不存在全图 DOM 选择器或 DOM SVG 导出契约，按 `overscan` 视口裁剪绘制不会破坏任何公共行为，同时完整空间索引与边几何缓存保证 `hitTest` 与 `resolveOverlayGeometry` 全图一致。
