# Verification report

Run: issue-419-r3-20261221 · ZWkang/nodebraid · issue #419

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `769c02d03a4d28ac7d2cfb714b89038caabfecd6`
- Published head: `de396ded3659b2339edde4b51d354413cda262e4`
- Reviewed local head: `de396ded3659b2339edde4b51d354413cda262e4`
- Tree: `8d8f01da190f7585c707b04b8cd29fa0e27892cd`
- Complete binary patch SHA-256: `e41b1647847f10cc995f158ebdc6cde08fa9ae5dc905c97dd6eaaf33833773ea`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Changes touch public framework source files under packages/edge-routing/src/, enforcing a medium path floor. Introduces exact BigInt dyadic Sturm/Newton cubic hit-distance computation in geometry.ts and tightens parallel.count/parallel.index validation to Number.isSafeInteger in route-edge.ts. Public contracts remain compatible and blast radius is confined to deterministic geometry/routing calculations.
- spec: medium — Modifies public package implementation under packages/edge-routing/src/ (path floor: medium), introducing an exact dyadic Sturm/Newton cubic hit-distance solver used by renderers and @nodebraid/core, and tightening parallel.count/parallel.index validation from Number.isInteger to Number.isSafeInteger.
- packages/edge-routing/src/geometry.ts: minimum medium risk.
- packages/edge-routing/src/route-edge.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Changes touch public framework source files under packages/edge-routing/src/, enforcing a medium path floor. Introduces exact BigInt dyadic Sturm/Newton cubic hit-distance computation in geometry.ts and tightens parallel.count/parallel.index validation to Number.isSafeInteger in route-edge.ts. Public contracts remain compatible and blast radius is confined to deterministic geometry/routing calculations.

Evidence: Full cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..de396ded3659b2339edde4b51d354413cda262e4 (tree 8d8f01da190f7585c707b04b8cd29fa0e27892cd, patch e41b1647847f10cc995f158ebdc6cde08fa9ae5dc905c97dd6eaaf33833773ea) and connected callers reviewed; bun test packages/edge-routing/tests/ (19 pass, 0 fail, 603 expects), typecheck:self, oxlint, prettier --check, git diff --check, and 3,000-case fuzz plus extreme adversarial probes passed. Route: quick-human.

Rollback: Revert the merge commit (or commits 384954e6..de396ded) via standard git revert. Stateless pure geometry and input validation with no persistent data, schema, or external side effects.

### spec risk: medium

Impact and reasoning: Modifies public package implementation under packages/edge-routing/src/ (path floor: medium), introducing an exact dyadic Sturm/Newton cubic hit-distance solver used by renderers and @nodebraid/core, and tightening parallel.count/parallel.index validation from Number.isInteger to Number.isSafeInteger.

Evidence: Inspected full diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..de396ded3659b2339edde4b51d354413cda262e4 (tree 8d8f01da190f7585c707b04b8cd29fa0e27892cd, patch e41b1647847f10cc995f158ebdc6cde08fa9ae5dc905c97dd6eaaf33833773ea) and connected callers in renderer-svg, renderer-canvas2d, and core; executed bun test packages/edge-routing/tests/ (19 pass, 0 fail, 603 assertions), typecheck:self (0 errors), and 5,000+ fast-path vs exact-path and extreme adversarial probes.

Rollback: Single clean git revert of the branch commits (or merge commit); pure stateless routing/geometry package with no migrations, persistent artifacts, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

fix(edge-routing): harden distanceToCubic for spanning/extreme Bezier coordinates and require safe integers for parallel lanes

### exact-dyadic-cubic-distance

distanceToCubic computes accurate finite distances via curvature-scaled exact collinear extrema, square-free Sturm isolation, clamped endpoint scale jumps, and adaptive Newton/bisection refinement behind a normal-scale fast path

Dependencies: none

### safe-integer-parallel-lanes

routeEdge rejects unsafe integers for parallel.count and parallel.index with EdgeRoutingError(INVALID_ROUTE_INPUT) regardless of spacing while accepting upper safe integers

Dependencies: none

### regression-tests

All edge-routing unit tests and managed full check pass

Dependencies: exact-dyadic-cubic-distance, safe-integer-parallel-lanes

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards Code Review R3 — Issue #419 (`feat/issue-419`)

