---
status: accepted
---

# 为 SVG Renderer 增加可选视口裁剪（viewportCulling）

当画布包含数千个 Node 与 Edge 时，即便增量更新与命中检索已通过 `@nodebraid/spatial-index`（[ADR-0096](./0096-index-spatial-bounds-outside-kernel-core-state.md)）避免全图扫描，保持全部离屏 SVG DOM 持续挂载仍会拖慢浏览器布局、样式计算与重绘，并为自定义 Node 内容（[ADR-0086](./0086-own-custom-svg-content-with-provider-geometry.md)）占用大量内存。为了在不破坏默认全量 SVG DOM 契约与整图 SVG 导出的前提下支持万级节点低开销渲染，本决定为 `@nodebraid/renderer-svg` 增加显式可选的 `viewportCulling` 模式，并仅在 opt-in 启用时修订 [ADR-0050](./0050-publish-a-stable-svg-dom-seam.md)、[ADR-0054](./0054-preflight-svg-projection-updates.md) 与 [ADR-0086](./0086-own-custom-svg-content-with-provider-geometry.md)。

## 决策

1. **公开配置契约与边界校验**：
   - 在 `@nodebraid/renderer-svg` 的 `SvgRendererConfig` 新增可选 `viewportCulling?: SvgViewportCullingConfig`（`{ readonly enabled: boolean; readonly overscan?: number }`），其中 `overscan` 以 Target 局部逻辑 CSS 像素表示，缺省为 `120`，必须为非负有限数。
   - `validateConfig` 对 `viewportCulling`、`enabled`、`overscan` 执行单次读取与严格未知字段检查；即使 `enabled: false`，非法的 `overscan` 或未知字段也会确定性抛出 `SvgRendererError('INVALID_CONFIG')`。
   - 缺省或 `enabled: false` 时 100% 保持 ADR-0050 / ADR-0054 / ADR-0086 的全量 DOM 挂载、DOM 身份稳定与整图 SVG 导出行为。
2. **仅在 `viewportCulling.enabled === true` 下的视口裁剪与 DOM 顺序（修订 ADR-0050）**：
   - 有效裁剪世界矩形为当前 Effective Viewport 与 Target 逻辑尺寸对应的可视世界矩形向四边各外扩 `overscan / zoom` 后的闭区间 `WorldBounds`（对极端坐标与极小 zoom 执行有限值夹紧以避免空间索引溢出）。
   - 复用 `SvgProjectionIndex` 中的 `nodeSpatial` 与 `edgeSpatial`，仅挂载包围盒与有效裁剪世界矩形相交的 Node、Edge（包括两端均离屏但路由或直线包围盒穿越视口的 Edge）、可见 Node 所属的 Port / Connection Anchor，以及句柄世界坐标落入裁剪世界矩形内的已选 Edge 端点手柄；`connection-preview`、`box-selection` 与 `transient-overlay` 等活跃瞬态浮层保持完整挂载。
   - 各层中已挂载元素继续保持规范升序 ID 顺序；持续留在裁剪区域内的实体保留 DOM 元素身份与自定义内容身份，离开裁剪区域时从 DOM 卸载并在再次进入时重新构造挂载；新挂载的已选实体或改接中边同步恢复 `data-nodebraid-selected` 与 `data-nodebraid-reconnecting` 属性。
   - 首次 `updateSession` 建立 Viewport 之前，`updateDocument`（`reset` / `commit`）完成全部预检与完整空间索引维护，但不提前挂载实体 DOM 或调用 `createNodeContent`；收到 `updateSession` 后按真实视口挂载可见子集。
3. **惰性自定义内容构造与全量几何预检（修订 ADR-0054、ADR-0086）**：
   - 启用 `viewportCulling` 时，离屏 Node 的 `createNodeContent` 延迟到该 Node 首次进入有效裁剪世界矩形时惰性构造，离开视口卸载后解除引用以便回收；仍处于离屏状态的 Node 即使发生 `data` / `type` / `size` 更新也不触发内容构造。
   - Node 缺失 `size`（`MISSING_NODE_SIZE`）、Edge 端口不可解析（`UNAVAILABLE_PORT_GEOMETRY`）、`edges.resolve` 失败或无效（`INVALID_EDGE_PRESENTATION`）以及路由非有限几何（`NON_FINITE_EDGE_GEOMETRY`）等几何与引用错误，仍在 `updateDocument`（及 `node-drag` 的 `updateInteraction`）预检阶段对全图（含离屏实体）确定性失败，不因离屏而掩盖错误。
   - 节点进入视口触发的惰性 `createNodeContent` 在触碰 live DOM 前完成全部候选构造；构造失败或返回非法/已拥有元素继续 all-or-throw 并保留原始异常或 `INVALID_NODE_CONTENT`。
4. **原子增量 DOM 变更与回滚**：
   - `reset`、`commit`、`updateSession`、`updateInteraction`（含实时 `viewport-pan` 平移/捏合预览与 `node-drag` 拖拽预览）、`ResizeObserver` 与 `refreshProjectionMapping` 中的可见子集挂载/卸载均通过 `DomMutationJournal` 原子应用与回滚；若回滚自身失败，按 ADR-0054 抛出 `ProjectionRollbackError` 并将实例置为失步，等待 `reset` 或 `dispose`。
5. **保持语义查询与浮层投影一致**：
   - `SvgProjectionIndex` 始终维护完整图的 `baselineNodes`、`baselineEdges`、`nodeSpatial`、`edgeSpatial` 与已接受边几何；`hitTest`、`getProjectionSnapshot`（`visibleWorldRect` 继续返回未叠加 `overscan` 的精确可视世界矩形，遵循 [ADR-0098](./0098-project-effective-renderer-geometry-for-overlays.md)）与 `resolveOverlayGeometry` 在裁剪与非裁剪模式下行为完全一致。

## 权衡与取舍

- **不将视口裁剪设为默认行为**：默认开启会破坏依赖完整 SVG DOM 的整图导出与既有全量 DOM 选择器契约（ADR-0050），因此作为显式 opt-in 配置提供。
- **不缓存离屏自定义 SVG 子树**：保留离屏 DOM 节点池虽可省去重入构造，但在万级节点场景下会违背低内存目标，且与 ADR-0086“无组件生命周期、每次重建返回全新未挂载子树”的简洁模型冲突。
- **按 `WorldBounds` 闭区间相交判断跨视口边**：与 `@nodebraid/spatial-index` 和 `hitTest` 共用同一 AABB 包围盒，在两端离屏但路径穿越视口时确保边不闪烁、不丢失，且无需对折线/贝塞尔曲线重复做昂贵的线段-矩形精确裁剪。
