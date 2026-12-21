# Spec Compliance Review (R3) & PR Risk Assessment — Issue #419

## Review Identity
- **Base (merge-base):** `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head:** `de396ded3659b2339edde4b51d354413cda262e4`
- **Tree:** `8d8f01da190f7585c707b04b8cd29fa0e27892cd`
- **Binary Patch SHA-256:** `8f77903e834dcd498106f7e222cf7f656886957e924af6d979c8dd2c0007279d`
- **Commits:** `384954e6`, `769c02d0`, `de396ded`
- **Changed Files:**
  - `packages/edge-routing/src/geometry.ts`
  - `packages/edge-routing/src/route-edge.ts`
  - `packages/edge-routing/tests/index.test.ts`

## Verdict
**PASSED**

## Spec Findings
- **(a) Missing or partial requirements:** None. All Issue #419 requirements and ADR-0099 deterministic shared hit-geometry contracts are implemented. Note: full repository `bun run check` is executed by `agents:run verify` / CI and was not run in this read-only review; package tests and typecheck pass at `de396ded`.
- **(b) Scope creep:** None. Changes stay strictly within `@nodebraid/edge-routing` (`geometry.ts`, `route-edge.ts`, and regression tests in `index.test.ts`), preserving public exports/signatures and factoring `exactDistanceToDyadicSegment` / `dyadicNormNumber` cleanly for shared use by `exactDistanceToSegment` and collinear `exactDistanceToCubic`.
- **(c) Wrong implementations:** None found after code inspection and adversarial numerical probing.

## Acceptance Criteria Checklist
1. **`distanceToCubic` exactness across collinear, diagonal, spanning (`±4e307`), and endpoint-anchored (`1e308` with `1e-20` offset) cubics** — **PASS**
   - Issue #419 reproduction verified directly on `de396ded`: `diagMax_y1e290 = 7.071067811865475e+289` (`1e290 / Math.SQRT2`), `diag1e18_y10 = 7.0710678118654755`, `diag1e18_y50 = 35.35533905932738`, `horiz1e17_onCurve = 0`, `anchored_y1e_20 = 1e-20`.
   - Fast path (`maxCoord <= 1e5`, `scale >= 1e-6`, `distance >= maxCoord * 1e-3 && distance > 0`) matches `distanceToSegment` guard semantics; cross-checked against exact `2^20`-scaled ground truth across 5,000+ random and adversarial cubics (max relative error `3.02e-13`, 0 failures).
   - Exact path (`exactDistanceToCubic`) handles non-finite inputs (`Infinity`), degenerate point cubics, exact collinear cubics (curvature-scaled exact quadratic/linear roots + `exactDistanceToDyadicSegment`), and general non-collinear cubics (exact dyadic degree-5 stationary polynomial, endpoint factor stripping, Sturm square-free GCD division, Sturm root isolation, clamped endpoint scale jump, and adaptive Newton/bisection refinement to exact Taylor position-error tolerance).
2. **`routeEdge` rejects non-safe integers for `parallel.count` and `parallel.index` with `EdgeRoutingError('INVALID_ROUTE_INPUT')` regardless of `spacing`** — **PASS**
   - `packages/edge-routing/src/route-edge.ts` validates both `count` and `index` with `Number.isSafeInteger(...)` before `spacing` and routing math, preserving single-read `Reflect.get` capture.
   - Verified across all 4 strategies (`straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) and `isSelfLoop: false | true`, rejecting `1e308`, `MAX_SAFE_INTEGER + 1`, `-1e20`, non-integers, `NaN`, and `Infinity` regardless of `spacing` (`0` or `24`), while accepting `index: MAX_SAFE_INTEGER - 1, count: MAX_SAFE_INTEGER, spacing: 0`.
3. **Regression tests cover all reproduced cases and `bun run check` passes** — **PASS (package checks verified; full `bun run check` gated at `agents:run verify`)**
   - `packages/edge-routing/tests/index.test.ts` covers all Issue #419 reproduction cases plus collinear fold-backs, cusps, arches, near-endpoint roots, clamped jumps, acceleration-dominated cubics, and safe-integer parallel lane boundaries.

