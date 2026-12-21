# Standards Code Review (Round 2) — Issue #379

**Verdict:** `PASSED`

## Verified Revision Identity
- **Base SHA (`HEAD^`):** `23e268e50507a1e709413d07fda1b108534a7b89` (verified)
- **Head SHA (`HEAD`):** `f359ce68f5571deec2e85c67bc5788a57b69ddcf` (verified)
- **Tree SHA (`HEAD^{tree}`):** `75a5acacf1f9db7a611eac7a9badb4b235c440d8` (verified)
- **Binary patch SHA-256 (`git diff --binary --full-index 23e268e50507a1e709413d07fda1b108534a7b89..HEAD`):** `fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580` (verified)
- **Worktree hygiene:** `git status --short` clean; `git diff --check 23e268e50507a1e709413d07fda1b108534a7b89..HEAD` clean
- **Changed files:**
  - `packages/edge-routing/src/geometry.ts`
  - `packages/edge-routing/src/orthogonal-avoid.ts`
  - `packages/edge-routing/src/route-edge.ts`
  - `packages/edge-routing/tests/index.test.ts`

## What This Change Does
Replaces approximate float64 cross-product sign evaluation in `distanceToTriangle` with an IEEE-754 adaptive filter plus exact dyadic `BigInt` fallback (`orientSign`/`exactOrientSign`), makes `orthogonal-avoid` visibility grid construction, obstacle sorting, A* cost/turn-penalty scaling, and polyline simplification overflow-safe across extreme coordinate scales, and removes duplicate overflow-prone `Math.hypot` normalizers in `route-edge.ts` by reusing `normalizeSegmentDirection` and adding `scaledSegmentDistance`.

## Findings
### Blocking
None.

### Non-blocking
None.

## Standards, Correctness & Ponytail Audit
- **Documented standards (`AGENTS.md`, `CONTEXT.md`, `docs/adr/0099-add-edge-waypoints-and-renderer-agnostic-edge-routing.md`):**
  - `@nodebraid/edge-routing` remains zero-dependency, deterministic, and renderer-agnostic. Public barrel `packages/edge-routing/src/index.ts` and package exports are unchanged (`normalizeSegmentDirection` is only exported internally between `geometry.ts` and `route-edge.ts`). Naming, formatting, and public-seam test style match repo conventions.
- **IEEE-754 soundness of `orientSign` / `exactOrientSign` (`packages/edge-routing/src/geometry.ts:L425-L480`):**
  - Worst-case float64 error in `det = fl(fl((q.x - p.x) * (r.y - p.y)) - fl((q.y - p.y) * (r.x - p.x)))` is bounded by `(4u + O(u^2)) * (A + B) + (1 + u) * 2^-1074 ≈ 4.44e-16 * (A + B) + 5e-324` (IEEE-754 subtraction has zero underflow error). `ORIENT_FAST_ERROR_FACTOR = 1e-13` (>200× safety margin) and `ORIENT_FAST_MIN_DET = 1e-300` (crossing `errBound` at `A + B = 1e-287`, 8 orders of magnitude above `2^-1022`) guarantee the fast path never flips sign.
  - Non-finite intermediates (including `Infinity * 0 = NaN` in `errBound` when `|q.x| + |p.x|` overflows while `|r.y| + |p.y| === 0`) fail `Number.isFinite(det) && Number.isFinite(errBound)` and fall back to `exactOrientSign`.
  - `exactOrientSign` is only invoked after `isPointFinite` guards in `distanceToTriangle`, bounding `BigInt` shifts to finite IEEE-754 exponent spans (~8.3k bits max). Direct coordinate bounding-box checks avoid subtraction overflow/absorption, and `orientSign(c, a, point)` matches `(point - a) × (c - a)` identically.
- **Uniform `scaledTurnPenalty` and A* scaling (`packages/edge-routing/src/orthogonal-avoid.ts:L376-L466`):**
  - `spanX`/`spanY` use quarter-scaled spans so `maxSpan` stays finite for all finite grids. `costScale` switches from `1` to `Math.max(maxSpan, turnPenalty / 4)` above `1e100`, keeping `scaledAxisDistance` in `[0, 4]` and preventing overflow on extreme coordinates or extreme `obstaclePadding`.
  - `scaledTurnPenalty = turnPenalty > 0 ? Math.max(costScale === 1 ? turnPenalty : turnPenalty / costScale, scaledSpan * 1e-9) : 0` preserves exact normal-scale behavior (up to span ~`6.4e10`), prevents float64 absorption of turn/reverse penalties at intermediate scales (`1e15..1e100`), and maintains a continuous dimensionless ratio (`2.5e-10` of full span) across the `1e100` boundary. Applied consistently in both `heuristic` and `stepCost`.
- **Preserving `±Infinity` on `raw`/`padded` rects while omitting non-finite grid lines (`packages/edge-routing/src/orthogonal-avoid.ts:L144-L300, L492-L510`):**
  - `raw` and `padded` retain `±Infinity` on overflow so `strictlyInside`, `segmentBlocked`, and `isOrthogonalSegmentObstructed` remain exact even at `±Number.MAX_VALUE` (avoiding boundary leakage that clamping rects would cause).
  - `selectActiveRects` clamps only centroid inputs (`clampFiniteCoordinate`) for finite quarter-scaled distance ranking and uses `compareNumbers` in sort/heap comparators (no `Infinity - Infinity = NaN` or subtraction overflow).
  - `buildVisibilityGrid` filters non-finite rect edges and hull lines out of `xSet`/`ySet` and sorts with `compareNumbers`.
  - `cardinalDirFromSegment`, `routeSingleLeg` fast path, and `simplifyOrthogonalPolyline` (`sameAxisDirection`) avoid subtraction/multiplication overflow cleanly.
