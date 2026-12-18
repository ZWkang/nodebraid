---
status: accepted
---

# 新增非持久化运行态装饰层与 SVG 背景网格／边样式增强

本决定扩展 `@nodebraid/renderer-api`、`@nodebraid/plugin-renderer` 与 `@nodebraid/renderer-svg`，并修订 [ADR-0050](./0050-publish-a-stable-svg-dom-seam.md) 与 [ADR-0086](./0086-own-custom-svg-content-with-provider-geometry.md) 的增量投影与样式 seam，同时严格保留 [ADR-0012](./0012-keep-domain-data-opaque-to-kernel.md) 的不透明领域数据边界、[ADR-0064](./0064-bind-one-interaction-projection-writer-per-renderer.md) 的单一 `InteractionProjection` 写入权威，以及无背景配置、无装饰层与缺省边展示时的 100% 向后兼容行为。

AI Workflow 执行追踪、校验结果可视化（`#187`）与多人协同在线态需要展示大量高频瞬态视觉状态（节点运行态高亮、数据流动边动画、节点徽标、远程协作者光标等）。若写入 `CanvasNode.data` / `CanvasEdge.data`，会污染 `Document` revision 与 `History`，并在 `@nodebraid/renderer-svg` 中触发自定义 `createNodeContent` 子树重建；若复用 `InteractionProjection`，则会与 `plugin-interaction` 独占绑定冲突并在拖拽／平移时互斥。同时 `@nodebraid/renderer-svg` 缺少可选背景网格／点阵层、扩展边样式（虚线、流动动画、起止箭头、多行／胶囊标签）及稳定的实体类型样式属性。

## 决策

1. **后端无关的运行态装饰通道（`@nodebraid/renderer-api` + `@nodebraid/plugin-renderer`）**：
   - 运行态装饰状态与 `Document`、`History`、`Session` 及 `InteractionProjection` 完全解耦：不进入文档序列化或撤销栈，不要求 `InteractionProjectionBinding`，且允许与拖拽、平移、连线等交互并行更新。
   - `@nodebraid/renderer-api` 新增不可变值契约：`NodeDecoration`（`nodeId`、可选 `status` / `className` / `highlightColor` / `badge`）、`EdgeDecoration`（`edgeId`、可选 `status` / `className` / `highlightColor` / `animated`）、`WorldDecoration`（`id`、`position`、`kind: 'cursor' | 'badge'`、可选 `label` / `color`）、`DecorationLayerInput`、`DecorationLayerSnapshot` 与 `DecorationSnapshot`（单调递增 `revision` 与按注册顺序确定的非空 `layers`）。
   - `CanvasRenderer` 新增可选方法 `updateDecorations?(snapshot: DecorationSnapshot): void`，并新增 `RendererErrorCode` `'INVALID_DECORATION_SNAPSHOT'`。省略 `updateDecorations` 的既有与第三方 Renderer Provider（含 `@nodebraid/renderer-canvas2d`）保持 100% 源码与运行时兼容。
   - `@nodebraid/plugin-renderer` 在 `RendererService` 新增多贡献者注册与只读订阅接口：`registerDecorationLayer(layerId?: string): DecorationLayerBinding`（含 `layerId`、`update(input: DecorationLayerInput | null): void`、`dispose(): void`）、`getDecorationSnapshot()` 与 `subscribeDecorations(listener)`。
   - 边界输入执行单次读取与严格校验：非法 `layerId`、重复注册 `layerId`、未知字段、稀疏数组、同层重复实体 ID 或非法坐标均以 `RendererPluginError('INVALID_DECORATION', ...)` 同步拒绝且不改变状态；释放后的 binding 或已释放 Activation 上的调用以 `SERVICE_DISPOSED` 拒绝；装饰订阅者异常按 `nodebraid.plugin.renderer.decoration-listener.fault` 隔离上报；Provider `updateDecorations` 失败沿既有单次权威状态 `reset + Session + Decoration` 恢复与终态 `SYNC_FAILED` 契约处理；Activation 释放时自动清空并移除所有已注册装饰层。

