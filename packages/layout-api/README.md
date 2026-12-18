# @nodebraid/layout-api

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/layout-api) · [简体中文](https://zwkang.github.io/nodebraid/modules/layout-api)

Provider-neutral Layout contracts and validation for NodeBraid.

The package projects a committed Canvas View into an immutable Layout Input, defines asynchronous Layout Engines, and validates Layout Proposals before they reach a Runtime Transaction. Node positions use the top-left corner of Node bounds in absolute world coordinates.

The package supports whole-canvas and subset (`nodeIds`) full and incremental requests, multi-level `parentId` nested graph projection, optional port side/order/offset projection (`ports` / `getNodePorts`), Fixed Node constraints, explicit static and config-resolved capabilities (`resolveCapabilities`), cooperative cancellation, and strict Proposal validation (positions, adaptive container `sizes`, and `edgeWaypoints`). When port projection is omitted, ordinary and Port-qualified Edges project to flat Node topology without requiring a Port Plugin. Missing Node Sizes are rejected. Proposal preview, caching, and persistence remain outside this package.

## Development

```bash
bun run --filter '@nodebraid/layout-api' typecheck
bun run --filter '@nodebraid/layout-api' test
bun run --filter '@nodebraid/layout-api' build
```

## License

[MIT](./LICENSE)
