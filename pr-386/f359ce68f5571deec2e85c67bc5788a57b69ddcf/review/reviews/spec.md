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