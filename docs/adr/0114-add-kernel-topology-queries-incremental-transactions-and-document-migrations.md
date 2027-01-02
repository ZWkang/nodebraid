---
status: accepted
---

# 增强 Kernel 增量事务、图拓扑查询与 Document 上下文／版本迁移契约

本决定扩展 [ADR-0010](./0010-bind-canvas-query-to-snapshot-revision.md) 并显式修订 [ADR-0084](./0084-serialize-complete-documents-with-application-data-codecs.md)，同时严格保留 [ADR-0012](./0012-keep-domain-data-opaque-to-kernel.md) 的不透明 `data` 边界、既有 `CanvasSnapshot` 结构（`{ revision, nodes, edges }`）与既有 `CanvasQuery` 6 方法接口。

随着画布节点规模增长到数千至万级，以及工作流编排与序列化演进需求增多，原实现存在三类基础缺口：

1. `@nodebraid/kernel` 的每次 `transact()` 均全量复制 `nodes` / `edges` Map、全量重建并重排 `GraphIndex`、对全图执行 `validateGraph`（含全节点 `parentId` 环检测 DFS），并对全量 Snapshot 集合重排，使高频单节点移动或编辑 `data` 呈现 $O(V \log V + E \log d)$ 成本。
2. `@nodebraid/kernel` 仅提供 6 个单跳 `CanvasQuery` 方法，上层插件和工作流引擎反复各自实现祖先／子孙、前驱／后继、端口关联边、点对有向边、Kahn 拓扑排序、有向环检测与弱连通分量。
3. `@nodebraid/document` 在 `deserializeCanvasDocument` 中直接泄漏原生 `JSON.parse` 的 `SyntaxError`，不向应用 codec 提供实体上下文（`entity` / `id` / `type`），且缺少按版本递增链式演进旧版文档 envelope 的契约。

因此做出以下决策：

1. **Kernel 增量脏实体事务路径**：
   - `CanvasKernel.transact()` 改为按首次写入分别派生节点与边的分页有序表，并通过写时复制（Copy-on-Write）的 `GraphIndex.fork()` / `seal()` 仅在关系桶发生实际修改时复制受影响桶（并基于有序桶二分查找更新），未修改集合零重建。
   - `validateGraph` 基于“前一个已提交图必合法”的不变量，仅校验本次事务触及的实体、被删除 Node 的直接子 Node 与关联 Edge，并仅在存在 `parentId` 新增或变更时从变更节点出发执行 `parentId` 环检测。
   - 节点与边分别以规范 ID 排序的页目录作为唯一实体表。按页尾 ID 和页内 ID 两次二分查找。首次写复制目录，每页在同一事务内至多首次写时复制，溢出时分裂，删除后可与相邻页合并。提交后只读，后续版本仅共享页，不持有上一版目录或 View。单点替换的复制成本为 O(页数 + 页容量)，结构变更仍可能移动目录项。关系索引继续独立写时复制。
   - View 保留稳定、冻结的 `{ revision, nodes, edges }` 快照外壳。读取 View、快照外壳、revision 或 Query 不展开实体集合。两个可枚举的只读 getter 分别在首次读取时按页顺序生成并缓存真实冻结 Array，同一表的重复读取及未写入该表的后续版本共享引用。枚举取值、展开和序列化仍会承担完整读取成本。实体与同版 Query 引用一致，不透明 data 的所有权不变。
   - Kernel 通过模块私有 WeakSet 登记原始冻结 Commit，内部只读入口支持按规范顺序遍历实体、从指定 ID 之后遍历以及读取数量，不暴露页。Port 继续验证相邻 Snapshot 身份，仅在需要比较外部数组时读取兼容数组。两个官方 Renderer 仅对原始 Commit 且 before 快照与已验收原始基线严格同一的情况复用 ChangeSet，仍检查 revision、Session、Port 和投影约束。重置、包装/伪造的 Commit、跨来源基线继续完整捕获并校验。第三方 Renderer 收到的 View 和 Commit 接口不变。

