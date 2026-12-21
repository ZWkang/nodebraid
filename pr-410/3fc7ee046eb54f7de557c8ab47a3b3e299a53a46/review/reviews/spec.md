## Spec Compliance Review (Round 2) — Issue #405

**Verdict:** `PASSED`

### 1. Pinned Identity & Cleanliness Verification
Independently verified in the `feat/issue-405` branch worktree:
- Working tree: clean (`git status --short --untracked-files=all` empty before and after all checks; `git diff --check` clean).
- Base / merge-base SHA: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (exact match).
- Head SHA: `3fc7ee046eb54f7de557c8ab47a3b3e299a53a46` (exact match; single commit).
- Tree SHA: `fa3ae5e69ec5c34085e20900eb0e8c37f0837354` (exact match).
- Binary patch SHA-256: `d4074f9e46790dde931c4f65ce57c4b18cc6d1cf2e1bb5001814977229842934` (exact match).
- Changed files (14 files, `+1145 / -54`):
  - `packages/renderer-canvas2d/src/canvas2d-paint.ts`
  - `packages/renderer-canvas2d/src/canvas2d-renderer.ts`
  - `packages/renderer-canvas2d/src/hit-test.ts`
  - `packages/renderer-canvas2d/src/input-normalization.ts`
  - `packages/renderer-canvas2d/src/interaction-projection.ts`
  - `packages/renderer-canvas2d/src/overlay-geometry.ts`
  - `packages/renderer-canvas2d/src/renderer-state.ts`
  - `packages/renderer-canvas2d/tests/overflow-wheel-and-validation.test.ts`
  - `packages/renderer-svg/src/hit-test.ts`
  - `packages/renderer-svg/src/input-normalization.ts`
  - `packages/renderer-svg/src/interaction-projection.ts`
  - `packages/renderer-svg/src/overlay-geometry.ts`
  - `packages/renderer-svg/src/renderer-state.ts`
  - `packages/renderer-svg/tests/overlay-wheel-and-validation.test.ts`

