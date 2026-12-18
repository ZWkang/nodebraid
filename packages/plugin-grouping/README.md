# @nodebraid/plugin-grouping

Headless Node grouping, ungrouping, and reparenting through the existing Command,
Kernel and History seams. Install `groupingPlugin` with Kernel and Command (no
Session dependency). The package is also re-exported by `@nodebraid/core` and is
not bundled into `@nodebraid/preset-basic`.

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

`computeGroupBounds(nodes, padding?)` calculates a frozen world bounding box
(`{ position, size }`) with optional uniform or per-side padding from sized
member Nodes so applications can construct container Nodes without guessing
geometry.

`groupNodesCommand` (`'grouping.group'`) verifies that `groupNode.id` is unused
and that every member Node still matches `evidence` by exact identity. Only
top-level roots of the member set receive `parentId = groupNode.id`, preserving
internal nested sub-groups. Container creation and member reparenting commit in
one atomic Transaction.

`ungroupNodeCommand` (`'grouping.ungroup'`) verifies exact identity of the
container, its direct children closure, and its incident Edges closure. Direct
children are lifted to the container's `parentId` (or root level) while keeping
their absolute world coordinates unchanged. Incident Edges connected to the
container fail with `GroupingError / TARGET_CONFLICT` unless
`removeIncidentEdges: true` is passed, in which case they are removed in the
same Transaction.

`reparentNodesCommand` (`'grouping.reparent'`) verifies target Node and parent
identity along with live cycle constraints, updates `parentId` atomically while
preserving absolute world coordinates, and returns `null` on net-zero changes.

`GroupingError` uses domain `'plugin.grouping'` with codes `'INVALID_INPUT'`,
`'STALE_TARGET'`, `'TARGET_CONFLICT'`, and `'CYCLE_DETECTED'`. Unrelated commits
do not block execution.

Run `bun run --filter '@nodebraid/plugin-grouping' test` for real
Host/Kernel/Command/History tests; `build` also validates public declarations and
package-name imports. Packages are not yet published to npm.