- **`route-edge.ts` direction normalization & `scaledSegmentDistance` (`packages/edge-routing/src/route-edge.ts:L367, L755-L806, L1171-L1202`):**
  - Reusing `normalizeSegmentDirection` removes 4 duplicate `Math.hypot` normalizers and deletes `lengthSafePerpX`/`lengthSafePerpY` (single authority per `principle-laziness-protocol`).
  - `scaledSegmentDistance` uses direct `Math.hypot(dx, dy) * factor` when finite (preserving subnormals) and quarter-scaled `Math.hypot(to.x / 4 - from.x / 4, to.y / 4 - from.y / 4) * (factor * 4)` otherwise, staying finite for every route with finite bounds (max factor `0.4`).
  - Connected callers audited: `routeBezier` perpendicular cardinal bend (`L740`) already half-scales (`Math.hypot(dx/2, dy/2) * 0.8 <= 0.707 * MAX_VALUE` on finite-bounds routes); consumers (`packages/core/src/index.ts`, `packages/renderer-svg/src/*`, `packages/renderer-canvas2d/src/*`) only depend on unchanged public exports.
- **Lean / Ponytail & test coverage:**
  - Net line reduction in both `geometry.ts` (-36 lines) and `route-edge.ts` (-12 lines) via reuse of existing dyadic helpers and `normalizeSegmentDirection`.
  - `packages/edge-routing/tests/index.test.ts` verifies all four behaviors through the public `distanceToEdgeRoute` and `routeEdge` contracts (`principle-test-behavior-not-implementation`).

## Verification Commands & Observed Results (at `f359ce68f5571deec2e85c67bc5788a57b69ddcf`)
- `bun test packages/edge-routing/tests`: **PASS** (17 pass, 0 fail, 514 `expect()` calls across 2 files).
- `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json`: **PASS** (exit 0, no diagnostics).
- `bunx oxlint packages/edge-routing/src packages/edge-routing/tests`: **PASS** (0 warnings, 0 errors across 8 files).
- `bunx prettier --check packages/edge-routing/src/geometry.ts packages/edge-routing/src/orthogonal-avoid.ts packages/edge-routing/src/route-edge.ts packages/edge-routing/tests/index.test.ts`: **PASS** (all matched files formatted).
- `bun run packages/edge-routing/artifacts/check-declarations.ts`: **PASS** (exit 0, package exports and declaration isolation verified).
- Independent adversarial `bun -e` suite against `packages/edge-routing/src/`: **PASS**
  - 777 + 702 = 1,479 triangle orientation cases across `5e-324..Number.MAX_VALUE / 4`, near-collinear ULP perturbations, `ORIENT_FAST_ERROR_FACTOR` / `ORIENT_FAST_MIN_DET` thresholds, `Infinity * 0 = NaN` `errBound`, and `2**509..2**513` overflow boundaries matched an independent exact `BigInt` `orient2d` reference with 0 mismatches.
  - `orthogonal-avoid` detour scale sweep across `1e1..1e307` (20 scales) and continuity across `3.99e100` vs `4.01e100` (`costScale` boundary): 0 failures, consistent detour shape, no obstacle crossing or 180° backtracking.
  - Extreme `obstaclePadding` (`0..1e307`), bottom/left/right infinite-bound obstacles, `>36` mixed infinite obstacles, `-Number.MAX_VALUE` endpoints, `isOrthogonalSegmentObstructed` at `Number.MAX_VALUE`, `simplifyOrthogonalPolyline` spanning collinear/fold cases, overflowing stub throwing `EdgeRoutingError('NON_FINITE_ROUTE')` cleanly, and spanning/subnormal/reversal `routeStraight`/`routeBezier` cases: all PASS.
- **Verification limit (read-only review):** Downstream workspace tests (`packages/core/tests`, `packages/renderer-svg/tests`, `packages/renderer-canvas2d/tests`) were not run here because sibling workspaces' `dist/` outputs are not built in this read-only worktree; full workspace build and `bun run check` remain for the delivery verification step.

## PR Risk Assessment
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation under packages/edge-routing/src/ (path floor: medium), refining numerical edge-routing and triangle hit-distance behavior consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d without changing public API signatures, exports, permissions, or persistent state.",
    "evidence": "Verified at head f359ce68f5571deec2e85c67bc5788a57b69ddcf (tree 75a5acacf1f9db7a611eac7a9badb4b235c440d8, patch sha256 fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580): inspected full diff and connected callers across packages/edge-routing/src/{geometry,orthogonal-avoid,route-edge,index}.ts; passed bun test packages/edge-routing/tests (17/17, 514 assertions), tsgo --noEmit, oxlint, prettier --check, packages/edge-routing/artifacts/check-declarations.ts, and an independent adversarial IEEE-754/overflow bun -e suite (1,479 exact orientation comparisons + 1e1..1e307 routing and infinite-bound probes, 0 failures). Downstream package builds/tests deferred to full check.",
    "rollback": "Revert commit f359ce68f5571deec2e85c67bc5788a57b69ddcf via git revert. Pure deterministic geometry package with no schema, persistence, or irreversible side effects."
  }
}
```