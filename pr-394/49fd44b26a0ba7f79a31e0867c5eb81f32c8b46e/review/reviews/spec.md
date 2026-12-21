## Independent Spec Compliance + PR Risk Review — Issue #390 (Round 2)

**Status:** `PASSED`

**Verified Review Identity:**
- Issue: `#390` (`fix(renderers): avoid spanning-coordinate overflow in hit-test, input-normalization, and svg-background`)
- Base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches `git merge-base`)
- Head: `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`
- Tree: `13c913c3e67120d0a2bc4767d7cb157edd3ab94e`
- Binary Patch SHA-256: `484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f`
- Changed files (8):
  - `packages/renderer-canvas2d/src/hit-test.ts`
  - `packages/renderer-canvas2d/src/input-normalization.ts`
  - `packages/renderer-canvas2d/tests/hit-test.test.ts`
  - `packages/renderer-svg/src/hit-test.ts`
  - `packages/renderer-svg/src/input-normalization.ts`
  - `packages/renderer-svg/src/svg-background.ts`
  - `packages/renderer-svg/tests/decorations-background-edge-style.test.ts`
  - `packages/renderer-svg/tests/hit-test.test.ts`

### Per-AC Verification Matrix

| AC | Spec Requirement | Status | Verification Evidence |
| --- | --- | --- | --- |
| **AC 1** | "`hitTestProjection` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` computes `worldPoint` and handle screen projections (ports, connection anchors, and edge endpoints) using overflow-safe arithmetic (matching `@nodebraid/session-api`'s `screenToWorld` / `worldToScreen` semantics), accurately hitting ports, anchors, edge endpoints, and nodes on spanning finite coordinates while keeping Canvas 2D and SVG bit-identical." | **PASS** | Both `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts` define bit-identical `screenToWorldAxis` and `worldToScreenAxis` helpers (`diff -u` clean) matching `packages/session-api/src/geometry.ts` (`screenToWorldAxis` / `scaledOffsetSum`) on finite inputs, with explicit non-finite guards so off-screen overflowing handles return `±Infinity` instead of throwing or producing `NaN`. All 4 projection sites (`worldPoint`, port, connection-anchor, edge-endpoint) are updated in both renderers. Parity verified bit-identical against `@nodebraid/session-api` across 7 spanning/normal cases and on the Issue #390 reproduction script (both return `{ type: 'connection-anchor', nodeId: 'n1', role: 'source', worldPoint: { x: 1e308, y: 25 } }`). |
| **AC 2** | "`normalizePointPair` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` (`input-normalization.ts`) computes `worldPoint` without intermediate `screenPoint - viewport` overflow on spanning coordinates." | **PASS** | Both `packages/renderer-canvas2d/src/input-normalization.ts` and `packages/renderer-svg/src/input-normalization.ts` replace `(screenPoint.x - viewport.x) / viewport.zoom` (and `y`) in `normalizePointPair` with `screenToWorldAxis`. Covers all four callers (`normalizePointerInput`, `normalizeDoubleClickInput`, `normalizeContextMenuInput`, `normalizeWheelInput`). Non-finite `screenPoint` preserves signed `±Infinity` without collapsing to `NaN`. Reproduction script returns `{ x: 1e308, y: 25 }` in both renderers. |
| **AC 3** | "`updateBackgroundLayer` in `packages/renderer-svg/src/svg-background.ts` computes `minX`/`minY`/`maxX`/`maxY` without intermediate `targetSize - viewport` overflow on spanning coordinates." | **PASS** | `packages/renderer-svg/src/svg-background.ts` retains `-viewport.x / zoom - step` / `-viewport.y / zoom - step` (finite `step`, no `targetSize - viewport` subtraction) for `minX`/`minY` and updates `maxX`/`maxY` to use `screenToWorldAxis(targetSize.width|height, viewport.x|y, zoom) + step` inside `clampFiniteCoordinate` + `Math.max(min*, ...)`. Issue #390 reproduction outputs `x: "5e+307", y: "-20", width: "5e+307", height: "340"`; high-zoom spanning (`zoom: 1e308`) outputs `x: -19, width: 41`. |
| **AC 4** | "Regression unit tests in `packages/renderer-canvas2d/tests` and `packages/renderer-svg/tests` cover all reproduced cases with Canvas 2D/SVG parity, and `bun run check` passes." | **PASS** *(unit + typecheck verified; full `bun run check` deferred to `agents:run verify`)* | `packages/renderer-canvas2d/tests/hit-test.test.ts` and `packages/renderer-svg/tests/hit-test.test.ts` add mirrored 7-case regression tests covering connection anchors, ports, selected edge endpoints, node bodies, high-zoom (`zoom > \|world\|`) handles, strengthened Case 6 off-screen overflowing handles (both selected-edge endpoint with `selectedEdgeIds.length <= 16` bypassing spatial broad-phase and wide-node `size.width = 1e308` source anchor entering node broad-phase, genuinely exercising `worldToScreenAxis(1e308, 2, 0)` without throwing or false-hitting), all 4 input normalizers, and non-finite `screenPoint` `Infinity` preservation. `packages/renderer-svg/tests/decorations-background-edge-style.test.ts` covers spanning `zoom: 2` (x/y) and `zoom: 1e308` in `updateBackgroundLayer`. Targeted checks at `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`: `bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests` (42 pass, 0 fail, 717 assertions) and `typecheck:self` in both renderer packages pass. Full `bun run check` remains gated on `agents:run verify`. |

### Findings

- **Missing / partial requirements:** None in the patch. (AC 4's full `bun run check` gate is executed by `agents:run verify`.)
- **Scope creep:** None. Every hunk maps directly to Issue #390; `screenToWorldAxis` is marked `@internal` and not re-exported from either package's `src/index.ts`.
- **Incorrect implementations:** None.
- **Blocking findings:** None.
- **Non-blocking notes:**
  1. In Issue #390's reproduction comment ("hitting n1's target anchor"), float64 rounding makes `1e308 + 100 === 1e308`, so `source` and `target` anchors coincide at `x = 1e308` and both renderers deterministically select `role: 'source'` first (matching pre-existing tie-break order and maintaining bit-identical Canvas 2D/SVG parity).

### Independent PR Risk Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (minimum path floor: medium) to change spanning-coordinate arithmetic in hit-testing, input normalization, and SVG background rect calculation. Impact is localized to extreme/overflowing coordinate transforms with zero public contract or export changes and unchanged fast-path arithmetic for ordinary finite coordinates, requiring focused human review rather than high-risk escalation.",
  "evidence": "Verified clean git identity (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e, tree 13c913c3e67120d0a2bc4767d7cb157edd3ab94e, binary patch sha256 484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f) across 8 files. Confirmed bit-identical screenToWorldAxis/worldToScreenAxis helpers across both renderers matching @nodebraid/session-api semantics, executed Issue #390 reproduction script, verified 7 session-api parity cases and non-finite guards, ran bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests (42 pass, 0 fail, 717 expect() calls), and ran typecheck:self on @nodebraid/renderer-canvas2d and @nodebraid/renderer-svg (both exit 0). Full bun run check remains gated on agents:run verify.",
  "rollback": "Revert commit 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e cleanly; all changes are pure in-memory coordinate arithmetic and unit tests with no persisted state, schema, dependency, or public API changes."
}
```