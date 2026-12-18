# @nodebraid/layout-elk

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/layout-elk) · [简体中文](https://zwkang.github.io/nodebraid/modules/layout-elk)

ELK Layout Provider for NodeBraid.

The Provider implements deterministic layout with `elkjs` and exposes algorithm-accurate capabilities via `resolveCapabilities(config)`. ELK Layered supports multi-level nested compound graphs (world-space positions and adaptive container `sizes`), subset bounding-box anchoring, 4-side port-aware placement and ordering, and optional edge waypoint extraction (`emitWaypoints: true`). ELK Stress supports incremental layout, subset layout, and Fixed Node constraints, restoring ELK's component-local translation to NodeBraid absolute world coordinates only when every Fixed Node proves the same translation.

`randomSeed` accepts safe integers and defaults to the fixed seed `1`. An explicit `0` also uses `1`, so identical input and configuration remain deterministic. Nonzero signed 32-bit integer seeds (`[-2147483648, 2147483647]`) are passed through unchanged; safe integers outside signed 32-bit range are deterministically folded into a nonzero signed 32-bit integer for `elkjs`.

`createElkLayoutEngine(options)` supports optional Web Worker offloading (`workerFactory`) with immediate Worker termination on `AbortSignal`, as well as custom ELK instances (`elkFactory`). Initialization failures clear the cached loader promise so subsequent retries succeed. The default `elkLayoutEngine` export uses ELK's bundled in-process implementation with Bun loader compatibility.

## Development

```bash
bun run --filter '@nodebraid/layout-elk' typecheck
bun run --filter '@nodebraid/layout-elk' test
bun run --filter '@nodebraid/layout-elk' build
```

## License

[MIT](./LICENSE)
