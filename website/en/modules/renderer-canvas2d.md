---
title: '@nodebraid/renderer-canvas2d'
description: A zero-dependency official Renderer Provider that projects NodeBraid Canvas semantics onto a native HTML5 Canvas 2D bitmap surface.
---

# `@nodebraid/renderer-canvas2d`

::: warning Package is not publicly released
This name describes the current source-module boundary; it does not mean the package can be installed from npm. Follow the source-based [Quick Start](/en/guide/quick-start) to verify it.
:::

## Problems it solves

`@nodebraid/renderer-canvas2d` is the second official concrete Renderer Provider for `@nodebraid/renderer-api`. Without adding any third-party graphics library, it projects Document, Session, Interaction Projections, Hit Testing, and standardized browser input onto a native HTML5 `<canvas>` 2D surface—proving that `@nodebraid/renderer-api` holds across non-DOM bitmap backends while delivering high-throughput rendering for thousands of Nodes and tens of thousands of Edges without DOM tree inflation.

## When to use it

- Your graph contains thousands of Nodes and tens of thousands of Edges and you want to avoid large SVG DOM trees and layout overhead;
- You want a second official backend with full semantic parity with [`@nodebraid/renderer-svg`](/en/modules/renderer-svg) by swapping only the `RendererFactory` passed to `createBasicCanvasPlugin(factory)`;
- You want to paint custom Node visuals directly with native `CanvasRenderingContext2D` (`renderNode`) while keeping NodeBraid's spatial-index hit testing, edge routing, overlay geometry, and input normalization.

If your application requires direct SVG DOM inspection or standalone vector SVG export, choose [`@nodebraid/renderer-svg`](/en/modules/renderer-svg).

## What it provides

- Synchronous `createCanvas2dRenderer(config)` Factory directly satisfying `RendererFactory<Canvas2dRendererConfig>`;
- Strict container ownership: accepts an application-owned container `HTMLElement` (rejects `HTMLCanvasElement`), creates and owns a single `<canvas data-nodebraid-renderer-canvas2d-root>` child, and never mutates external siblings;
- HiDPI surface management: synchronizes the physical backing store (`Math.round(cssWidth * dpr)` × `Math.round(cssHeight * dpr)`) with `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`, supports `devicePixelRatio` / `maxDevicePixelRatio` and `ResizeObserver`, and keeps all public `ScreenPoint`, `ScreenRect`, and `targetSize` values in logical CSS pixels;
- Optional `requestAnimationFrame` frame coalescing (`frameBatching`, default `true`): batches rapid visual updates into a single frame while `hitTest()`, `getProjectionSnapshot()`, and `resolveOverlayGeometry()` always read the latest synchronously accepted state immediately;
- Spatial-index viewport-culled painting via [`@nodebraid/spatial-index`](/en/modules/spatial-index) (configurable CSS-pixel `overscan`, default `120`) and fast spatial hit testing;
- Full routed edge support via [`@nodebraid/edge-routing`](/en/modules/edge-routing) (`straight`, `orthogonal`, `bezier`, `orthogonal-avoid`, self-loops, waypoints, parallel lanes, directional arrows, and labels);
- Full 4-side Ports, node-level Connection Anchors, selected-Edge endpoint reconnection handles, and all `InteractionProjection` variants (`node-drag`, `viewport-pan`, `connection-preview`, `edge-reconnection`, `box-selection`, `transient-overlay`);
- Synchronous Node-local `renderNode` painting hook isolated with `ctx.save()` / `ctx.restore()`, with atomic state and pixel rollback when `frameBatching: false`;
- Non-fatal `contextlost` / `contextrestored` recovery: calls `event.preventDefault()`, invokes optional `onContextLost` / `onContextRestored`, continues accepting semantic state updates while lost, and repaints the latest accepted state immediately upon restoration;
- Provider-specific `Canvas2dRendererError` (domain `'renderer.canvas2d'`) plus full structured `RendererError` semantics.

## Dependencies and composition

This package depends only on NodeBraid workspace value and protocol contracts (`@nodebraid/diagnostics`, `@nodebraid/edge-routing`, `@nodebraid/interaction-api`, `@nodebraid/kernel`, `@nodebraid/port-api`, `@nodebraid/renderer-api`, `@nodebraid/session-api`, `@nodebraid/spatial-index`), with zero third-party runtime dependencies. It does not depend on the Plugin Host, React Adapter, or `@nodebraid/core`.

Applications can invoke `createCanvas2dRenderer` directly or connect it to the Canvas Runtime via [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer) or [`@nodebraid/preset-basic`](/en/modules/preset-basic). NodeBraid does not select this Provider by default, and `@nodebraid/core` does not re-export it.

## Public entry points

```ts
import {
  createCanvas2dRenderer,
  Canvas2dRendererError,
  type Canvas2dContextRecoveryEvent,
  type Canvas2dDomEventPolicy,
  type Canvas2dEdgeConfig,
  type Canvas2dEdgePath,
  type Canvas2dEdgePresentation,
  type Canvas2dInputPolicies,
  type Canvas2dNodeRenderContext,
  type Canvas2dNodeRenderer,
  type Canvas2dRendererConfig,
  type Canvas2dRendererErrorCode,
} from '@nodebraid/renderer-canvas2d';

const target = document.querySelector<HTMLElement>('#canvas');
if (!target) throw new Error('Missing canvas container.');

const renderer = createCanvas2dRenderer({
  target,
  frameBatching: true,
  maxDevicePixelRatio: 2,
  overscan: 120,
  inputPolicies: {
    wheel: { preventDefault: true },
  },
});

try {
  // Deliver Document, Session, and Interaction projections through the Renderer contract.
} finally {
  await renderer.dispose();
}
```

## Lifecycle and error semantics

- `createCanvas2dRenderer(config)` performs single-read validation and rejects unknown keys (`Canvas2dRendererError('INVALID_CONFIG')`), non-container or disconnected targets (`INVALID_TARGET`), and double-mounted targets (`TARGET_OCCUPIED`);
- `dispose()` is terminal and idempotent: it cancels pending `requestAnimationFrame` callbacks, releases captured pointers, removes all DOM and context listeners, disconnects `ResizeObserver`, removes the owned `<canvas>`, and restores the container's original `tabindex` and inline `cursor`;
- In the Examples Application, `/canvas2d` runs the exact same Runtime, plugins, layout, and controls as `/basic-svg` by swapping only the `RendererFactory`.

## Verification evidence

- Unit tests lock down public types, `RendererFactory` compatibility, error domain/codes, and single-read config validation;
- Declaration isolation verifies public `.d.ts` files never leak `SVGElement`, `PointerEvent`, or third-party graphics library types;
- Real-Chromium browser suites verify target ownership and idempotent disposal, CDP HiDPI (`devicePixelRatio >= 2`) backing-store and logical coordinate alignment, `ResizeObserver` synchronization, `frameBatching` rAF coalescing with synchronous queries, `renderNode` state isolation and atomic rollback, non-fatal `contextlost`/`contextrestored` recovery, a 5,000-node / 10,000-edge benchmark against full-DOM SVG, and full cross-backend parity against `@nodebraid/renderer-svg` by swapping only the `RendererFactory`.
