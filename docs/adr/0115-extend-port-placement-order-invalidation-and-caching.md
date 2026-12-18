---
status: accepted
---

# 扩展 Port 方位、偏移、显式顺序、失效刷新与快照缓存

本决定扩展 [ADR-0081](./0081-resolve-ports-through-a-dedicated-capability.md) 与 [ADR-0082](./0082-split-port-connection-ownership-by-semantics.md)，并衔接 [ADR-0089](./0089-project-readable-edges-with-shared-svg-geometry.md) 的共享 SVG 连线几何；Port 仍不成为 Document 实体，也不脱离所属 Node 或独立持久化。

既往 `PortDefinition` 仅允许 `{ id, role }` 并强制按 `id` 字典序排列，且 SVG Provider 固定将 `target` 置于左边界、`source` 置于右边界，导致 `TB` / `BT` / `RL` 布局中连线绕行、多分支端口顺序被打乱，外部 Schema 变更也缺少刷新入口，且高频查询和快照读取重复线性扫描或重复求值。

因此做出如下演进：

1. **`@nodebraid/port-api` 契约与查询索引**：
   - 新增 `export type PortSide = 'top' | 'right' | 'bottom' | 'left'`，向后兼容地为 `PortDefinition` 增加可选只读字段：`side?: PortSide`（缺省沿用 `target -> 'left'`、`source -> 'right'`）、`offset?: number`（沿对应边轴向的归一化有限数 `[0, 1]`；缺省在同侧端口间按快照顺序 `(index + 1) / (count + 1)` 均匀分布）、`order?: number`（显式有限数值排序键）与 `label?: string`（纯文本标签）。
   - `getNodePortSnapshot` 与 `getPortDefinition` 针对深冻结且为纯数据属性的 `PortSnapshot` 通过 `WeakMap` 惰性构建 `Map` 索引，将查询降为常数时间，同时对可变、非冻结或带 accessor 的自定义输入安全回退，保持完全一致的返回值与首项命中语义。
2. **`@nodebraid/plugin-port` 校验、排序、失效刷新与缓存**：
   - `acceptPortDefinition` 对 `side`、`offset`（有限且 `0 <= offset <= 1`）、`order`（有限数）与 `label`（`string`）执行单次读取与严格边界校验，继续对非法值和未知自有字段抛出 `PortError('INVALID_PORT_DEFINITION')`，且不在输出对象上物化省略的可选键。
   - 单节点 Port 规范排序改为：先按显式 `order` 升序（有 `order` 的端口排在无 `order` 之前），相同 `order` 或均无 `order` 时按规范 `id` 升序，与 ADR-0081 既有行为 100% 兼容。
   - `PortService` 新增 `invalidate(): void`，递增 `generation`、清空快照缓存并经既有广度优先（BFS）通知队列通知订阅者，释放后抛出 `PortError('SERVICE_DISPOSED')`。
   - `PortService.snapshot(document)` 在完整输入捕获与校验后按 `(document.revision, generation)` 缓存已冻结的 `PortSnapshot`，相同版本与代次重复读取直接返回同一冻结引用而不重跑贡献求值；仅当求值完成且代次未被重入修改时写入缓存。
3. **`@nodebraid/renderer-svg` 四向端口投影与路由法向**：
   - `acceptPortSnapshot` 单次读取并校验可选字段、重复 `id` 及 `(order, id)` 规范顺序。
   - `port-geometry.ts` 依据解析后的 `side` 与 `offset` 计算四边世界坐标；`svg-projection.ts` 在端口 `<circle>` 输出稳定属性 `data-nodebraid-port-side`（并在设置 `label` 时输出 `data-nodebraid-port-label`），提交复用元素时经 `DomMutationJournal` 原子同步或清除。
   - `edge-geometry.ts` 在正交与贝塞尔路由、平行分道、连线／重连预览及方向箭头中统一遵循四向外法向量（`top: (0, -1)`、`right: (1, 0)`、`bottom: (0, 1)`、`left: (-1, 0)`）；未指定 `side` / `offset` 时几何、箭头与 DOM 行为与既有左右布局完全一致。
