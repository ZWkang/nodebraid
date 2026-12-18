# @nodebraid/plugin-layout

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/plugin-layout) · [简体中文](https://zwkang.github.io/nodebraid/modules/plugin-layout)

Runtime Command integration for NodeBraid Layout Engines.

`createLayoutPlugin()` statically binds one Layout Engine to one typed Command. The Command reads the current Canvas View, resolves capabilities (via `engine.resolveCapabilities` when present), checks cancellation and optional `concurrency` (`'first-commit-wins' | 'cancel-previous'`), computes and validates a Layout Proposal, rejects stale revisions, and applies changed Node positions, container `sizes`, and `edgeWaypoints` in one synchronous Transaction. A successful layout therefore produces at most one Canvas Commit and one History Entry.

Optional `nodeIds` supports subset layout without modifying unselected Nodes or external Edges. Optional `getNodePorts` / `getPortService` bridges enable `portAware: true` requests without requiring `@nodebraid/plugin-port` as a peer or Required Service. When `portAware` is omitted, Port-qualified graphs continue to use Node-topology layout. History provides one-step Undo/Redo for net changes; unchanged graphs return `null` without advancing revision or history. Endpoint edits advance Document revision and invalidate an in-flight Proposal; Port Contribution generation is not a Layout dependency.

The package provides no LayoutService, dynamic Provider Registry, or default Provider. Applications choose and install concrete Provider packages explicitly.

## Development

```bash
bun run --filter '@nodebraid/plugin-layout' typecheck
bun run --filter '@nodebraid/plugin-layout' test
bun run --filter '@nodebraid/plugin-layout' build
```

## License

[MIT](./LICENSE)