### 2. Spec Findings Against Issue #405
- **(a) Missing or partial requirements:** None. All 5 defect areas and 6 acceptance criteria are satisfied (noting AC6's full `bun run check` is intentionally deferred to managed `agents:run verify` / CI per review scope):
  1. **AC1 — Canvas2D HiDPI backing dimensions (`packages/renderer-canvas2d/src/canvas2d-renderer.ts`):** `computeBackingDimension` clamps `cssSize * dpr` into `[1, 0x7fffffff]` (`MAX_CANVAS_BACKING_DIMENSION`), preventing WebIDL `unsigned long` wrap to `0` and perpetual resize/repaint loops under extreme DPR (`1e308`, `2 ** 32`). Round 2 fix confirmed: `paintCandidateWithRollback` initial-paint rollback clears in identity backing pixels (`setTransform(1, 0, 0, 1, 0, 0)` + `clearRect(0, 0, surface.backingSize.width, surface.backingSize.height)`), and dead `canvasCssSize` is fully removed from `@internal Canvas2dSurfaceMetrics` (0 remaining occurrences across both renderer packages).
  2. **AC2 — Canvas2D extreme viewport paint CTM & inverse stroke/dash (`packages/renderer-canvas2d/src/canvas2d-paint.ts`):** Replaces chained `setTransform` + `translate` + `scale` with finite `composeFinitePositiveProduct` / `composeFiniteScaledSum` (mathematically identical to `(dpr * zoom, (offset + viewport) * dpr)` on normal inputs, clamped to finite non-zero scale and finite translation on overflow/underflow) and guards all inverse-zoom `lineWidth` / `setLineDash` sites (`0.75/zoom`, `1.5/zoom`, `2/zoom`, `[6/zoom, 4/zoom]`) via `finiteInverseScale`.
  3. **AC3 — Shared `overlay-geometry.ts` visibility (`packages/renderer-canvas2d/src/overlay-geometry.ts`, `packages/renderer-svg/src/overlay-geometry.ts`):** Both packages replace `rectsIntersect(worldRect, projection.visibleWorldRect)` with identical `isWorldRectVisible` using `compareProjectedPoint` + FastTwoSum `compareSumToTarget` and `offset === target` short-circuiting. Round 2 fixes confirmed: eliminates float64 addition absorption (e.g., `800 + 1e-14`, `800 - 2**-43 + 1.2e-13`), handles subnormal underflow (e.g., `zoom = Number.MIN_VALUE`, `x = -0.2, width = 0.1`), resolves positive-pan tiny-zoom false-negatives/false-positives (`{ x: 100, y: 100, zoom: 1e-307 }` and `{ x: 1000, y: 1000, zoom: 1e-307 }`), handles overflowing `worldStart + worldExtent` spans, and preserves exact parity with `visibleWorldRect` and `computeCullingWorldBounds(..., overscan=0)` across normal finite viewports.
  4. **AC4 — Cross-realm `WheelEvent` (`packages/renderer-canvas2d/src/input-normalization.ts`, `packages/renderer-svg/src/input-normalization.ts`):** Both `normalizeWheelInput` implementations read `target.ownerDocument?.defaultView?.WheelEvent` (`DOM_DELTA_LINE` / `DOM_DELTA_PAGE`) with W3C fallback constants `1` / `2` and zero bare global `WheelEvent` references.
  5. **AC5 — Array-rejecting `isRecord` (`hit-test.ts`, `renderer-state.ts`, `interaction-projection.ts` in both packages):** All 6 `isRecord` helpers now include `&& !Array.isArray(value)`, redundant inline `|| Array.isArray(...)` checks at now-covered call sites were cleaned up, and all call sites genuinely expect plain records.
  6. **AC6 — Regression tests:** New test files cover all 5 defect areas across `@nodebraid/renderer-canvas2d` (6 tests) and `@nodebraid/renderer-svg` (3 tests), including Round 2 float64 absorption/subnormal cases and initial-paint rollback backing-pixel clear assertions.
- **(b) Scope creep / unrequested changes:** None. Public entrypoints (`src/index.ts`, `src/contracts.ts`, error modules) in both packages are untouched; zero public API changes; ADR-0098 and ADR-0120 invariants remain intact.
- **(c) Wrong implementation:** None found. (Minor numerical note only: at extreme single-subnormal cancellation `coord = 0.75, zoom = Number.MIN_VALUE, offset = -Number.MIN_VALUE`, IEEE-754 float64 multiplication rounds `0.75 * Number.MIN_VALUE` to `Number.MIN_VALUE`, matching `screenPoint.x === 0`; this is inherent 64-bit multiplication rounding rather than a defect against Issue #405.)

### 3. Read-Only Verification Evidence (at `3fc7ee046eb54f7de557c8ab47a3b3e299a53a46`)
- `bun test packages/renderer-canvas2d/tests`: **16 pass, 0 fail** (396 assertions across 5 files).
- `bun test packages/renderer-svg/tests`: **32 pass, 0 fail** (466 assertions across 7 files).
- `bun run --filter '@nodebraid/renderer-canvas2d' typecheck:self`: **passed** (exit 0).
- `bun run --filter '@nodebraid/renderer-svg' typecheck:self`: **passed** (exit 0).
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`: **passed** (exit 0, no output).
- Independent read-only behavioral probes:
  - Differential probe over 8,470 normal finite viewport/node combinations: `0` discrepancies between `isWorldRectVisible`, `rectsIntersect(worldRect, visibleWorldRect)`, and `computeCullingWorldBounds(..., overscan=0)`.
  - Extreme/boundary differential probe over 48,384 combinations (subnormals, `±Number.MAX_VALUE`, `1e±308`, absorption boundaries): `0` Canvas2D-vs-SVG differences; exact parity on all Issue #405 positive-pan tiny-zoom, absorption, and subnormal boundary cases.
  - Exhaustive `paintCanvas2dScene` probe over 1,008 extreme `dpr × zoom × pan × offset` combinations: `0` non-finite context arguments, `0` non-positive CTM scales, `0` non-positive `lineWidth` values.
  - Cross-realm `normalizeWheelInput` sentinel probe with global `WheelEvent` deleted: confirmed both packages honor custom `ownerDocument.defaultView.WheelEvent` constants (`91`/`92`) and fall back to W3C `1`/`2`.
- Verification limit: Full repository `bun run check` and real-browser suites were intentionally not executed in this read-only review pass and remain gated on managed `agents:run verify` and GitHub CI.

### 4. Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public renderer provider implementation files under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (which carry a medium path floor under pr-risk) affecting HiDPI backing surface sizing, Canvas 2D CTM/stroke painting, overlay visibility geometry, cross-realm wheel input normalization, and runtime input validation boundaries. There are no public API or contract changes, no dependency/build/workflow/permission changes, and no destructive state mutations.",
  "evidence": "Verified exact head 3fc7ee046eb54f7de557c8ab47a3b3e299a53a46 (tree fa3ae5e69ec5c34085e20900eb0e8c37f0837354, binary patch SHA-256 d4074f9e46790dde931c4f65ce57c4b18cc6d1cf2e1bb5001814977229842934) with 14 changed files strictly scoped to the two renderer packages and their unit tests. Executed read-only package unit suites (16/16 pass in packages/renderer-canvas2d/tests, 32/32 pass in packages/renderer-svg/tests), typecheck:self in both packages, git diff --check, and independent read-only differential probes covering 8,470 normal-viewport parity cases, 48,384 extreme visibility cases, 1,008 extreme Canvas2D paint cases, and cross-realm WheelEvent constant resolution. Full bun run check and Chromium browser suites remain to be confirmed via agents:run verify and CI.",
  "rollback": "Revert commit 3fc7ee046eb54f7de557c8ab47a3b3e299a53a46 cleanly with git revert; all changes are self-contained pure runtime math/validation guards and unit tests with no schema, persisted state, or public contract migrations and zero irreversible effects."
}
```