## R2 Findings Verification
- **Large-scale degree-1/degree-2 rational (`t* = 1/3, 2/3`) & irrational (`t* ≈ 1/3, 2/3`) collinear fold-backs (`2^18`, `2^300`, `2^1000`, `2^1018`, horizontal/vertical/diagonal/extreme aspect ratio `2^-1000 : 2^1000`):** Curvature-scaled `precisionBits = Math.max(128, Math.ceil((maxCurvExp + 1140) / 2))` keeps `||B''|| * dt^2 < 2^-1137` (63+ bits below `Number.MIN_VALUE`), returning exact `0`, `Number.MIN_VALUE`, `1e-100`, and `1` across all orientations and reversals.
- **Clamped endpoint jump for near-orthogonal extreme cubics (`estShift > EXACT_CUBIC_MAX_SHIFT`):** `jumpShift = Math.min(estShift, EXACT_CUBIC_MAX_SHIFT - 1)` cleanly clamps both `lo === 0n` and `hi === 1n << BigInt(shift)` jumps (`t ~ 2^-4188` and `1 - t ~ 2^-4188`), returning exact `Number.MIN_VALUE` in ~3ms; `EXACT_CUBIC_MAX_SHIFT = 2600` bounds position error below `2^-1566` for all finite IEEE-754 cubics. Zero-velocity (`c1 = 0`) extreme cubics also verified exact in ~8–12ms.
- **Cusp subnormal latency:** Adaptive `newtonStepCap` and `newtonCooldown` resolve dyadic (`t = 1/2`) and non-dyadic (`t = 1/3`, `t = 2/3`) cusps at `2^900`, `2^1015`, and `1e306` with `0`, `Number.MIN_VALUE`, and `1e-200` offsets in ~7–16ms, and perturbed degree-5 near-cusps / 3-close-root `t = 1/3` Sturm isolations in ~2–22ms.
- **Safe-integer parallel lane boundaries:** Verified rejection of unsafe integers and acceptance at `MAX_SAFE_INTEGER` (`spacing: 0`) with single-read getter discipline across all strategies and self-loops.

## PR Risk Assessment (`pr-risk`)
- **level:** `medium`
- **route:** `quick-human`
- **rationale:** Modifies public package implementation under `packages/edge-routing/src/` (path floor: `medium`), introducing an exact dyadic Sturm/Newton cubic hit-distance solver used by `@nodebraid/renderer-svg`, `@nodebraid/renderer-canvas2d`, and `@nodebraid/core`, and tightening `parallel.count`/`parallel.index` validation from `Number.isInteger` to `Number.isSafeInteger` to fix contract-violating silent acceptance/misclassified errors. No public API signature breaks, no persisted state/schema changes, and no high-risk workflow/policy/build paths touched.
- **evidence:** Inspected full diff `655a38f4..de396ded` and connected callers in `packages/renderer-svg/src/{edge-geometry,hit-test}.ts`, `packages/renderer-canvas2d/src/{edge-geometry,hit-test}.ts`, and `packages/core`. Executed read-only checks at `de396ded`: `bun test packages/edge-routing/tests/` (19 pass, 0 fail, 603 assertions), `bun run --filter '@nodebraid/edge-routing' typecheck:self` (0 errors), plus adversarial `bun -e` accuracy and latency probes across fast-path vs exact-path, extreme `±Number.MAX_VALUE` / `Number.MIN_VALUE` cubics, rational/irrational collinear fold-backs, cusps, near-orthogonal jumps, and parallel lane boundaries. Full `bun run check` remains required before merge via `agents:run verify` / CI.
- **rollback:** Single clean `git revert` of the branch commits (or merge commit); pure stateless routing/geometry package with no migrations, persistent artifacts, or irreversible side effects.