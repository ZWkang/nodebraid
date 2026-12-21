# Verification report

Run: issue-379-r1-20261221 · ZWkang/nodebraid · issue #379

## Reviewed and published source

- Review base: `23e268e50507a1e709413d07fda1b108534a7b89`
- Independently prepared append parent: `23e268e50507a1e709413d07fda1b108534a7b89`
- Published head: `f359ce68f5571deec2e85c67bc5788a57b69ddcf`
- Reviewed local head: `f359ce68f5571deec2e85c67bc5788a57b69ddcf`
- Tree: `75a5acacf1f9db7a611eac7a9badb4b235c440d8`
- Complete binary patch SHA-256: `fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation under packages/edge-routing/src/ (path floor: medium), refining numerical edge-routing and triangle hit-distance behavior consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d without changing public API signatures, exports, permissions, or persistent state.
- spec: medium — Modifies public framework implementation under packages/edge-routing/src/ (medium path floor) affecting shared deterministic edge routing and triangle hit-testing geometry re-exported by @nodebraid/core and consumed by @nodebraid/renderer-svg and @nodebraid/renderer-canvas2d. Public contracts in index.ts and contracts.ts are unchanged, normal-scale behavior is preserved, and no high-risk boundaries (permissions, credentials, build/validation/workflow policy, or destructive state) are touched.
- packages/edge-routing/src/geometry.ts: minimum medium risk.
- packages/edge-routing/src/orthogonal-avoid.ts: minimum medium risk.
- packages/edge-routing/src/route-edge.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation under packages/edge-routing/src/ (path floor: medium), refining numerical edge-routing and triangle hit-distance behavior consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d without changing public API signatures, exports, permissions, or persistent state.

Evidence: Verified at head f359ce68f5571deec2e85c67bc5788a57b69ddcf (tree 75a5acacf1f9db7a611eac7a9badb4b235c440d8, patch sha256 fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580): inspected full diff and connected callers across packages/edge-routing/src/{geometry,orthogonal-avoid,route-edge,index}.ts; passed bun test packages/edge-routing/tests (17/17, 514 assertions), tsgo --noEmit, oxlint, prettier --check, packages/edge-routing/artifacts/check-declarations.ts, and an independent adversarial IEEE-754/overflow bun -e suite (1,479 exact orientation comparisons + 1e1..1e307 routing and infinite-bound probes, 0 failures). Downstream package builds/tests deferred to full check.

Rollback: Revert commit f359ce68f5571deec2e85c67bc5788a57b69ddcf via git revert. Pure deterministic geometry package with no schema, persistence, or irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/edge-routing/src/ (medium path floor) affecting shared deterministic edge routing and triangle hit-testing geometry re-exported by @nodebraid/core and consumed by @nodebraid/renderer-svg and @nodebraid/renderer-canvas2d. Public contracts in index.ts and contracts.ts are unchanged, normal-scale behavior is preserved, and no high-risk boundaries (permissions, credentials, build/validation/workflow policy, or destructive state) are touched.

Evidence: Complete diff inspected at head f359ce68f5571deec2e85c67bc5788a57b69ddcf / tree 75a5acacf1f9db7a611eac7a9badb4b235c440d8 / patch sha256 fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580 across packages/edge-routing/src/{geometry,orthogonal-avoid,route-edge}.ts and packages/edge-routing/tests/index.test.ts plus connected callers in packages/{core,renderer-svg,renderer-canvas2d}/src/. Verified with bun test packages/edge-routing/tests (17 pass, 0 fail), bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json (exit 0), 2,000-case BigInt-oracle differential fuzzing, 1,024-case large self-loop matrix, and extreme/overflowing orthogonal-avoid adversarial checks. Full bun run check remains to be executed by agents:run verify.

Rollback: Revert commit f359ce68f5571deec2e85c67bc5788a57b69ddcf (git revert f359ce68f5571deec2e85c67bc5788a57b69ddcf). Pure stateless algorithm package with no persisted data, migrations, or external side effects; rollback is clean and non-destructive.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #379: avoid float64 absorption in distanceToTriangle and finite overflow in orthogonal-avoid and route-edge direction normalization

### fix-edge-routing-triangle-and-avoid-overflow

Compute exact dyadic BigInt cross signs in distanceToTriangle, scale-normalize aStarOrthogonal costs and exclude non-finite padded/hull coordinates and NaN comparators in orthogonal-avoid.ts, reuse overflow-safe direction normalization in route-edge.ts, add public-seam regression tests, and pass full bun run check.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review (Round 2) — Issue #379

**Verdict:** `PASSED` *(with 1 non-blocking test-strength finding; AC #5 full `bun run check` remains pending `agents:run verify`)*

### Verified Revision Identity
- **Base SHA (`HEAD^`):** `23e268e50507a1e709413d07fda1b108534a7b89`
- **Head SHA (`HEAD`):** `f359ce68f5571deec2e85c67bc5788a57b69ddcf`
- **Tree SHA (`HEAD^{tree}`):** `75a5acacf1f9db7a611eac7a9badb4b235c440d8`
- **Binary patch SHA-256 (`git diff --binary --full-index 23e268e50507a1e709413d07fda1b108534a7b89..HEAD`):** `fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580`
- **Worktree hygiene:** `git status --short` clean; `git diff --check` clean.
- **Changed files:**
  - `packages/edge-routing/src/geometry.ts`
  - `packages/edge-routing/src/orthogonal-avoid.ts`
  - `packages/edge-routing/src/route-edge.ts`
  - `packages/edge-routing/tests/index.test.ts`

---

### Requirement-by-Requirement Traceability Matrix

| Spec Item (Issue #379) | Implementation Location | Status | Notes |
| --- | --- | --- | --- |
| **Defect #1 & AC #1**: Exact dyadic BigInt cross signs in `distanceToTriangle`; no false `0` outside (`S = 2^108`, `2^200`), interior `0` without overflow/subnormal precision loss, normal-range performance & non-finite `Infinity` semantics preserved | `packages/edge-routing/src/geometry.ts` (`orientSign`, `exactOrientSign`, `distanceToTriangle`) | **Satisfied** | Float64 fast path uses conservative error bound (`ORIENT_FAST_ERROR_FACTOR = 1e-13`, `ORIENT_FAST_MIN_DET = 1e-300`, >200x above worst-case rounding error and >>2^-1074 underflow error) and falls back to exact dyadic BigInt determinant. Exact `isPointFinite` + AABB guard preserves non-finite `Infinity` semantics and eliminates half-scaling subnormal underflow. Verified across 2,000 randomized adversarial triangles vs exact BigInt oracle (0 discrepancies). |
| **Defect #2 & AC #2 (A*)**: Normalize coordinate scale in `aStarOrthogonal` so finite-bounds detours (`1e308`, intermediate `1e20..1e100`) succeed without `gScore`/`f` overflow or obstacle cutting | `packages/edge-routing/src/orthogonal-avoid.ts` (`aStarOrthogonal`, `compareHeapNode`, `cardinalDirFromSegment`, `routeSingleLeg`, `simplifyOrthogonalPolyline`) | **Satisfied** | Uses overflow-free `spanX`/`spanY` (`/ 4`), `costScale`, `scaledAxisDistance`, and `scaledTurnPenalty` floor (`scaledSpan * 1e-9`) so turn/reverse-step penalties remain effective at `1e20..1e308` without altering normal scales. Verified across `1e10..1e308`, spanning `[-8e307, 8e307]`, mixed-scale obstacles, and `obstaclePadding = 1e308`. |
| **Defect #3 & AC #2 (Grid/Rects)**: Keep `selectActiveRects` and `buildVisibilityGrid` free of `±Infinity` grid lines and `NaN` sort comparators | `packages/edge-routing/src/orthogonal-avoid.ts` (`clampFiniteCoordinate`, `compareNumbers`, `selectActiveRects`, `buildVisibilityGrid`) | **Satisfied** | Preserves infinite `raw`/`padded` obstacle edges for blocking (`strictlyInside`/`segmentBlocked`), clamps centers only for finite scaled candidate distance sorting, uses `compareNumbers` everywhere, and omits non-finite obstacle/hull grid lines. Verified on Issue #379 Repro 3 (left of `1.4e308`), overflowing `raw.right > MAX_VALUE` (left of `1.7e308`), negative/vertical overflow mirrors, finite-bounds multi-leg detour (`bounds.width = 1.79e308`), and >36 obstacles with `±Infinity` edges. |
| **Defect #4 & AC #3**: Reuse overflow-safe direction normalization for parallel straight/bezier lane offsets, bezier waypoint tangents, and self-loop tangents | `packages/edge-routing/src/geometry.ts` (`normalizeSegmentDirection`), `packages/edge-routing/src/route-edge.ts` (`routeStraight`, `routeBezier`, `routeSelfLoopWithoutWaypoints`, `scaledSegmentDistance`) | **Satisfied** | Internal export `normalizeSegmentDirection` (not exposed on `packages/edge-routing/src/index.ts`) replaces all four unnormalized `Math.hypot` direction sites; `scaledSegmentDistance` prevents `bend`/`handleLength`/`span` overflow on finite-bounds diagonals. Verified on all repros and all 1,024 large `1.3e308` self-loop combinations. |
| **AC #4**: Add public-seam regression tests in `packages/edge-routing/tests/` covering all four reproduced defects | `packages/edge-routing/tests/index.test.ts` | **Satisfied** *(see non-blocking note)* | All four reproduced defects in Issue #379 are covered via `routeEdge`/`distanceToEdgeRoute` with assertions that fail on `HEAD^` and pass on `HEAD`. Existing assertions remain intact. |
| **AC #5**: Full `bun run check` passes | Verification pipeline (`agents:run verify`) | **Pending pipeline** | Scoped package tests (`17 pass, 0 fail`) and `tsgo --noEmit` pass at `HEAD`; full `bun run check` is executed by `agents:run verify`. |

---

### Findings

#### Blocking
None. No missing spec requirements, no scope creep, and no public contract regressions (`packages/edge-routing/src/index.ts` and `contracts.ts` unchanged; connected callers in `packages/core/src/index.ts`, `packages/renderer-svg/src/edge-geometry.ts`, and `packages/renderer-canvas2d/src/edge-geometry.ts` remain fully compatible).

#### Non-blocking
1. **Self-loop tangent regression test does not actually trigger `Math.hypot` overflow (`packages/edge-routing/tests/index.test.ts:1390-1406`)**:
   - Spec quote: Defect #4 lists `packages/edge-routing/src/route-edge.ts:366-375, 793-816, 1177-1182, 1202-1214` and AC #3 cites "self-loop tangents".
   - In `largeSelfLoop`, `source: { x: 0, y: 0 }` and `target: { x: 0, y: 1.3e308 }` with `sourceNormal: { x: -1, y: 0 }`, `targetNormal: { x: 0, y: 1 }` produces `bezierTangentFrom = (-24, 0)` and `bezierTangentTo = (0, 1.3e308)`, so `dirX = 24`, `dirY = 1.3e308`, and `Math.hypot(24, 1.3e308) === 1.3e308` (finite even on `HEAD^`, so this specific sub-case does not exercise the `Math.hypot` overflow fixed at `packages/edge-routing/src/route-edge.ts:1171-1174`).
   - Production code handles true diagonal self-loops correctly (independently verified with `target: { x: 1.3e308, y: 1.3e308 }`, where `dirX = 1.3e308, dirY = 1.3e308`, `Math.hypot` overflows to `Infinity`, and `HEAD` returns finite non-collapsed diagonal tangents `c2a: (-4.55e307, 8.45e307)` and `c1b: (4.55e307, 1.755e308)`). Tightening `target` in `largeSelfLoop` to `{ x: 1.3e308, y: 1.3e308 }` (and asserting `control2`/`control1` separate from `apex`) would make this sub-case a true overflow regression test.

---

### Verification Commands & Observed Results
1. `git rev-parse HEAD HEAD^ 'HEAD^{tree}'`, `git status --short`, `git diff --check 23e268e50507a1e709413d07fda1b108534a7b89..HEAD`, and binary patch SHA-256 -> matched pinned identity exactly; clean tree and whitespace.
2. `bun test packages/edge-routing/tests` -> **PASSED** (`17 pass, 0 fail, 514 expect() calls` across 2 test files).
3. `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json` -> **PASSED** (exit code 0, zero diagnostics).
4. Independent adversarial `bun -e` checks against `packages/edge-routing/src/index`:
   - `distanceToTriangle` across `S = 2^108, 2^200, 2^500, 2^900, 2^-900` (both windings), spanning+subnormal triangles (`±1e308`, `2e-323`), `±Number.MAX_VALUE` triangles, degenerate triangles, `1e-150` near `ORIENT_FAST_MIN_DET`, non-finite inputs, and 2,000 randomized differential checks against an exact BigInt oracle -> **PASSED** (0 discrepancies).
   - `orthogonal-avoid` across `1e10..1e308` (including `1e20`, `1e50`, `1e100`, `3e100`, `5e100`, `1e308`), spanning `[-8e307, 8e307]`, Issue #379 Repro 3 padded overflow clearance left of `1.4e308`, overflowing `raw.right > MAX_VALUE` clearance left of `1.7e308`, negative/vertical overflow mirrors, finite-bounds multi-leg detour, mixed-scale obstacles (`local + 1e300`), `obstaclePadding = 1e308`, and `>36` obstacles with `±Infinity` edges -> **PASSED**.
   - `routeEdge` parallel straight/bezier lanes (`(0,0)->(1.5e308,1.5e308)`, spanning `(-8.5e307,-8.5e307)->(8.5e307,8.5e307)`, subnormal), bezier waypoints (including large-chord leg), perpendicular cardinal bezier, and all 1,024 large `1.3e308` self-loop normal/corner/strategy combinations (including true diagonal `Math.hypot` overflow cases) -> **PASSED**.

---

### Risk Classification (`.agents/skills/pr-risk/SKILL.md`)

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation under packages/edge-routing/src/ (medium path floor) affecting shared deterministic edge routing and triangle hit-testing geometry re-exported by @nodebraid/core and consumed by @nodebraid/renderer-svg and @nodebraid/renderer-canvas2d. Public contracts in index.ts and contracts.ts are unchanged, normal-scale behavior is preserved, and no high-risk boundaries (permissions, credentials, build/validation/workflow policy, or destructive state) are touched.",
    "evidence": "Complete diff inspected at head f359ce68f5571deec2e85c67bc5788a57b69ddcf / tree 75a5acacf1f9db7a611eac7a9badb4b235c440d8 / patch sha256 fc54c76320cff2db563cf9318b5f5a79d74c1457c6340c4a8736c24605c7e580 across packages/edge-routing/src/{geometry,orthogonal-avoid,route-edge}.ts and packages/edge-routing/tests/index.test.ts plus connected callers in packages/{core,renderer-svg,renderer-canvas2d}/src/. Verified with bun test packages/edge-routing/tests (17 pass, 0 fail), bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json (exit 0), 2,000-case BigInt-oracle differential fuzzing, 1,024-case large self-loop matrix, and extreme/overflowing orthogonal-avoid adversarial checks. Full bun run check remains to be executed by agents:run verify.",
    "rollback": "Revert commit f359ce68f5571deec2e85c67bc5788a57b69ddcf (git revert f359ce68f5571deec2e85c67bc5788a57b69ddcf). Pure stateless algorithm package with no persisted data, migrations, or external side effects; rollback is clean and non-destructive."
  }
}
```

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
