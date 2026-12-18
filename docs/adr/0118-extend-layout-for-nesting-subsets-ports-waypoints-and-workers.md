---
status: accepted
---

# 扩展 Layout 契约以支持嵌套复合图、子集布局、Port-aware 约束、边折点与 Web Worker 卸载

本决定扩展 [ADR-0019](./0019-separate-layout-computation-from-document-commit.md)、[ADR-0020](./0020-define-layout-contracts-outside-runtime.md)、[ADR-0021](./0021-reject-stale-or-incomplete-layout-proposals.md)、[ADR-0025](./0025-commit-each-layout-proposal-as-one-transaction.md)、[ADR-0026](./0026-validate-layout-contracts-at-their-ownership-boundaries.md) 与 [ADR-0099](./0099-add-edge-waypoints-and-renderer-agnostic-edge-routing.md)，并衔接 [ADR-0093](./0093-own-node-grouping-commands-in-dedicated-plugin.md)（分组容器 `parentId`）与 [ADR-0115](./0115-extend-port-placement-order-invalidation-and-caching.md)（四向 Port 方位与顺序），同时保持现有扁平图与调用方 100% 向后兼容：

1. **`@nodebraid/layout-api` 契约与边界校验扩展（由 `@nodebraid/core` 重导出，零新增外部依赖）**：
   - 新增 `LayoutPortSide = 'left' | 'right' | 'top' | 'bottom'` 与 `LayoutInputPort`（`{ id, side?, order?, offset? }`）；`LayoutInputNode` 可选投影 `parentId?: NodeId` 与规范排序后的 `ports?: readonly LayoutInputPort[]`；`LayoutInputEdge` 在显式开启端口投影时可选携带 `sourcePortId?: string`、`targetPortId?: string`，未提供端口投影时保持既有扁平输入结构完全不变。
   - `LayoutInputOptions` 新增可选 `nodeIds?: readonly NodeId[]`（局部子集布局：校验非空、合法、无重复且所有 Fixed Node 均在子集内，保留子集内父子关系与两端均在子集内的连线；未覆盖全图时在 `LayoutInput` 上标记 `isSubset: true`）以及 `ports` / `getNodePorts` 端口投影入口（二者互斥，单次读取并校验有限数值与唯一 `id`）。
   - `createLayoutInput` 放开首版 `UNSUPPORTED_NESTING` 硬拒，改为将 `parentId` 规范投影至 `LayoutInputNode`，由 `assertLayoutCapabilities` 统一依据引擎能力校验 `nested`、`subset` 与 `ports`。
   - `LayoutCapabilities` 保留既有必选字段 `{ incremental, fixedNodes, selfLoops }`，新增可选能力标记 `{ nested?, subset?, ports?, edgeRouting? }`（缺省按 `false` 处理，确保自定义 Engine 源码与运行期向后兼容）；`LayoutEngine` 与 `LayoutEngineDefinition` 新增可选 `resolveCapabilities?(config: Config): LayoutCapabilities`，在 `defineLayoutEngine` 与 Runtime 计算前精确解析算法级能力声明，不再静默高报。
   - `LayoutProposal` 保留既有 `{ sourceRevision, positions }`，新增可选 `sizes?: readonly LayoutNodeSize[]`（容器自适应尺寸）与 `edgeWaypoints?: readonly LayoutEdgeWaypoints[]`（候选边折点）。`validateLayoutProposal` 单次读取并严格校验节点／边存在性、无重复、有限非负尺寸与有限坐标，并按 ID 规范排序后深冻结。
2. **`@nodebraid/layout-elk` 复合图、Port-aware、子集、折点与 Worker 卸载**：
   - 修复 `elk-runtime.ts` 初始化失败后永久缓存 rejected Promise 的缺陷，失败时清理缓存以便后续重试。
   - 新增 `createElkLayoutEngine(options?: ElkLayoutEngineOptions)`，支持可选 `workerFactory`（基于 `elkjs/lib/elk-api.js` 将计算卸载到 Web Worker，在 `AbortSignal` 中止、错误或完成后立即安全终止 Worker，避免主线程阻塞与 Worker 线程泄漏）及可选 `elkFactory`（确定性测试与自定义运行环境，同样支持失败后重试）；默认导出 `elkLayoutEngine` 保持向后兼容。
   - 扩展 `ElkLayoutConfig` 支持可选 `hierarchyHandling`、`portConstraints`、`edgeRouting`、`containerPadding`（数值或四向内边距，默认各边 24）与 `emitWaypoints`（默认 `false`）。实现多层 `parentId` 嵌套复合图布局（输入世界坐标转父局部坐标，输出全体节点世界坐标 `positions` 与复合容器自适应 `sizes`）、四向 Port 方位与顺序映射（对齐 ADR-0115 轴向，修正 ELK `WEST` / `SOUTH` 顺时针索引方向）、子集包围盒锚定及可选边折点世界坐标提取。
   - 静态能力与 `resolveCapabilities(config)` 精确反映算法级支持：`layered` 声明 `incremental: false, fixedNodes: false, selfLoops: true, nested: true, subset: true, ports: true, edgeRouting: true`；`stress` 声明 `incremental: true, fixedNodes: true, selfLoops: true, nested: false, subset: true, ports: false, edgeRouting: false`（在 `stress` 下请求 `emitWaypoints: true` 显式抛出 `UNSUPPORTED_FEATURE`）。
3. **`@nodebraid/layout-dagre` 子集锚定与可选边折点**：
   - 声明 `nested: false, subset: true, ports: false, edgeRouting: true`；在 `isSubset: true` 时将结果锚定到子集原包围盒左上角以保持局部布局稳定与可重复幂等；新增可选 `emitWaypoints?: boolean`（默认 `false`），按需提取边内部折点并同步平移。
4. **`@nodebraid/plugin-layout` 并发策略、端口桥接与单事务原子提交**：
   - `CreateLayoutPluginOptions<Config>` 新增可选 `concurrency?: 'first-commit-wins' | 'cancel-previous'`（默认 `'first-commit-wins'`；`'cancel-previous'` 在新请求通过校验进入计算时自动中止同一 Activation 内的前一个在途任务，并在插件释放时清理在途任务）及可选 `getNodePorts` / `getPortService` 桥接（不引入 `@nodebraid/plugin-port` 作为必需依赖或 Required Service）。
   - `LayoutCommandInput<Config>` 新增可选 `nodeIds?: readonly NodeId[]` 与 `portAware?: boolean`（显式为 `true` 时消费端口投影）。
   - 在单次 `kernel.transact(..., { origin: 'layout', commandId })` 中原子应用变化的 `position`、容器 `size` 与 `edgeWaypoints`；省略 `edgeWaypoints` 时保留 ADR-0099 的 `full` 模式清理手工折点行为；子集布局只触碰子集内节点与两端均在子集内的连线；整体保持单步 Undo/Redo 与零净变化返回 `null`。
