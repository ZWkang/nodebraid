# @nodebraid/spatial-index

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/spatial-index) · [简体中文](https://zwkang.github.io/nodebraid/modules/spatial-index)

Zero-dependency incremental AABB spatial index for NodeBraid.

```ts
import { createSpatialIndex, type SpatialEntry, type SpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';
```

`createSpatialIndex()` constructs a pure, renderer-agnostic 2D axis-aligned bounding box index backed by a balanced R-tree with Sort-Tile-Recursive bulk loading and incremental insert, update, and remove operations.

Every `queryRect()` and `queryPoint()` call uses closed-interval intersection and returns matching identifiers in canonical ascending UTF-16 code-unit order.

## Development

Run package scripts from the monorepo root:

```bash
bun run --filter '@nodebraid/spatial-index' typecheck
bun run --filter '@nodebraid/spatial-index' test
bun run --filter '@nodebraid/spatial-index' build
```

## License

[MIT](./LICENSE)
