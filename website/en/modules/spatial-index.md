---
title: '@nodebraid/spatial-index'
description: NodeBraid's zero-runtime, zero-DOM incremental AABB spatial index and deterministic range-query contract.
---

# `@nodebraid/spatial-index`

`@nodebraid/spatial-index` is a side-effect-free leaf package with zero runtime and zero DOM dependencies. It provides a reusable 2D axis-aligned bounding-box (AABB) spatial index for fast rectangle and tolerance-aware point queries with deterministic canonical ID ordering.

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## The problem it solves

At thousands of Nodes and Edges, linear scans for region queries and hit-testing become a primary bottleneck. `@nodebraid/spatial-index` isolates spatial lookup into a pure derived structure outside Kernel's authoritative state and concrete Renderer DOM trees:

- standardizes `WorldBounds` (`minX/minY/maxX/maxY`) and `SpatialEntry<Id>` bounds contracts;
- supports both batch `bulkLoad()` and incremental `insert()`, `update()`, `remove()`, and `clear()`;
- uses closed-interval intersection semantics that handle negative coordinates, zero-area point/line bounds, and non-negative point tolerances;
- returns every query result in canonical ascending UTF-16 ID order, matching a brute-force scan 100%.

## When to use it

- Accelerate candidate broad-phase filtering for hit testing or viewport culling in a concrete Renderer such as [`@nodebraid/renderer-svg`](/en/modules/renderer-svg).
- Lazily build revision-bound Node spatial queries in pure graph layers such as [`@nodebraid/kernel`](/en/modules/kernel).
- Run fast, deterministic 2D spatial lookups over application-defined world bounds in plugins or tools.

Ordinary applications can import the same re-exports through [`@nodebraid/core`](/en/modules/core). Lower-level modules that want zero Runtime dependencies should depend on `@nodebraid/spatial-index` directly.

## What it provides

- `createSpatialIndex<Id extends string = string>()`: creates an empty incremental `SpatialIndex<Id>`.
- `WorldBounds`: closed-interval axis-aligned world bounds with finite `minX <= maxX` and `minY <= maxY`.
- `SpatialEntry<Id>`: an indexed entry binding a non-empty string `id` to its `bounds`.
- `SpatialIndex<Id>`: synchronous `insert`, `update`, `remove`, `bulkLoad`, `queryRect`, `queryPoint`, and `clear` operations.

## Dependencies and composition

```text
@nodebraid/kernel ─────────▶ @nodebraid/spatial-index
@nodebraid/renderer-svg ───▶ @nodebraid/spatial-index
@nodebraid/core ───────────▶ re-export only
```

This package has no runtime or DOM dependencies and knows nothing about Kernel Documents, Sessions, the Plugin Host, or concrete render trees. Callers decide when to build, incrementally update, or discard an index; entries are derived acceleration state and caller-supplied objects are never mutated.

## Public entry points

| Category | Public entry points                           |
| -------- | --------------------------------------------- |
| Factory  | `createSpatialIndex`                          |
| Types    | `WorldBounds`, `SpatialEntry`, `SpatialIndex` |

The package has one public subpath: `@nodebraid/spatial-index`.

```ts
import { createSpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';

const index = createSpatialIndex<string>();
index.bulkLoad([
  { id: 'b', bounds: { minX: 100, minY: 0, maxX: 180, maxY: 60 } },
  { id: 'a', bounds: { minX: 0, minY: 0, maxX: 80, maxY: 60 } },
]);

const rect: WorldBounds = { minX: -10, minY: -10, maxX: 120, maxY: 40 };
console.log(index.queryRect(rect)); // ['a', 'b']
console.log(index.queryPoint({ x: 90, y: 30 }, 10)); // ['a', 'b']
```

## Behavior and error semantics

- **Closed-interval intersection**: two bounds intersect if and only if `a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY`; zero-area points/segments, negative coordinates, and touching boundaries match.
- **Single-read boundary and input isolation**: public methods synchronously capture and copy numeric bounds so later external mutations cannot corrupt index invariants.
- **Explicit validation and atomicity**: non-object inputs, empty IDs, non-finite coordinates, inverted bounds (`min > max`), or negative tolerances throw `TypeError` / `RangeError` synchronously; `bulkLoad()` leaves the existing index untouched if any entry is invalid.
- **Deterministic ordering**: `queryRect()` and `queryPoint()` return fresh arrays sorted in canonical ascending UTF-16 code-unit order.

## Limitations and non-goals

- Does not own authoritative graph state, serialization, persistence, or cross-process synchronization.
- Does not depend on the DOM, SVG, Canvas, or curve geometry; callers supply conservative AABBs for complex Edges and perform exact narrow-phase geometry checks after broad-phase filtering.
- Does not expose internal tree nodes or splitting parameters, and does not provide asynchronous indexing APIs.

## Verification evidence

- `packages/spatial-index/tests/index.test.ts` runs edge-case and differential fuzz tests verifying 100% parity against brute-force scans across `insert`, `update`, `remove`, `bulkLoad`, `queryRect`, `queryPoint`, and `clear`, including negative coordinates, zero-area bounds, tolerance point queries, and extreme coordinates.
- `packages/spatial-index/tests/types.test.ts` verifies generic `Id` preservation and readonly contract types.
- `tests/boundary-reads.test.ts` verifies single-read boundary semantics for caller-supplied inputs.
- Declaration isolation checks verify that built outputs stay zero-dependency and standalone outside a workspace.
