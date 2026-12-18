### Spec Compliance Review — Issue #257 (`f3f29656`)

**(a) Missing or partial requirements**
None. All confirmed spec items (Issue #257 & comment #7836568549) are implemented across `docs/adr/0123-add-runtime-decorations-and-svg-background-edge-styling.md`, `@nodebraid/renderer-api`, `@nodebraid/plugin-renderer`, `@nodebraid/renderer-svg`, `@nodebraid/core` re-exports, `CONTEXT.md`, package READMEs, bilingual `website/` docs, and unit/browser verification suites.

**(b) Unrequested behaviour (scope creep)**
None. All 47 changed files remain strictly within scope; `packages/plugin-interaction`, `packages/interaction-api`, `packages/preset-basic/src`, `packages/renderer-canvas2d`, `packages/plugin-arrange`, and `examples/app` are untouched, and the three mock updates in `packages/adapter-react` and `packages/preset-basic/tests/lifecycle.test.ts` minimally satisfy the expanded `RendererService` interface.

**(c) Implemented but looks wrong**
None. The previous finding in `packages/renderer-svg/src/edge-geometry.ts` is resolved: `createEdgeGeometry()` now passes `{ arrowLength: 0, arrowHalfWidth: 0 }` to `routeEdge()` for `arrow: 'none' | 'start'`, retains `startArrow` on `EdgeGeometry` for `'start' | 'both'`, and includes `startArrow` in `distanceToEdge()`, with matching unit (`packages/renderer-svg/tests/decorations-background-edge-style.test.ts`) and browser `hitTest` assertions (`packages/renderer-svg/browser-tests/decorations-background-edge-style.entry.ts`). The amended `plugin-renderer` deferred notification, plain-object validation, badge coordinate clamping, and unbadged-drag overlay skip also preserve all spec contracts.