2. **绑定 `CanvasView` 的纯图拓扑查询辅助函数（扩展 ADR-0010）**：
   - 保持 `CanvasQuery` 既有 6 方法接口零变更，避免破坏自定义 `CanvasView` stub；在 `@nodebraid/kernel`（并由 `@nodebraid/core` 重导出）提供 11 个接收 `CanvasView` 的纯确定性辅助函数，全部使用迭代算法避免深图调用栈溢出，返回冻结结果，并在未知 `NodeId` 时按既有约定抛出 `KernelError('ENTITY_NOT_FOUND')`：
     - 层级：`getNodeParent(view, id)`、`getNodeAncestors(view, id)`（从直接父节点向上至根的确定性父链顺序）、`getNodeDescendants(view, id)`（规范 `NodeId` 排序）、`getRootNodes(view)`（规范 `NodeId` 排序）。
     - 邻域与端口：`getPredecessors(view, id)`、`getSuccessors(view, id)`（去重、含自环、规范 `NodeId` 排序）、`getEdgesByPort(view, nodeId, portId)`（匹配 source/target 端口且去重自环、规范 `EdgeId` 排序）、`getEdgesBetween(view, sourceNodeId, targetNodeId)`（有向平行边、规范 `EdgeId` 排序）。
     - 拓扑与环：`topologicalSort(view)`（Kahn 算法，使用规范 `NodeId` 最小堆打破平局，返回冻结 `TopologicalSortResult { order, hasCycle, remaining }`）、`findDirectedCycles(view)`（迭代 Tarjan SCC + Johnson 初等有向环枚举，处理自环、平行边、重叠环与非连通图，每个环从最小 `NodeId` 起步并按字典序排序）、`getConnectedComponents(view)`（基于 Edge 的弱连通分量，各分量与外层均按最小 `NodeId` 规范排序）。

3. **Document 结构化 JSON 错包、实体上下文与版本迁移（修订 ADR-0084）**：
   - `CanvasDocumentError` 新增 `INVALID_MIGRATION` 错误码，并支持与 `KernelError` 一致的可选 `details` 和 `{ cause }` 构造参数。
   - `deserializeCanvasDocument` 将 `JSON.parse` 失败统一包装为 `CanvasDocumentError('INVALID_DOCUMENT', ...)`，并保留原始 `SyntaxError` 作为 `cause`（不再直接抛出裸 `SyntaxError`）。
   - 新增判别联合 `CanvasDocumentCodecContext`（`{ readonly entity: 'node'; readonly id: NodeId; readonly type: string } | { readonly entity: 'edge'; readonly id: EdgeId; readonly type: string }`），作为 `codec.encode(data, context?)` 与 `codec.decode(text, context?)` 的可选第二参数传递冻结上下文对象；既有单参 codec 与直接单参调用保持 100% 向后兼容，`serializeCanvasDocument` 保持 [ADR-0099](./0099-add-edge-waypoints-and-renderer-agnostic-edge-routing.md) 的 `version: 2` 线格式（含可选 `waypoints`）不变，反序列化原生兼容 `version: 1` 与 `version: 2`。
   - `deserializeCanvasDocument(text, codec, options?)` 新增可选 `DeserializeCanvasDocumentOptions`（`{ readonly migrations?: Readonly<Record<number, CanvasDocumentMigration>> }`）：
     - 在解析文本前对 `options`、`migrations`、规范安全整数版本键与处理函数执行单次捕获与严格校验，非法配置或未知选项键抛出 `INVALID_MIGRATION`。
     - 当解析出的 envelope 版本尚未达到当前最新受支持版本（`version: 2`）时，按版本号严格递增链式执行对应迁移（每次迁移输出均单次捕获自有键并保持 receiver），直至达到 `version: 2`（或在 `version: 1` 且未注册 `migrations[1]` 时保持原生 v1 兼容），随后再执行严格的 envelope、应用 `dataFormat` 与独立 Kernel 完整图校验，最后才调用 `codec.decode`。
     - 缺失迁移步骤仍抛出 `UNSUPPORTED_VERSION`；非递增、回退／环路、非法返回值或迁移回调异常均抛出 `CanvasDocumentError('INVALID_MIGRATION', ...)` 并保留原始异常作为 `cause`。

4. **显式非目标**：
   - 本决定不在 `CanvasSnapshot` 或序列化格式中新增 Document 级 `extensions` 字段，也不新增增量 `ChangeSet` 线协议；两者留待后续独立决策，避免破坏当前 `CanvasSnapshot` 契约与现有 Document 文件格式。
