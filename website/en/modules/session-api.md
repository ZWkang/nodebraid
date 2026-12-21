---
title: '@nodebraid/session-api'
description: Renderer-independent Selection, Viewport, and Session Snapshot value contracts plus pure geometry and Viewport helpers.
---

# `@nodebraid/session-api`

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

`@nodebraid/session-api` defines the immutable value shapes of a Session together with pure geometry and Viewport helpers following ADR-0018 logical screen units and ADR-0027 top-left world coordinates. It lets applications, Runtime Plugins, and Renderer contracts share one coordinate model without pulling the Plugin Host or mutation capabilities into a lower-level API.

::: info Current status
Implemented. This package provides immutable value contracts and pure geometry/Viewport helpers; it does not create a Session, inject `targetSize` into `SessionService`, or own any Runtime lifecycle.
:::

## The problem it solves

Renderers and applications need to read Selection and Viewport and perform world/screen coordinate conversion, anchored zoom, Fit View, node centering, and minimap projection without depending on the Session Service, Plugin Host, or duplicating coordinate math in application code. `@nodebraid/session-api` provides the shared value contracts and pure helpers.

## When to use it

- Build a Renderer Provider, serialization adapter, or pure function that describes the current Session Snapshot.
- Compute `worldToScreen` / `screenToWorld`, visible world rects, node bounds, anchored zoom, point centering, and Fit View transforms in applications or renderers.
- Give Runtime, Interaction, and Renderer packages one shared source for `Viewport`, `WorldRect`, and `ScreenPoint`.
- Define a readonly external Store snapshot type for a framework adapter.

## What it provides

Value contracts:

| Type                      | Semantics                                                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `SelectionSnapshot`       | Sets of currently selected NodeIds and EdgeIds; array order is deterministic only and expresses neither a primary item nor selection order |
| `Viewport`                | A logical `{ x, y, zoom }` view transform; browser Providers interpret x/y as CSS pixels                                                   |
| `SessionSnapshot`         | Immutable local view state composed of one Selection Snapshot and one Viewport                                                             |
| `ScreenPoint`             | Logical screen coordinates `{ x, y }` without device pixel ratio or backing-store scaling                                                  |
| `WorldRect`               | Direction-independent world-space rectangle `{ x, y, width, height }`                                                                      |
| `ZoomLimits`              | Optional caller-owned `{ minZoom?: number; maxZoom?: number }` bounds                                                                      |
| `ViewportTranslateExtent` | Bounds `{ minX, minY, maxX, maxY }` for logical screen translation offsets (`Viewport.x` and `Viewport.y`)                                 |
| `ViewportConstraints`     | Combines optional `zoomLimits?: ZoomLimits` and `translateExtent?: ViewportTranslateExtent`                                                |
| `FitViewportOptions`      | `ZoomLimits & { padding?: number }` with `padding` defaulting to `0`                                                                       |

Pure geometry and Viewport helpers (each returns a frozen value and normalizes `-0` to `0`):

- `clampViewport(viewport, constraints?)`: validates and clamps a `Viewport` against `ViewportConstraints` (`zoomLimits` and `translateExtent`);
- `createWorldRect(start, end)`: builds a direction-independent `WorldRect` from two world points;
- `worldToScreen(point, viewport)` / `screenToWorld(point, viewport)`: converts between world and logical screen space under ADR-0018 `screen = world * zoom + offset`;
- `getVisibleWorldRect(viewport, targetSize)`: computes the visible world rectangle for a logical target size;
- `getNodesBounds(nodes)`: computes ADR-0027 top-left node bounds, returning `null` for an empty array;
- `zoomViewportAtPoint(viewport, anchor, factor, limits?)` / `zoomViewportAtCenter(viewport, targetSize, factor, limits?)`: zooms while keeping the anchored world point fixed;
- `centerViewportOnPoint(viewport, point, targetSize)`: centers a world point in the target while preserving zoom;
- `fitViewportToRect(rect, targetSize, options?)` / `fitViewport(nodes, targetSize, options?)`: fits and centers a world rectangle or node list with optional `padding` and `ZoomLimits`; empty node lists return `null`, and zero-extent rects center safely at `maxZoom ?? 1` (clamped by `minZoom` when specified).

