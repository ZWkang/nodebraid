---
status: accepted
---

# 在 Kernel 核心状态之外维护空间索引

空间几何检索由零运行期、零 DOM 依赖的叶子包 `@nodebraid/spatial-index` 提供，并通过 `@nodebraid/core` 重导出；它以不可变 `WorldBounds`（`minX/minY/maxX/maxY`）维护增量与批量 AABB 索引，并在矩形查询与带容差点查询中始终按规范 ID 升序返回结果，保证与暴力扫描结果完全一致。该索引是派生加速结构，不属于 Document 权威状态，也不写入 Snapshot、Change Set 或 Serialized Document。

`@nodebraid/kernel` 在 `CanvasQuery` 上暴露 `queryNodesInRect(rect, options?: { includeUnsized?: boolean })`，仅在首次调用时针对当前已提交 `CanvasView` 惰性构建 Node 空间索引；未调用时不引入提交开销，且绝不在未提交 Transaction 的 Draft 上预先建树。查询默认 `includeUnsized: false`（与 ADR-0071 的已测量 Node 闭区间相交语义保持一致），对非有限或反转矩形抛出 `KernelError`（`INVALID_QUERY_RECT`），并明确永不在 Kernel 内对 Edge 建立空间索引——因为 Edge 的实际路由路径与包围盒属于 Renderer 投影几何。

具体 Renderer（如 `@nodebraid/renderer-svg`）在自身投影状态中持有实体 DOM 元素 `Map`、邻接边表、平行分道表以及面向当前有效 Node 与 Edge 的 `SpatialIndex`，借此消除 `applyCommit` 的 O(N²) DOM 查找与未变化元素重排，在 `node-drag` 期间仅增量更新脏 Node 及其关联或受影响分道的 Edge，并在 `hitTestProjection` 中使用空间索引粗筛候选 Node、Port、Anchor 与 Edge；同时严格维持 ADR-0050 的稳定 DOM 身份与规范层级顺序，以及 ADR-0053 的命中优先级与逆 ID 平局裁决。