2. **SVG 渲染器增量装饰投影与语义类型属性（`@nodebraid/renderer-svg`）**：
   - 实现 `CanvasRenderer.updateDecorations(snapshot)`：对已挂载 Node 与 Edge 元素仅通过 `DomMutationJournal` 原位更新 `data-nodebraid-decoration-*` 属性、受管类名与 `--nodebraid-decoration-highlight-color` CSS 变量，**绝不销毁或重建 `createNodeContent` 子树**，也不触发 Document Commit；更新或清除装饰时完整还原先前的受管类名与内联样式属性。
   - 节点徽标（`node.badge`）与世界坐标装饰（`cursor` / `badge`）渲染于独立非交互图层 `.nodebraid-renderer-svg__decorations`（`pointer-events="none"`，位于 `nodesLayer` 之后、`interactionLayer` 之前），不参与 `hitTest`；无活动浮层装饰项时自动卸载该层，保持普通扁平图三层 DOM 结构不变。
   - 完整兼容 `viewportCulling`（离屏节点徽标与世界坐标项按当前裁剪矩形同步挂载／卸载，节点进入视口时自动应用当前装饰）、`parentId` 嵌套容器、`node-drag` 实时徽标跟随、`reset`、`commit` 与原子 DOM 回滚。
   - 所有已挂载 Node 与 Edge 元素稳定输出 `data-nodebraid-node-type` 与 `data-nodebraid-edge-type` 属性，并在 `commit` 修改实体 `type` 时同步更新。

3. **SVG 可选世界对齐背景网格／点阵层（`@nodebraid/renderer-svg`）**：
   - `SvgRendererConfig` 新增可选 `background?: SvgBackgroundConfig`（默认关闭，`variant: 'dots' | 'lines'`，可选正有限数 `gap`、`size`、`minScreenGap` 与非空字符串 `color`），由 `validateConfig` 执行单次读取与未知字段校验，非法配置抛出 `SvgRendererError('INVALID_CONFIG')`。
   - 启用时在投影根最底层挂载非交互 `.nodebraid-renderer-svg__background`（`pointer-events="none"`），内含每个 Renderer 实例唯一 ID 的世界坐标 `<pattern patternUnits="userSpaceOnUse">` 与覆盖当前可视世界区域的 `<rect>`，避免同页多画布 SVG ID 冲突。
   - 当 `gap * zoom < minScreenGap` 时，按最小 2 的整数次幂放大世界网格步长（`step = gap * 2^k`），保持网格对齐世界原点且不出现过密摩尔纹；随平移、缩放、实时 `viewport-pan` 与 `ResizeObserver` 原子更新并参与回滚，绝不参与 `hitTest`。

4. **SVG 扩展边样式与多行／胶囊标签（`@nodebraid/renderer-svg`）**：
   - `SvgEdgePresentation` 在保持既有 `{ path, label? }` 100% 兼容的前提下，新增可选 `dashed?: boolean | string`、`animated?: boolean`、`arrow?: 'none' | 'end' | 'start' | 'both'`（默认 `'end'`）与 `labelStyle?: { readonly pill?: boolean; readonly maxLines?: number; readonly className?: string }`。
   - `edges.resolve` 返回值仍经全量预检与单次读取验证，非法字段、未知键或非正安全整数 `maxLines` 抛出 `SvgRendererError('INVALID_EDGE_PRESENTATION')`。
   - `path` 输出 `stroke-dasharray` / `data-nodebraid-edge-dashed` / `data-nodebraid-edge-animated`；`arrow` 按需生成终点、起点（沿源端切线方向计算并纳入边包围盒）或双向箭头；标签按 `\r\n` / `\r` / `\n` 拆分为多行 `<tspan>` 并支持 `maxLines` 截断（标注 `data-nodebraid-edge-label-truncated="true"`）、可选胶囊背景 `<rect>`（`.nodebraid-renderer-svg__edge-label-pill`）与附加类名；简单单行默认箭头边继续沿用原位 DOM 更新快路径，所有样式变更在 `commit`、`reset` 与失败回滚路径下保持原子一致。

## 权衡与取舍

- **多贡献者层按注册顺序确定性合成而非引入优先级权重数字**：注册顺序天然确定且无全局优先级冲突；多贡献者同时为同一节点提供 `badge` 时按层顺序全部渲染，为同一实体提供 `className` 时去重并集保留，`status` / `highlightColor` / `animated` 由后注册层覆盖前层。
- **不把运行态动画关键帧或主题色板硬编码进 SVG Provider**：沿用 ADR-0050 原则，仅输出稳定 class、`data-nodebraid-*` 属性与 CSS 变量（`--nodebraid-decoration-highlight-color`、`--nodebraid-decoration-color`），由应用样式表控制具体动画与配色。
- **不向 `CanvasRenderer` 强制要求实现 `updateDecorations`**：保持该钩子可选，使非装饰型或既有 Provider（如 `@nodebraid/renderer-canvas2d` 或自定义 Headless Renderer）无需破坏性升级即可继续工作。
