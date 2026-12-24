# @nodebraid/renderer-api

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/renderer-api) · [简体中文](https://zwkang.github.io/nodebraid/modules/renderer-api)

NodeBraid-owned, backend-neutral Renderer contracts.

The package defines semantic Document and Session updates, decoupled runtime
Decoration value contracts (`NodeDecoration`, `EdgeDecoration`,
`WorldDecoration`, `DecorationLayerInput`, `DecorationLayerSnapshot`,
`DecorationSnapshot`, and optional `CanvasRenderer.updateDecorations?`),
read-only Projection Snapshots and Overlay Geometry queries (`node`,
`edge-label`, `port`), normalized input (pointer, pointer leave, double-click,
context menu, wheel, keyboard with optional `isComposing`, and logical focus),
hit testing, input and narrow semantic cursor (`RendererCursor`) control,
Renderer factories, and structured Renderer errors (including
`INVALID_DECORATION_SNAPSHOT`). Hit Result includes NodeBraid-owned Node-level
Connection Anchors, Edge Endpoints, Edge Waypoints (`edge-waypoint`), and four-corner Resize Handles (`ResizeHandle`: `'nw' | 'ne' | 'se' | 'sw'`) without exposing backend handles. It contains no DOM, SVG,
Canvas, Konva, Pixi, Cordis, or framework types.
