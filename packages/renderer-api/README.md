# @nodebraid/renderer-api

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/renderer-api) · [简体中文](https://zwkang.github.io/nodebraid/modules/renderer-api)

NodeBraid-owned, backend-neutral Renderer contracts.

The package defines semantic Document and Session updates, read-only Projection
Snapshots and Overlay Geometry queries (`node`, `edge-label`, `port`),
normalized input (pointer, pointer leave, double-click, context menu, wheel,
keyboard with optional `isComposing`, and logical focus), hit testing, input and
narrow semantic cursor (`RendererCursor`) control, Renderer factories, and
structured
Renderer errors. Hit Result includes NodeBraid-owned Node-level Connection
Anchors without exposing backend handles. It contains no DOM, SVG, Canvas,
Konva, Pixi, Cordis, or framework types.
