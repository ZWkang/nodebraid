---
title: '@nodebraid/plugin-grouping'
description: 无 Session 依赖的节点成组、解组、重设父级命令与世界包围盒辅助函数。
---

# `@nodebraid/plugin-grouping`

::: warning Package 尚未公开发布
该名称表示源码模块边界，不代表可以从 npm 安装。按 [Quick Start](/guide/quick-start) 使用源码。
:::

`groupingPlugin` 只依赖 Kernel 与 Command（不依赖 Session，也不自动打包进 `@nodebraid/preset-basic`），注册 `groupNodesCommand`（`'grouping.group'`）、`ungroupNodeCommand`（`'grouping.ungroup'`）与 `reparentNodesCommand`（`'grouping.reparent'`），并导出纯几何辅助函数 `computeGroupBounds(nodes, padding?)` 与结构化错误 `GroupingError`。该包同时由 `@nodebraid/core` 重导出。

```ts
const snapshot = kernel.read().snapshot;
const members = [snapshot.nodes[0]!, snapshot.nodes[1]!];
const bounds = computeGroupBounds(members, { top: 40, right: 20, bottom: 20, left: 20 });
await commands.execute(groupNodesCommand, {
  groupNode: { id: nodeId('group-1'), type: 'group', ...bounds, data: null },
  nodeIds: members.map((node) => node.id),
  evidence: snapshot,
});
```

- `computeGroupBounds(nodes, padding?)`：从带尺寸成员节点计算冻结的 `{ position, size }` 世界包围盒与可选统一或分边内边距，供应用构造容器 Node。
- `groupNodesCommand`：校验 `groupNode.id` 未使用、成员及跨层依赖祖先与 `evidence` 精确同源且不成环，在单次原子 Transaction 中新增容器并仅将成员集合中的顶层根节点 `parentId` 设为 `groupNode.id`（保留内部既有子分组）。
- `ungroupNodeCommand`：校验容器、直接子节点闭包与关联边闭包同源，将直接子节点提升到容器的 `parentId`（或根级）并保持绝对世界坐标不变；默认保留安全约束，容器存在关联边且未传 `removeIncidentEdges: true` 时以 `GroupingError / TARGET_CONFLICT` 拒绝。
- `reparentNodesCommand`：校验目标与目标父节点同源并在实时图上验证无环约束，原子更新 `parentId` 并保持绝对世界坐标不变；净无变化返回 `null`。

所有实际变更在单次原子 Transaction 内提交，天然支持既有 History 单步撤销与重做；目标、子节点或关联边发生并发变化时以 `GroupingError / STALE_TARGET` 拒绝，无关提交不阻塞执行。

公共 Host/Kernel/Command/History 测试覆盖成组、解组、关联边策略、重设父级、环检测、并发冲突、净零与取消。运行：

```sh
bun run --filter '@nodebraid/plugin-grouping' test
```
