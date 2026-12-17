# @nodebraid/plugin-node-editing

Headless Node creation and source-guarded Node/Edge data editing through the
existing Command, Kernel and History seams. Install `nodeEditingPlugin` with
Kernel and Command; Basic Canvas Composition includes it. The package is also
exported by `@nodebraid/core`.

```ts
await commands.execute(createNodeCommand, { node });
const expectedNode = kernel.read().query.getNode(node.id);
if (!expectedNode) throw new Error('Node disappeared.');
await commands.execute(updateNodeDataCommand, { expectedNode, data: nextData });

const expectedEdge = kernel.read().query.getEdge(edge.id);
if (!expectedEdge) throw new Error('Edge disappeared.');
await commands.execute(updateEdgeDataCommand, { expectedEdge, data: nextEdgeData });
```

The application supplies IDs, types, geometry and immutable opaque data. Create
adds the complete Node in one Transaction and returns its Commit; it does not
change Selection. Update Node Data and Update Edge Data replace only `data`
(preserving all other fields, including Edge `source`/`target` endpoints with
`portId`, and `data` reference identity) and return `CanvasCommit | null`.
History records actual changes normally; `Object.is`-equal data is net zero.

Updates require the exact Node or Edge object read when editing began. Any
committed replacement of that Node (including position changes) or Edge
(including reconnection, removal or recreation) makes the edit stale; unrelated
commits do not. `NodeEditingError` with `STALE_NODE` or `STALE_EDGE` preserves
the current Document and History. Applications keep their draft, show the
conflict and offer an explicit reload. This is not a field merge or a global
revision lock.

Kernel validation, accessor exceptions and cancellation reasons retain their
original failures. Command registrations belong to the Plugin Activation.
Failures in downstream observers or rendering after a Commit do not undo it.

Run `bun run --filter '@nodebraid/plugin-node-editing' test` for real
Host/Kernel/Command/History tests; `build` also validates public declarations and
package-name imports. Packages are not yet published to npm.
