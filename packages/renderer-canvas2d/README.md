# `@nodebraid/renderer-canvas2d`

Zero-dependency native HTML5 Canvas 2D Renderer Provider for `@nodebraid/renderer-api`.

> **Pre-release:** `@nodebraid/*` packages are not yet published to npm. Build and verify from a source checkout.

## What it provides

- Synchronous `createCanvas2dRenderer(config)` Factory directly satisfying `RendererFactory<Canvas2dRendererConfig>`
- Strict container `HTMLElement` Target ownership (creates and owns one `<canvas data-nodebraid-renderer-canvas2d-root>` child; rejects `HTMLCanvasElement` targets)
- HiDPI backing-store synchronization (`Math.round(cssWidth * dpr)` × `Math.round(cssHeight * dpr)` with `ctx.setTransform(dpr, 0, 0, dpr, 0, 0)`), `devicePixelRatio` / `maxDevicePixelRatio` control, and `ResizeObserver` tracking while keeping all public `ScreenPoint` / `ScreenRect` / `targetSize` values in logical CSS pixels
- Optional `requestAnimationFrame` frame coalescing (`frameBatching`, default `true`) while keeping `hitTest`, `getProjectionSnapshot`, and `resolveOverlayGeometry` synchronously up to date
- Spatial-index viewport-culled painting (`@nodebraid/spatial-index`, configurable CSS-pixel `overscan`, default `120`) and routed edges (`@nodebraid/edge-routing`)
- Synchronous Node-local `renderNode` painting hook isolated via `ctx.save()` / `ctx.restore()`, preserving rectangular Hit Test bounds and atomic rollback when `frameBatching: false`
- Full `@nodebraid/renderer-api` parity: 4-side Ports, Connection Anchors, selected-Edge endpoint reconnection handles, all `InteractionProjection` variants, semantic input + `InputDisposition`, `setCursor`, and non-fatal `contextlost` / `contextrestored` recovery

## Usage

```ts
import { createCanvas2dRenderer } from '@nodebraid/renderer-canvas2d';
import { createBasicCanvasPlugin, createPluginHost } from '@nodebraid/core';

const target = document.querySelector<HTMLElement>('#canvas');
if (!target) throw new Error('Missing canvas container.');

const host = createPluginHost();
const canvasPlugin = createBasicCanvasPlugin(createCanvas2dRenderer);
const installation = host.install(canvasPlugin, {
  target,
  frameBatching: true,
  maxDevicePixelRatio: 2,
});
await installation.whenActive();
```

## Verification

```bash
bun run --filter '@nodebraid/renderer-canvas2d' build
bun run --filter '@nodebraid/renderer-canvas2d' typecheck
bun run --filter '@nodebraid/renderer-canvas2d' test
bun run --filter '@nodebraid/renderer-canvas2d' test:browser
```
