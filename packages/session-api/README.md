# @nodebraid/session-api

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/session-api) · [简体中文](https://zwkang.github.io/nodebraid/modules/session-api)

Renderer-independent Session value contracts and pure geometry/Viewport helpers for NodeBraid.

The package owns immutable `SelectionSnapshot`, `Viewport`, `SessionSnapshot`, `ScreenPoint`, `WorldRect`,
`ZoomLimits`, `ViewportTranslateExtent`, `ViewportConstraints`, and `FitViewportOptions` types along with pure
ADR-0018/ADR-0027/ADR-0112 coordinate and viewport helpers (`createWorldRect`, `worldToScreen`, `screenToWorld`,
`getVisibleWorldRect`, `getNodesBounds`, `zoomViewportAtPoint`, `zoomViewportAtCenter`, `centerViewportOnPoint`,
`clampViewport`, `fitViewportToRect`, `fitViewport`) without depending on Plugin Host or Runtime Service lifecycle.
Product zoom limits, default padding, and Runtime mutation remain outside this package.
