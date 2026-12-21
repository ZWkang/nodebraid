## Spec Compliance Review (Round 1) — Issue #383

**Verdict:** `PASSED`

### 1. Verified Revision Identity
- **Base SHA (`HEAD^`):** `bc6130d81d84902496d9aff73f89cfd82c53ac13`
- **Head SHA (`HEAD`):** `cafea497dce1905bb3f2b709ee52a762a97e97fb`
- **Tree SHA (`HEAD^{tree}`):** `57699b79d0cc460238cbe3d22b0a8c04689b710a`
- **Normalized Binary Patch SHA-256 (`git diff --binary --full-index bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD`):** `86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b`
- **Working tree status:** clean (`git status --short` empty; `git diff --check` passed)
- **Changed files (6):**
  - `packages/renderer-canvas2d/src/overlay-geometry.ts`
  - `packages/renderer-canvas2d/src/renderer-state.ts`
  - `packages/renderer-canvas2d/tests/overlay-geometry.test.ts`
  - `packages/renderer-svg/src/svg-projection.ts`
  - `packages/renderer-svg/src/viewport-culling.ts`
  - `packages/renderer-svg/tests/viewport-culling.test.ts`

### 2. Requirement Traceability Matrix (Issue #383)

| Spec Requirement (Issue #383 Acceptance Criteria) | Implementation Location | Status | Verification Evidence |
| --- | --- | --- | --- |
| **AC 1:** "`computeCullingWorldBounds` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` avoids `Infinity - Infinity` (`NaN -> 0`) collapse at tiny zoom, avoids `1 / zoom` subnormal drift at huge zoom (using overflow-safe division rather than `1 / zoom` multiplication), and preserves exact normal-range results and finite ordered `WorldBounds` (`minX <= maxX`, `minY <= maxY`)." | `packages/renderer-canvas2d/src/overlay-geometry.ts` (`computeCullingWorldBounds`, `cullingAxisCoordinate`, L61–78); `packages/renderer-svg/src/viewport-culling.ts` (`computeCullingWorldBounds`, `cullingAxisCoordinate`, L56–73) | **Satisfied** | Both renderers now share identical `cullingAxisCoordinate` math: computes `numerator = extent - offset + signedOverscan`, divides directly (`numerator / zoom`) when finite, falls back to split division (`extent / zoom - offset / zoom + signedOverscan / zoom`) when `zoom > 1` and `numerator` overflows, and clamps `±Infinity`/`-0` via `clampFiniteCoordinate` with `Math.max(min, max)` ordering. Exact repro (`zoom: 1e-307` and `zoom: Number.MAX_VALUE`) and a 31,680-case exact-rational sweep confirmed 100% Canvas2D/SVG parity, `min <= max`, no `NaN`/`±Infinity`/`-0`, and zero non-cancellation precision or overflow defects. |
| **AC 2:** "`translateEdgeForDrag` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` computes overflow-safe axis translation (`point + (pos - base)` / half-averaged endpoint deltas) so mathematically finite spanning translations (such as `-1e308 -> +1e308`) recover the exact finite waypoint without overflow, and truly overflowing waypoint translations clamp cleanly to `±Number.MAX_VALUE` (never emitting `±Infinity` or `NaN` into live drag routing)." | `packages/renderer-canvas2d/src/renderer-state.ts` (`clampFiniteWaypointCoordinate`, `computeAxisDragDelta`, `translateWaypointAxis`, `translateEdgeForDrag`, L585–652); `packages/renderer-svg/src/svg-projection.ts` (L1485–1552) | **Satisfied** | Both renderers compute finite `sourceDelta`/`targetDelta` on the normal fast path (identical to prior behavior, preserving `edge` referential identity when `dx.delta === 0 && dy.delta === 0`), fall back to exact half-scaled differences (`pos / 2 - base / 2`) when either endpoint delta overflows, evaluate `(coord / 2 + halfDelta) * 2` when `delta` itself overflows, and clamp via `clampFiniteWaypointCoordinate` (normalizing `-0` to `+0`, clamping `±Infinity` to `±Number.MAX_VALUE`). Exact repro (`-1e308 -> +1e308` recovers `1e308`), a 2,400-case (26,400 waypoint) exact-rational sweep, and downstream routing checks (`createDefaultEdgeRoute` and `createEdgeGeometry` across `straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) confirmed parity, finite outputs, and no `NON_FINITE_EDGE_GEOMETRY` failures on spanning or clamped same-side drag translations. |
| **AC 3:** "Add regression tests in both `packages/renderer-canvas2d/tests/` and `packages/renderer-svg/tests/` covering both culling bounds edge cases and `translateEdgeForDrag` spanning/overflowing waypoint translation." | `packages/renderer-canvas2d/tests/overlay-geometry.test.ts` (L272–370); `packages/renderer-svg/tests/viewport-culling.test.ts` (L233–308) | **Satisfied** | Both test suites add dedicated regressions covering tiny-zoom negative/positive offset collapse, huge-zoom `Number.MAX_VALUE` exact `1`, overflowing numerator with `zoom > 1` split recovery, normal-range & `+0` normalization, spanning `-1e308 -> +1e308` recovery, opposite-spanning exact cancellation (`toBe(edge)`), finite-delta waypoint overflow clamping to `±Number.MAX_VALUE`, and asymmetric spanning drag with `-0` normalization. No existing assertions were weakened or removed. |
| **AC 4:** "Full `bun run check` passes." | Repository verification gate | **Deferred to `agents:run verify`** | Not executed in this read-only spec review (to avoid modifying workspace build outputs). All renderer unit tests (`39/39`) and read-only `tsc --noEmit` for both packages passed at `cafea497dce1905bb3f2b709ee52a762a97e97fb`. Must be confirmed by managed `agents:run verify`. |

### 3. Scope Creep & Public Contract Check
- **Scope creep:** None. Changes are strictly limited to the two specified internal functions (`computeCullingWorldBounds`, `translateEdgeForDrag`) in `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` and their package unit tests.
- **Public contract check:** Neither `packages/renderer-canvas2d/src/index.ts` nor `packages/renderer-svg/src/index.ts` changed. All modified exports remain `@internal` with unchanged signatures. Connected callers (`packages/renderer-canvas2d/src/canvas2d-paint.ts`, `packages/renderer-canvas2d/src/canvas2d-renderer.ts`, `packages/renderer-canvas2d/src/projection-index.ts`, `packages/renderer-svg/src/svg-renderer.ts`, `packages/renderer-svg/src/projection-index.ts`) were inspected and remain fully compatible.

### 4. Findings
- **Blocking findings:** None (`0`).
- **Non-blocking observations:**
  1. **End-to-end live-drag routing assertion not explicitly in unit tests:** The added unit tests assert `translateEdgeForDrag` outputs directly rather than piping translated edges into `createDefaultEdgeRoute` / `createEdgeGeometry`. Independent adversarial verification confirmed both Canvas 2D and SVG live routing succeed across all four strategies (`straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) for spanning-recovered and clamped waypoints (while `edge-routing` continues to reject genuinely opposite-extreme `-1e308` vs `+Number.MAX_VALUE` spans whose bounding-box width exceeds `Number.MAX_VALUE`, as expected by its contract).
  2. **Out-of-scope related sites (informational only):** `packages/plugin-interaction/src/move-nodes-command.ts` (commit-time waypoint translation) and `packages/renderer-svg/src/svg-background.ts` (grid bounds math) use similar unguarded subtraction/division patterns outside Issue #383's scope; leaving them untouched correctly avoids scope creep.
  3. **Gate reminder:** AC 4 (`bun run check`) remains to be confirmed by `agents:run verify` before merge.

### 5. Verification Commands & Observed Results (at `cafea497dce1905bb3f2b709ee52a762a97e97fb`)
1. `bun test packages/renderer-canvas2d/tests/overlay-geometry.test.ts packages/renderer-svg/tests/viewport-culling.test.ts` — **PASS** (`11 pass, 0 fail, 257 expect() calls`).
2. `bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests` — **PASS** (`39 pass, 0 fail, 685 expect() calls across 10 files`).
3. `bunx tsc --noEmit -p packages/renderer-canvas2d/tsconfig.json && bunx tsc --noEmit -p packages/renderer-svg/tsconfig.json` — **PASS** (exit code `0`).
4. `git diff --check bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD` — **PASS** (exit code `0`).
5. Independent adversarial `bun -e` checks (read-only):
   - Issue #383 exact reproduction snippet: both renderers return `{ minX: -MAX_VALUE, minY: -MAX_VALUE, maxX: MAX_VALUE, maxY: MAX_VALUE }` for `zoom: 1e-307`, `{ minX: 1, minY: 1, maxX: 1, maxY: 1 }` for `zoom: Number.MAX_VALUE`, and `[{ x: 1e308, y: 100 }]` for spanning `-1e308 -> +1e308` drag.
   - Exact-rational (`BigInt`) sweep over 31,680 extreme `(offset, extent, overscan, zoom)` culling combinations: `0` parity mismatches, `0` ordering violations, `0` `NaN`/`±Infinity`/`-0`, `0` non-cancellation precision/overflow errors.
   - Exact-rational (`BigInt`) sweep over 2,400 `(sourceBase, sourcePos, targetBase, targetPos)` × 11 waypoint combinations (26,400 evaluations): `0` parity mismatches, `0` `NaN`/`±Infinity`/`-0`, `0` overflow mismatches (only expected IEEE-754 subnormal underflow on `Number.MIN_VALUE / 2` and ULP absorption on `±1e308 ± 1`).
   - Downstream `createDefaultEdgeRoute` and `createEdgeGeometry` (`straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) verified finite on both Canvas 2D and SVG for spanning-recovered and clamped waypoints.

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies internal coordinate and drag-preview math in public framework packages (packages/renderer-canvas2d/src/ and packages/renderer-svg/src/, which carry a medium path floor under pr-risk). Impact is localized to extreme-coordinate viewport culling bounds and live drag waypoint translation with unchanged public exports, preserved normal-range semantics, and full Canvas 2D/SVG parity.",
    "evidence": "Verified at head cafea497dce1905bb3f2b709ee52a762a97e97fb (tree 57699b79d0cc460238cbe3d22b0a8c04689b710a, patch 86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b): 39/39 unit tests across renderer-canvas2d and renderer-svg pass, tsc --noEmit passes for both packages, exact-rational adversarial sweeps (31,680 culling cases and 26,400 drag-waypoint evaluations) and downstream live edge-routing checks pass; full bun run check remains gated on agents:run verify.",
    "rollback": "Revert commit cafea497dce1905bb3f2b709ee52a762a97e97fb cleanly via git revert; the change is purely in-memory renderer arithmetic and unit tests with no persisted state, schema, or public API migration effects."
  }
}
```