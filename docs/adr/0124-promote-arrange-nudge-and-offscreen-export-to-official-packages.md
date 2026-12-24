---
status: accepted
---

# 将对齐分布、方向键微调与离屏 SVG/PNG 导出下沉至官方包

本决定新增独立官方包 `@nodebraid/plugin-arrange`，并在 `@nodebraid/renderer-svg` 中新增纯快照离屏 SVG/PNG 导出公开契约，同时经 `@nodebraid/core` 统一再导出，使应用与 `examples/app` 不再各自重复实现通用排列交互或抓取实时渲染器私有 DOM。

此前，`examples/app` 中手写了 4 向对齐分布（缺失右对齐、底对齐与水平/垂直居中，且不联动嵌套子孙）、未接入 `gridSnapService` 与 `historyGroupService` 的方向键微调，以及基于实时 SVG DOM 克隆的导出逻辑——当实时渲染器启用 [ADR-0117](./0117-add-opt-in-svg-viewport-culling.md) `viewportCulling` 时，克隆实时 DOM 会丢失全部屏外节点与连线，且无法导出高分辨率 PNG。

## 决策

1. **新增独立官方包 `@nodebraid/plugin-arrange`**：
   - 将对齐/分布与方向键微调置于独立包 `@nodebraid/plugin-arrange`，保持 `@nodebraid/plugin-node-editing` 对 `session`、`interaction`、`history` 的零耦合边界不变。
   - **纯规划函数与原子命令**：
     - 导出 `planNodeArrangement(view, nodeIds, operation)`，完整覆盖 6 向对齐（`'align-left' | 'align-center-x' | 'align-right' | 'align-top' | 'align-center-y' | 'align-bottom'`）与 2 向等距分布（`'distribute-horizontal' | 'distribute-vertical'`）。
     - 依据 `@nodebraid/kernel` 的 `getNodeDescendants`，若目标集合中同时包含祖先节点及其子孙节点，子孙节点不作为独立对齐/分布目标；每个顶层选中祖先计算出的位移自动原子联动到其全部传递子孙（按规范 `NodeId` 升序去重），避免双重偏移，并对缺失或非有限坐标/尺寸与算术溢出采取显式拒绝或安全退化。
     - 导出 `arrangeNodesCommand`（`'arrange.nodes'`）与 `arrangePlugin`：未显式传入 `nodeIds` 时从可选 `sessionService` 读取当前选中 Node，若无 `sessionService` 且未提供 `nodeIds` 则拒绝为 `ArrangeError('INVALID_INPUT')`；受可选 `interactionModeService`（[ADR-0116](./0116-gate-canvas-writes-with-interaction-mode.md)）只读门控约束，只读状态下拒绝为 `ArrangeError('READ_ONLY')`；当规划无净位移时返回 `null` 不污染 History；有变化时经单次 `moveNodesCommand` 提交，形成单步可 Undo/Redo 的原子事务。
   - **方向键微调插件**：
     - 导出 `createArrowNudgePlugin(config?)`，通过 `interactionShortcutService` 注册 `ArrowUp` / `ArrowDown` / `ArrowLeft` / `ArrowRight` 与 `Shift+Arrow*` 快捷键（`allowRepeat: true`，默认 `allowInReadOnly: false`）。
     - 支持可配置 `step`（默认 `8`）、`shiftStep`（默认 `16`）、可选 `followGridSnap?: boolean`（启用且 `gridSnapService` 开启时以网格步长及 `shiftStep / step` 比例微调）与可选 `mergeWindowMs?: number`（通过 `@nodebraid/plugin-history` `historyGroupService.begin({ mergeRevision })` 修订版锚定续接机制——对 [ADR-0094](./0094-bound-and-coalesce-history-entries-without-session.md) 的向后兼容扩展——在时间窗口内将同一选中集的连续方向键微调按需折叠到上一条未封口 History Entry，每次微调提交后同步关闭分组，不跨空闲时间持有锁，从而不阻塞即时 Undo/Redo/Baseline、绝不吸收外部提交，并在窗口到期、选区变化、外部 Commit、`seal()`、`markSaved()`、只读切换、Abort 或插件释放时自然断开合并链）。
     - 同样采用顶层选中祖先闭包展开，使移动嵌套父节点时子孙原子同步位移且零双重偏移。

2. **在 `@nodebraid/renderer-svg` 中新增离屏 SVG / PNG 快照导出**：
   - 导出纯快照离屏渲染 API `exportSvgSnapshot(input)`：直接基于 `CanvasView` 与可选 `PortSnapshot`、`SvgEdgeConfig`、`createNodeContent`、`padding`、`backgroundColor`、`styles`、`document` 构造独立 SVG 字符串及 `viewBox`（与 `width`/`height`）。
   - 复用 [ADR-0121](./0121-support-nested-svg-layering-linked-drag-and-cascade-delete.md) 的 `parentId` 嵌套容器分层绘制顺序（`containers -> edges -> nodes`）、路由几何与默认导出样式，彻底剥离瞬态选中与交互层元素，并清洗 XML 1.0 非法控制字符。
   - 由于完全基于完整 `CanvasView` 快照离屏渲染，不依赖任何实时渲染器 DOM，**无论实时 SVG Renderer 是否开启 `viewportCulling: { enabled: true }`，均能完整导出全部屏内外节点、嵌套容器与连线**；未提供 `createNodeContent` 时亦可在无 DOM 的 headless 环境中直接序列化独立 SVG。
   - 导出 `exportPngSnapshot(input)`：基于 `exportSvgSnapshot` 的结果，支持 `scale`（默认 `2`，有限正数）、`backgroundColor`、`padding` 等选项，在浏览器环境中通过离屏 `Image` 与 `<canvas>` 光栅化为高分辨率 PNG（返回 `{ blob, bytes, width, height, viewBox }`）；非法参数抛出 `SvgRendererError('INVALID_CONFIG')`，无浏览器光栅化能力时抛出 `SvgRendererError('EXPORT_UNAVAILABLE')`，解码或编码失败时抛出 `SvgRendererError('EXPORT_FAILED')`。

3. **公开 Facade 边界与示例迁移**：
   - `@nodebraid/core` 同步再导出 `@nodebraid/plugin-arrange` 的全部公开接口，以及 `@nodebraid/renderer-svg` 的离屏导出公开契约（`exportSvgSnapshot`、`exportPngSnapshot`、`SvgRendererError` 与相关选项/结果/样式类型），同时继续**不**选择或再导出具体实时渲染器工厂 `createSvgRenderer`（保持与 [ADR-0120](./0120-add-canvas2d-renderer-provider.md) 一致的 Renderer Provider 显式选择边界）。
   - 迁移 `examples/app` 的 `align-distribute.ts`、`arrow-nudge-plugin.ts` 与 `svg-export.ts` 直接复用官方公开 API，删除示例内私有 SVG DOM 抓取与重复计算代码。
   - 通用浏览器剪贴板适配器与缩略图组件不在本决定范围内，保持单一高内聚变更边界。