### Review Identity
- **base**: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **head**: `de396ded3659b2339edde4b51d354413cda262e4`
- **tree**: `8d8f01da190f7585c707b04b8cd29fa0e27892cd`
- **patch (binary SHA-256)**: `8f77903e834dcd498106f7e222cf7f656886957e924af6d979c8dd2c0007279d`
- **changed files**:
  - `packages/edge-routing/src/geometry.ts`
  - `packages/edge-routing/src/route-edge.ts`
  - `packages/edge-routing/tests/index.test.ts`
- **commits**: `384954e6`, `769c02d0`, `de396ded`

### Verdict: `PASSED`

### Ponytail & Standards Summary
**What this change does:** Replaces float64-cancellation-prone cubic Bezier hit-distance computation with an exact BigInt dyadic solver (collinear fold-back extremum projection plus square-free Sturm root isolation and safeguarded Newton/bisection refinement) behind a normal-scale (`maxCoord <= 1e5`) float64 fast path in `packages/edge-routing/src/geometry.ts`, and tightens `parallel.count` / `parallel.index` input validation to `Number.isSafeInteger` in `packages/edge-routing/src/route-edge.ts`.

**Expected load assumed:** Interactive canvas hit-testing via `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts`, where `@nodebraid/spatial-index` broad-phase culls to a handful of candidate edges per pointer event (plus direct `@nodebraid/edge-routing` / `@nodebraid/core` library calls across full finite IEEE-754 coordinate ranges).

**R2 Resolution Verification:**
1. **Collinear extremum precision scaling (`packages/edge-routing/src/geometry.ts:939-1006`, `1244-1287`):** `maxCurvExp` derives from `c2`/`c3` norms and sets `precisionBits = Math.max(EXACT_COLLINEAR_EXTRA_BITS, Math.ceil((maxCurvExp + 1140) / 2))`, threaded through `exactQuadraticUnitRoots` -> `positiveHalfQuadraticRoots` -> `rationalToDyadic`. Keeps `O(||B''|| * dt^2)` below `2^-1137` (>60 bits below `Number.MIN_VALUE`) across degree-1/degree-2 rational (`t* = 1/3, 2/3, 2/5, 3/5`), irrational, horizontal, vertical, diagonal, and extreme asymmetric (`2^1020` / `5e-324`) fold-backs.
2. **Clamped endpoint scale jump (`packages/edge-routing/src/geometry.ts:1083-1119`):** Both `lo === 0n` (`L1089`) and `hi === 1n << BigInt(shift)` (`L1105`) clamp `jumpShift = Math.min(estShift, EXACT_CUBIC_MAX_SHIFT - 1)`, cutting `2^1020` near-orthogonal endpoint root latency to ~1.7–1.9 ms with exact `Number.MIN_VALUE` results.
3. **Adaptive Newton step & cooldown (`packages/edge-routing/src/geometry.ts:1076-1190`):** `newtonStepCap` (starts at `32`, doubles on good gain, resets to `16` with `newtonCooldown = 8` on small/zero gain or `4` when out of bracket) avoids wasted 2600-bit probes in multiple-root/cusp basins (`2^1015` non-dyadic cusp: 3.7 ms on-curve, 12.7 ms at subnormal offset `5e-324`).
4. **Shared `bigIntBitLength` (`packages/edge-routing/src/geometry.ts:934-937`, `940`, `989`, `1036`, `1056`, `1088`, `1104`, `1164`):** Consistently reused across all new bit-length sites, including `dyadicMsbExp` and `isTightEnough`.
5. **Regression tests (`packages/edge-routing/tests/index.test.ts:1409-1758`):** Public-seam behavioral tests cover every R2 finding (11b rational/irrational horizontal & diagonal collinear fold-backs through `2^1000`, 11c forward & reversed near-orthogonal endpoint jumps, 8 dyadic/non-dyadic cusps through `2^1015`/`1e306`, 12 `B''`-dominated minimum, and `routeEdge` safe-integer bounds).

