---
title: '@nodebraid/plugin-grouping'
description: Session-free Node grouping, ungrouping, reparenting Commands, and world bounds helper.
---

# `@nodebraid/plugin-grouping`

::: warning Package is not publicly released
This is a source module boundary, not an npm installation instruction. Use the source [Quick Start](/en/guide/quick-start).
:::

`groupingPlugin` requires only Kernel and Command (no Session dependency, and not bundled into `@nodebraid/preset-basic`). It registers `groupNodesCommand` (`'grouping.group'`), `ungroupNodeCommand` (`'grouping.ungroup'`), and `reparentNodesCommand` (`'grouping.reparent'`), and exports `computeGroupBounds(nodes, padding?)` and `GroupingError`. `@nodebraid/core` re-exports the package.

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

- `computeGroupBounds(nodes, padding?)`: computes a frozen `{ position, size }` world bounding box with optional uniform or per-side padding from sized member Nodes so applications can construct container Nodes.
- `groupNodesCommand`: verifies that `groupNode.id` is unused, member Nodes and relied-upon intermediate ancestors match `evidence` by exact identity, and no parent cycle is introduced; adds the container and sets `parentId = groupNode.id` only on top-level roots of the member set (preserving nested sub-groups) in one atomic Transaction.
- `ungroupNodeCommand`: verifies exact identity of the container, its direct children closure, and its incident Edges closure; lifts direct children to the container's `parentId` (or root level) while keeping absolute world coordinates unchanged; rejects containers with incident Edges using `GroupingError / TARGET_CONFLICT` unless `removeIncidentEdges: true` is provided.
- `reparentNodesCommand`: verifies target and parent identity along with live cycle constraints, updates `parentId` atomically while preserving absolute world coordinates, and returns `null` when net-zero.

Every actual change commits in a single atomic Transaction and integrates with History for single-step Undo/Redo. Concurrent changes to targeted Nodes, children, or incident Edges fail with `GroupingError / STALE_TARGET`; unrelated commits do not block execution.

Public Host/Kernel/Command/History tests cover grouping, ungrouping, incident Edge policy, reparenting, cycle detection, stale-target rejection, net-zero handling, and cancellation:

```sh
bun run --filter '@nodebraid/plugin-grouping' test
```
