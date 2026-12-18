---
status: accepted
---

# 新增 Edge 折点模型（waypoints）与渲染器无关自动边路由引擎

在复杂流程图中，仅靠直线或固定双段路径难以避开节点遮挡，也无法表达自环边与用户手调折点。NodeBraid 将连线几何计算抽象为零依赖、渲染器无关的纯算法包 `@nodebraid/edge-routing`（由 `@nodebraid/core` 重导出），并在 Kernel、Document、Canvas Fragment、Interaction、Layout 与 SVG Renderer 之间建立原子一致的折点模型：

1. **纯算法边路由包（`@nodebraid/edge-routing`）**：
   - 零 Runtime、零 DOM 依赖，支持 `'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid'` 四种路由策略、端口出射法向、折点约束、平行分道与自环路径。
   - 统一输出冻结的 `segments`、`arrow`、`sourceHandle`、`targetHandle`、`labelPoint` 与 `bounds`，并提供 `distanceToEdgeRoute()` 与纯 SVG 路径字符串格式化辅助函数，确保渲染与命中共享同一确定性几何事实源。
2. **Kernel 折点模型与 History 对齐**：
   - `@nodebraid/kernel` 的 `CanvasEdge` 新增可选 `readonly waypoints?: readonly Point[]`（绝对世界坐标中间点；空数组归一化为省略，深冻结且单次读取于 `edge.data` 之前）；`GraphIssue` 新增 `INVALID_WAYPOINT` 校验有限坐标。
   - `@nodebraid/plugin-history` 的边等值比较同步纳入 `waypoints`，保持历史折叠与净零判定一致。
3. **Document v2 与向后兼容（修订 ADR-0084）**：
   - `@nodebraid/document` 的 `serializeCanvasDocument` 升级输出 `version: 2`（非空 `waypoints` 随 Edge 序列化，空数组省略）。
   - `deserializeCanvasDocument` 同时接受 `version: 1`（严格拒绝 v1 中的 `waypoints` 字段）与 `version: 2`（校验可选 `waypoints` 并经由 Kernel 校验有限坐标），拒绝其他版本号。
4. **跨插件折点联动与单步 Undo（扩展 ADR-0025）**：
   - `@nodebraid/canvas-fragment` 捕获、校验并在 `materializeCanvasFragment` 时按偏移量平移片段内边的 `waypoints`，使 `@nodebraid/plugin-duplicate-selection` 与 `@nodebraid/plugin-clipboard` 自动一致支持折点平移。
   - `@nodebraid/plugin-interaction` 的 `moveNodesCommand` 在单次原子事务内平移两端（含自环）同时移动的边折点；仅移动一端时保留中间折点。`reconnectEdgeCommand` 在改接成功时原子清空 `waypoints`。
   - `@nodebraid/plugin-layout` 在 `mode: 'full'` 全量布局的同一原子事务内清空已失效的手动 `waypoints`（增量布局保持原折点），使单步 Undo 可完整恢复原节点位置与原折点。
5. **SVG Renderer 接入与自环支持（修订 ADR-0048、ADR-0089）**：
   - `@nodebraid/renderer-svg` 接入 `@nodebraid/edge-routing`，`SvgEdgePath` 扩展为 `'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid'`，支持带折点边、避障路径与自环边，不再以 `UNSUPPORTED_SELF_LOOP` 拒绝自环；同时在 `node-drag` 预览期实时平移双端同时拖动的边折点。
   - 默认无 `edges` 配置下，无折点的普通非自环边继续保持 `<line>` DOM 契约以维持向后兼容；自环或带折点的边通过共享路由几何投影为 `<path>` 并参与同一语义命中与手柄计算。
