---
status: accepted
---

# 在独立插件中拥有节点成组、解组与重设父级命令

独立工作区包 `@nodebraid/plugin-grouping` 注册 `groupNodesCommand`（`'grouping.group'`）、`ungroupNodeCommand`（`'grouping.ungroup'`）与 `reparentNodesCommand`（`'grouping.reparent'`），并提供纯几何辅助函数 `computeGroupBounds(nodes, padding?)` 与结构化错误 `GroupingError`（`domain: 'plugin.grouping'`，`code: 'INVALID_INPUT' | 'STALE_TARGET' | 'TARGET_CONFLICT' | 'CYCLE_DETECTED'`）。`groupingPlugin` 只依赖 `{ kernel: kernelService, commands: commandService }`，不依赖 Session、Interaction 或 Renderer；由 `@nodebraid/core` 重导出，但不自动打包进 `@nodebraid/preset-basic`，以便不需要分组能力的应用保持最小装配。

节点位置继续遵守绝对世界坐标约定，不引入父容器局部坐标系，也不将 `parentId` 解释为 Renderer scene 嵌套。`computeGroupBounds` 只消费带有限位置与非负尺寸的成员节点，返回冻结的 `{ position, size }`，由应用自主构造容器 Node 的 `id`、`type` 与不透明 `data`。

三条命令沿用 ADR-0072 与 ADR-0087 的精确源实体身份守卫，不采用全局 revision 锁：

- `groupNodesCommand` 在单次同步 Transaction 内校验 `groupNode.id` 未使用（冲突抛 `TARGET_CONFLICT`）、所有成员与跨层判断所依赖的中间祖先及可选 `groupNode.parentId` 与 `evidence` 精确同源（漂移抛 `STALE_TARGET`）、且新容器不引入父子环（成环抛 `CYCLE_DETECTED`）；仅将成员集合中的顶层根节点的 `parentId` 设为 `groupNode.id`，保留成员内部既有子分组，并在同一事务内新增容器与更新成员。
- `ungroupNodeCommand` 在单次同步 Transaction 内校验容器、直接子节点闭包与关联边闭包与 `evidence` 精确同源（漂移抛 `STALE_TARGET`）；当容器仍有 incident Edge 且 `removeIncidentEdges` 为 `false`（默认）时以 `TARGET_CONFLICT` 拒绝，为 `true` 时先按规范 ID 顺序移除容器关联边；将全部直接子节点提升到容器的 `parentId`（或根级）且保持绝对世界坐标与孙节点关系不变，再移除容器。
- `reparentNodesCommand` 在单次同步 Transaction 内校验目标节点与目标父节点同源，并在实时 Transaction 图上检查自引用与任意长度父子环（成环抛 `CYCLE_DETECTED`），仅替换 `parentId` 实际变化的目标节点并保持绝对世界坐标不变；全部目标净无变化时返回 `null`，不推进 revision 或 History。

所有实际变更均在单次原子 Transaction 中提交，因此天然进入既有 History 支持单步 Undo/Redo；无关提交不阻塞执行。Kernel 结构校验、取消信号与输入访问器异常保留原错误。