**Findings:** None (0 documented-standard violations, 0 Must fix, 0 Should fix, 0 Nice to have).
- **Documented standards & principles checked:** Naming, formatting, lint, strict types, `CONTEXT.md` terminology, `principle-boundary-discipline` (`route-edge.ts:134-139` boundary validation, `geometry.ts:1316-1324` non-finite guard), `principle-laziness-protocol` / `principle-minimize-reader-load` (every added helper has live callers; keeping exact cubic math inside `geometry.ts` avoids exporting private dyadic primitives; `exactIntPolyDerivative` vs `intPolyDerivative` have distinct required scaling contracts), and `principle-test-behavior-not-implementation` (all assertions go through public exports).
- **Smell baseline checked:** No actionable smells. The two endpoint jump branches (`geometry.ts:1084-1118`) are intentionally kept inline (15 lines each with distinct sign/eval/update semantics) to minimize reader load.

Looks good. Ship.

### Checks Executed (at `de396ded3659b2339edde4b51d354413cda262e4`)
- `bun test packages/edge-routing/tests/`: 19 pass, 0 fail, 603 expects (99 ms).
- `bun run --filter '@nodebraid/edge-routing' typecheck:self`: passed (168 ms).
- `bunx oxlint packages/edge-routing/src/geometry.ts packages/edge-routing/src/route-edge.ts packages/edge-routing/tests/index.test.ts`: 0 warnings, 0 errors.
- `bunx prettier --check packages/edge-routing/src/geometry.ts packages/edge-routing/src/route-edge.ts packages/edge-routing/tests/index.test.ts`: passed.
- `git diff --check 655a38f45e10ef712a43b27cd86a4110e0d58aca..de396ded3659b2339edde4b51d354413cda262e4`: clean.
- Read-only adversarial `bun -e` probes:
  - 3,000-case randomized fast-path vs exact-path (`2^30`-scaled) fuzz across `maxCoord <= 1e5` (general, tiny remote, nearly collinear, sharp fold-backs/loops, degenerate controls): max relative error `3.28e-14`.
  - Extreme latency & accuracy: `2^1015` cusp subnormal offset (12.7 ms, exact `5e-324`), `2^1020` near-orthogonal fwd/rev (1.7–1.9 ms, exact `5e-324`), `2^1020` degree-5 3-close-root bifurcation `~2^-1046` apart (11.9 ms, exact `2^-1021`), `2^1015` nearly collinear (`5e-324` y-perturbation) at origin (59.8 ms, exact `0`), `2^1000` vertical/same-half two-root/inflection collinear fold-backs (all exact), 1,000 normal-scale hit tests (0.05 ms/edge far, 0.185 ms/edge near-curve).
- **Not checked:** Downstream workspace builds/full monorepo `bun run check` (read-only review scope; delegated to `agents:run verify`).

### `pr-risk` Assessment
- **level**: `medium`
- **route**: `quick-human`
- **rationale**: Changes touch public framework source files under `packages/edge-routing/src/`, which enforces a `medium` path floor. The patch introduces exact BigInt dyadic Sturm/Newton cubic hit-distance computation in `packages/edge-routing/src/geometry.ts` and tightens `parallel.count`/`parallel.index` validation to `Number.isSafeInteger` in `packages/edge-routing/src/route-edge.ts`. Public contracts remain compatible, blast radius is confined to pure deterministic routing/hit-distance calculations consumed by renderer hit-testing, and no high-risk paths (permissions, credentials, build/CI/workflow/agent policy) are modified.
- **evidence**: Full cumulative diff `655a38f45e10ef712a43b27cd86a4110e0d58aca..de396ded3659b2339edde4b51d354413cda262e4` and connected callers (`packages/renderer-canvas2d/src/hit-test.ts`, `packages/renderer-svg/src/hit-test.ts`, `packages/edge-routing/src/index.ts`, `packages/edge-routing/src/contracts.ts`) reviewed; `bun test packages/edge-routing/tests/` (19 pass, 0 fail), `typecheck:self`, `oxlint`, `prettier --check`, `git diff --check`, and independent adversarial accuracy/latency probes all passed at `de396ded3659b2339edde4b51d354413cda262e4`.
- **rollback**: Revert the merge commit (or commits `384954e6..de396ded`) via standard `git revert`. Stateless pure geometry and input validation with no persistent data, schema, or external side effects.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