## Dependencies and composition

This package depends only on types from `@nodebraid/kernel` (`NodeId`, `EdgeId`, `Point`, `Size`, `CanvasNode`). It does not depend on `@nodebraid/plugin-kernel`, `@nodebraid/runtime-cordis`, or `@nodebraid/core`.

- [`@nodebraid/plugin-session`](/en/modules/plugin-session) uses these types to provide mutation, validation, subscriptions, and Activation lifecycle.
- [`@nodebraid/interaction-api`](/en/modules/interaction-api) re-exports `WorldRect` and `createWorldRect` in place.
- [`@nodebraid/renderer-api`](/en/modules/renderer-api) uses the same `SessionSnapshot` and re-exports `ScreenPoint` in place.
- [`@nodebraid/core`](/en/modules/core) re-exports all types and helpers without symbol collisions.

## Public entry points

```ts
import { fitViewport, screenToWorld, worldToScreen, type SessionSnapshot } from '@nodebraid/session-api';

const snapshot: SessionSnapshot = {
  selection: { nodeIds: [], edgeIds: [] },
  viewport: { x: 0, y: 0, zoom: 1 },
};

const screen = worldToScreen({ x: 100, y: 50 }, snapshot.viewport);
const world = screenToWorld(screen, snapshot.viewport);
const fitted = fitViewport([], { width: 800, height: 600 });
```

Constructing a plain object matching an interface does not automatically freeze or validate it. The pure helpers validate inputs at their boundary and throw `RangeError` for non-finite values, `zoom <= 0`, `factor <= 0`, `targetSize <= 0`, `padding < 0`, `padding * 2 >= targetSize`, `minZoom <= 0`, `maxZoom <= 0`, or `minZoom > maxZoom`.

## State and lifecycle semantics

- `SessionSnapshot` carries no Document revision and exposes no mutation method.
- The Node and Edge arrays in Selection represent set membership. The Session implementation owns deterministic sorting, deduplication, existence validation, and immutable freezing.
- Viewport follows `screen = world × zoom + offset`; `@nodebraid/session-api` never hardcodes product zoom limits or default padding (`padding` defaults to `0`).
- The value contracts and pure helpers have no Activation, Service handle, subscription, cleanup, or reactivation semantics.
- Snapshots produced by the official `plugin-session` preserve the root reference while the logical value is unchanged, enabling reference comparison in external Store adapters. That behavior belongs to the Runtime Plugin, not to these contracts.

## Limitations and non-goals

- Does not export `sessionPlugin`, `sessionService`, setters, subscribers, or structural errors, and does not inject `targetSize` into `SessionService`.
- Does not validate that Selection references the current Canvas View.
- Does not define a primary item, selection order, hover, focus, preselection, drag state, or tool state.
- Does not hardcode product zoom ranges or default padding, and does not interact with `devicePixelRatio` or a Renderer backing store.
- A Session Snapshot is not a Document Snapshot, Renderer Snapshot, or persistent user session.

## Verification evidence

- [Public exports](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/src/index.ts) export the Session value types and pure geometry/Viewport helpers.
- [Value-contract source](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/src/contracts.ts) and [geometry implementation](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/src/geometry.ts) establish logical screen units, top-left world coordinates, `-0` normalization, and `RangeError` validation.
- [Package behavior tests](https://github.com/ZWkang/nodebraid/blob/main/packages/session-api/tests/geometry.test.ts) cover coordinate conversion, node bounds, anchored zoom, centering, and Fit View edge cases without starting a Runtime.
- ADR-0035 places Session value contracts outside the Runtime Plugin, while ADR-0017, ADR-0018, and ADR-0027 establish Selection, Viewport, and Node position semantics respectively.
