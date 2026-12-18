### Standards Review Report

What this change does: Adds a backend-neutral multi-contributor runtime decoration channel (`@nodebraid/renderer-api`, `@nodebraid/plugin-renderer`) and implements SVG in-place decoration projection, optional world-aligned background grid/dots, extended edge styling/arrows/multiline pill labels, and entity type attributes in `@nodebraid/renderer-svg`.

Looks good. Ship.

What was checked at `f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84` (tree `e9a77666125a009ae4e1e7b01b8af497ff6bec27`):
- **All 4 prior Standards findings resolved cleanly:**
  1. `packages/plugin-renderer/src/renderer-plugin.ts:L146-151`, `L373-417`: `deliverDecorationSnapshotToRenderer()` captures `const snapshot = decorationSnapshot` before calling `renderer.updateDecorations?.(snapshot)` and records `snapshot.layers.length`; `flushDecorationNotifications()` defers subscriber callbacks until queued delivery succeeds and suppresses them on `SYNC_FAILED` (verified with regression test in `packages/plugin-renderer/tests/index.test.ts:L1850-1909`).
  2. `packages/plugin-renderer/src/decorations.ts:L369-373` and `packages/renderer-svg/src/svg-decorations.ts:L701-705`: `isPlainObject` enforces `prototype === Object.prototype || prototype === null`, rejecting `Date`/`Map`/`Set`/`Object.create({...})` while accepting `Object.create(null)` (covered in both test suites).
  3. `packages/renderer-svg/src/svg-renderer.ts:L1623`, `L2117-2124`: `hasDirtyBadgedNode()` skips rebuilding `.nodebraid-renderer-svg__decorations` on unbadged node drags when `!cullingBoundsChanged` (with browser DOM identity test).
  4. `packages/renderer-svg/src/edge-projection.ts:L101-104` and `packages/renderer-svg/src/svg-decorations.ts:L358-359`: replaced spread max with a loop and clamped badge coordinates via `clampFiniteCoordinate`.
- **Edge-arrow hit-testing alignment (`packages/renderer-svg/src/edge-geometry.ts:L409-429`, `L439-476`, `L612-616`):** suppresses end-arrow geometry (`arrowLength: 0, arrowHalfWidth: 0`) for `'none' | 'start'` and reuses `distanceToEdgeRoute(point, { segments: [], arrow: geometry.startArrow })` for start-arrow hits and bounds without duplicating triangle math.
- **Standards & boundaries:** declaration/type isolation in `renderer-api` and `plugin-renderer` intact, privacy redline clean across all 47 files (zero local paths/usernames/hostnames/emails), PR #327 in-place fast paths and O(1) idle skips preserved, and optional `CanvasRenderer.updateDecorations?` keeps `renderer-canvas2d` and all existing callers backward compatible.
- **Not checked:** full `bun run check` (delegated to `agents:run verify`).

Verdict: Ship.