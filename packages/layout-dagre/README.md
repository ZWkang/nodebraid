# @nodebraid/layout-dagre

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/layout-dagre) · [简体中文](https://zwkang.github.io/nodebraid/modules/layout-dagre)

Dagre Layout Provider for NodeBraid.

The Provider implements deterministic full and subset layout through `@nodebraid/layout-api`. It converts Dagre's center coordinates into NodeBraid's top-left absolute world coordinates, anchors subset layouts to their original bounding box, optionally extracts interior edge routing waypoints (`emitWaypoints: true`, default `false`), and supports empty graphs, zero-sized Nodes, disconnected components, parallel Edges, directed cycles, and self-loops.

Ordinary and Port-qualified Edges share the same Node-topology projection, retaining each Edge ID. Port-aware constraints and nested compound graphs are not supported by Dagre.

Dagre advertises `incremental: false, fixedNodes: false, selfLoops: true, nested: false, subset: true, ports: false, edgeRouting: true`. Use an Engine-specific typed Command through `@nodebraid/plugin-layout` when applying a Proposal to a Canvas Runtime.

## Development

```bash
bun run --filter '@nodebraid/layout-dagre' typecheck
bun run --filter '@nodebraid/layout-dagre' test
bun run --filter '@nodebraid/layout-dagre' build
```

## License

[MIT](./LICENSE)
