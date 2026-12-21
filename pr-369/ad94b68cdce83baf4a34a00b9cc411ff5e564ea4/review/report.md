# Verification report

Run: issue-365-r1-20261221 · ZWkang/nodebraid · issue #365

## Reviewed and published source

- Review base: `b0cc745ff62c7a38aacdf5169648cf2fedccd2aa`
- Independently prepared append parent: `b0cc745ff62c7a38aacdf5169648cf2fedccd2aa`
- Published head: `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4`
- Reviewed local head: `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4`
- Tree: `14812dfbf50eec65a6bae25516db72357fe2f854`
- Complete binary patch SHA-256: `2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) affecting computeRouteArrow, normalizeNormal, and computeHandlesAndLabel used by routeEdge across SVG and Canvas 2D renderers. Public types, exports, and error contracts remain unchanged, normal-range behavior matches pre-change output, and changes are confined to pure deterministic math plus unit tests with no workflow, build, permission, or persistent-state impact.
- spec: medium — Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) and changes arrow/handle/label arc-length computation and normal normalization consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d. Impact is localized to pure deterministic geometry helpers with no public export, type, lifecycle, credential, or workflow changes.
- packages/edge-routing/src/geometry.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) affecting computeRouteArrow, normalizeNormal, and computeHandlesAndLabel used by routeEdge across SVG and Canvas 2D renderers. Public types, exports, and error contracts remain unchanged, normal-range behavior matches pre-change output, and changes are confined to pure deterministic math plus unit tests with no workflow, build, permission, or persistent-state impact.

Evidence: Verified at head ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 (tree 14812dfbf50eec65a6bae25516db72357fe2f854, patch 2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9): bun test packages/edge-routing/tests/ (15 pass, 429 assertions including 8 new extreme-scale regression scenarios), tsgo --noEmit -p packages/edge-routing/tsconfig.json, oxlint (0 warnings/errors), prettier --check, git diff --check, and independent numerical stress tests covering normal-range parity, +/-Number.MAX_VALUE spanning lines/cubics, asymmetric scales, subnormals, and negative zero.

Rollback: Revert commit ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 in git. Rollback is non-destructive with no schema, persistence, or public API migration impact; it simply restores the prior unscaled implementations of normalizeNormal, computeRouteArrow, and computeHandlesAndLabel.

### spec risk: medium

Impact and reasoning: Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) and changes arrow/handle/label arc-length computation and normal normalization consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d. Impact is localized to pure deterministic geometry helpers with no public export, type, lifecycle, credential, or workflow changes.

Evidence: Verified diff b0cc745ff62c7a38aacdf5169648cf2fedccd2aa..ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 (tree 14812dfbf50eec65a6bae25516db72357fe2f854, patch 2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9) touching only packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts; bun test packages/edge-routing/tests/ passed (15/15, 429 assertions), bunx tsgo -p packages/edge-routing/tsconfig.json --noEmit passed, base-vs-head checks confirmed all 8 new regression sub-cases and all 3 Issue #365 minimal reproductions discriminate base vs head, and adversarial boundary checks passed. Full cross-package bun run check remains pending agents:run verify.

Rollback: Revert commit ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 with git revert; the change is pure stateless computation with no persisted data, schema, or external side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Fix finite overflow and subnormal distortion in computeRouteArrow and computeHandlesAndLabel in packages/edge-routing/src/geometry.ts and add regression tests in packages/edge-routing/tests/index.test.ts.

### fix-edge-routing-arrow-and-handles

computeRouteArrow and computeHandlesAndLabel avoid overflow/underflow/subnormal distortion across large diagonal, spanning, multi-segment L-route, and subnormal routes; regression tests pass; full bun run check passes.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Verdict: PASSED

### Revision Identity
- `base`: `b0cc745ff62c7a38aacdf5169648cf2fedccd2aa`
- `head`: `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4`
- `tree`: `14812dfbf50eec65a6bae25516db72357fe2f854`
- `patch`: `2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9`
- Changed files: `packages/edge-routing/src/geometry.ts`, `packages/edge-routing/tests/index.test.ts` (working tree clean; `git diff --check` clean)

### What This Change Does
Replaces raw `Math.hypot` vector normalization and unscaled arc-length summation in `packages/edge-routing/src/geometry.ts` (`normalizeNormal`, `computeRouteArrow`, and `computeHandlesAndLabel`) with max-component direction normalization, exponent-separated (`SpanLength`) arc-length accumulation, forward/backward endpoint traversal, and overflow-safe linear coordinate interpolation. Adds an 8-scenario public-seam regression test in `packages/edge-routing/tests/index.test.ts` covering large diagonal, spanning, L-shaped, asymmetric, extreme-normal, subnormal, and cubic routes.

### Standards & Numerical Audit
- **Documented standards (`AGENTS.md`, `CONTEXT.md`, `docs/agents/principles.md`)**: No violations. Zero new dependencies, zero public signature/type/error-code changes (`packages/edge-routing/src/index.ts` and `packages/edge-routing/src/contracts.ts` untouched), domain vocabulary matches `CONTEXT.md`, formatting/linting/typechecking pass, and tests assert observable behavior through `routeEdge` and `distanceToEdgeRoute` (`principle-test-behavior-not-implementation`).
- **Numerical correctness**:
  - `normalizeVector` and `normalizeSegmentDirection` safely handle `NaN`, `±Infinity`, `0`, `-0`, `±Number.MAX_VALUE`, `±Number.MIN_VALUE`, extreme component ratios, and opposite-sign spanning coordinates via half-scaling without overflow or subnormal distortion.
  - `computeRouteArrow` normalizes fallback `-targetNormal`, preserves exact normal-range parity (`maxArrowDiff = 0` across all 4 strategies), and cannot spuriously overflow `baseX`/`baseY` when both `left` and `right` are finite (by symmetry about the base).
  - `measureSpanLength`, `scaleByPowerOfTwo`, `pointAtScaledDistance`, `pointAtUnscaledDistance`, and `interpolateCoord` preserve finite bounds across spanning `±Number.MAX_VALUE` segments, thousands of `1e308` spans, subnormal routes, and asymmetric span scales:
    - `scaleByPowerOfTwo` is private and only receives bounded finite integer exponents in `[-2098, 1074]` (max 4 loop iterations).
    - In `pointAtUnscaledDistance`, `!Number.isFinite(spanLen)` only occurs when `mantissa >= 1`, so `remaining / span.rawLength.mantissa` cannot spuriously overflow `Number.MAX_VALUE`.
    - In `interpolateCoord`, the `start * (1 - ratio) + end * ratio` branch only runs when `end - start` overflows, which guarantees opposite signs on finite IEEE 754 endpoints and therefore no overflow for `0 < ratio < 1`.

### Findings

#### Blocking Issues
None.

#### Non-Blocking Observations (Judgement Calls / Nice to Have)
1. **Subnormal quantization on mixed macro + subnormal `handleInset`** (`packages/edge-routing/src/geometry.ts:L294`):
   - **What this is:** `pointAtUnscaledDistance` converts each span's `{ mantissa, exp }` back into an unscaled double via `scaleByPowerOfTwo(mantissa, exp)` when `maxExp > 0` and `handleInset < totalLength / 4`.
   - **Observation:** Pure subnormal routes (`maxExp <= 0`), normal routes, and asymmetric large-plus-normal routes are exact; however, if a single route simultaneously combines a macro span (`maxExp > 0`), multiple diagonal subnormal spans (`~Number.MIN_VALUE`) at an endpoint, and a subnormal `handleInset` (`< 2.225e-308`), each subnormal diagonal span quantizes from `sqrt(2) * MIN_VALUE` to `1 * MIN_VALUE`. Scaling `pointAtUnscaledDistance` by `handleInset`'s own exponent instead of `0` would cover that extreme mixed case as well if ever needed.
2. **Extra intermediate array allocation in `computeHandlesAndLabel`** (`packages/edge-routing/src/geometry.ts:L191-L236`):
   - **What this is:** Builds `rawSpans` and then `.map()`s a second `spans` array copying each span object with `{ ...span, scaledLength }`.
   - **Observation:** Measured throughput remains fast (~7 µs per 3-segment straight route, ~21 µs per cubic route), so this is only a minor allocation-trimming opportunity (not a real slowdown).
3. **Minor comment wording mismatch in test #6** (`packages/edge-routing/tests/index.test.ts:L995`):
   - **What this is:** The comment states `stays on the diagonal (y < 5*MIN_VALUE) instead of y = 6*MIN_VALUE`, while `L1011-L1012` assert `5 * mv`.
   - **Observation:** The real-valued midpoint (`~4.975 * MIN_VALUE`) lies on the 5th diagonal span and rounds to `5 * MIN_VALUE` in float64 subnormals (still cleanly separated from the distorted `6 * MIN_VALUE` on the vertical leg). The test assertion is sound and catches the defect; only the comment's `<` vs `<=`/rounding phrasing is slightly imprecise.
4. **Possible light `Duplicated Code` smell (judgement call)** (`packages/edge-routing/src/geometry.ts:L150`, `L437-L440`, `L265-L307`):
   - The clamped `Math.min(1023, Math.max(-1074, Math.floor(Math.log2(...))))` pattern is repeated in `measureSpanLength` and `crossSign`, and `pointAtScaledDistance` / `pointAtUnscaledDistance` share a similar loop skeleton. Both are small and clear as written, so leaving them inline is reasonable under `ponytail`.

### Verification Executed (at `head` `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4`)
- Verified git identity (`HEAD`, `HEAD^{tree}`, clean `git status --short`, `git diff --check`, and canonical `patchDigest(base, head)` via `scripts/local-agent-run.ts`).
- `bun test packages/edge-routing/tests/` — 15 pass, 0 fail (429 assertions).
- `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json` — exit 0.
- `bunx oxlint packages/edge-routing/src/ packages/edge-routing/tests/` — 0 warnings, 0 errors.
- `bunx prettier --check packages/edge-routing/src/geometry.ts packages/edge-routing/tests/index.test.ts` — passed.
- Independent read-only `bun -e` numerical checks:
  - Normal-range parity across all 4 routing strategies (`maxArrowDiff = 0`, handles on route).
  - Extreme-scale direct and `routeEdge` checks: `±Number.MAX_VALUE` spanning lines and cubics across insets `[0, Number.MIN_VALUE, 1e-300, 16, 1e100, 1e307, 0.5 * Number.MAX_VALUE, Number.MAX_VALUE]`, 1,000-span `1e308` route, asymmetric `1e308` + `1e-300` mixes, subnormal routes, `-0` normalization, `cubicPoint` across 10,001 `t` samples at `±Number.MAX_VALUE` (0 overflows), and throughput check (10k 3-segment straight routes in ~71 ms, 1k bezier routes in ~21 ms).
- Not checked in this read-only review: full-repo `bun run check` and browser suites (covered separately by `agents:run verify` / CI).

**Ponytail verdict:** Looks good. Ship.

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) affecting computeRouteArrow, normalizeNormal, and computeHandlesAndLabel used by routeEdge across SVG and Canvas 2D renderers. Public types, exports, and error contracts remain unchanged, normal-range behavior matches pre-change output, and changes are confined to pure deterministic math plus unit tests with no workflow, build, permission, or persistent-state impact.",
    "evidence": "Verified at head ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 (tree 14812dfbf50eec65a6bae25516db72357fe2f854, patch 2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9): bun test packages/edge-routing/tests/ (15 pass, 429 assertions including 8 new extreme-scale regression scenarios), tsgo --noEmit -p packages/edge-routing/tsconfig.json, oxlint (0 warnings/errors), prettier --check, git diff --check, and independent numerical stress tests covering normal-range parity, +/-Number.MAX_VALUE spanning lines/cubics, asymmetric scales, subnormals, and negative zero.",
    "rollback": "Revert commit ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 in git. Rollback is non-destructive with no schema, persistence, or public API migration impact; it simply restores the prior unscaled implementations of normalizeNormal, computeRouteArrow, and computeHandlesAndLabel."
  }
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Verdict: PASSED

### Revision Identity (Verified)
- `base`: `b0cc745ff62c7a38aacdf5169648cf2fedccd2aa` (equals `git merge-base`)
- `head`: `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4`
- `tree`: `14812dfbf50eec65a6bae25516db72357fe2f854`
- `patch`: `2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9` (verified via `patchDigest` in `scripts/local-agent-run.ts`)
- Worktree status: clean (`git status --short` empty)
- Changed files (2): `packages/edge-routing/src/geometry.ts`, `packages/edge-routing/tests/index.test.ts`

### Criterion-by-Criterion Spec Assessment (`ZWkang/nodebraid#365`)

1. **AC 1 — Safe direction normalization in `computeRouteArrow`**: **PASS**
   - Spec: *"`computeRouteArrow` normalizes segment/control differences safely against both raw difference overflow (half-scaling) and `Math.hypot` overflow/subnormal distortion (max-norm scaling), orienting end arrows accurately on valid large diagonal, spanning, and subnormal line/cubic routes."*
   - Implementation (`packages/edge-routing/src/geometry.ts:L33-L102`): `normalizeSegmentDirection` half-scales `(to.x / 2 - from.x / 2, to.y / 2 - from.y / 2)` whenever raw subtraction overflows, then delegates to `normalizeVector`, which scales by `maxComp = Math.max(Math.abs(dx), Math.abs(dy))` before `Math.hypot(sx, sy)`. `computeRouteArrow` applies this across line segments, all three cubic tangent fallbacks (`control2 -> end`, `control1 -> end`, `start -> end`), and the `-targetNormal` fallback.
   - `normalizeNormal` (`packages/edge-routing/src/geometry.ts:L53-L55`) also delegates to `normalizeVector`, preserving rejection (`null` -> `INVALID_ROUTE_INPUT`) for zero and non-finite normals while accepting valid large/subnormal finite normals per `route-edge.ts` ("must be a non-zero finite vector").

2. **AC 2 — Scale-normalized arc length & overflow-safe interpolation in `computeHandlesAndLabel`**: **PASS**
   - Spec: *"`computeHandlesAndLabel` computes scaled span lengths / normalized total length so valid finite multi-segment routes with large coordinates or `totalLength > Number.MAX_VALUE` (and subnormal routes where raw `Math.hypot` distorts or underflows) place `sourceHandle`, `targetHandle`, and `labelPoint` accurately along the route instead of falling back to chord midpoint, while avoiding overflow in `span.start + (span.end - span.start) * ratio`."*
   - Implementation (`packages/edge-routing/src/geometry.ts:L104-L307`):
     - `measureSpanLength` half-scales overflowing deltas (`extraExp = 1`) and returns `{ mantissa, exp }` via clamped `compExp ∈ [-1074, 1023]` and max-norm scaled `Math.hypot`, eliminating both large-coordinate overflow and subnormal `√2` distortion.
     - `scaleByPowerOfTwo` scales in exact `±512` exponent chunks, keeping `scaledLength`, `totalScaledLength`, and `scaledHandleInset` free of intermediate overflow/underflow.
     - `computeHandlesAndLabel` walks from `target` backward (`fromEnd = true`) for `targetHandle` and chooses `pointAtUnscaledDistance` when `maxExp > 0` and `handleInset < totalLength / 4` (retaining exact accuracy on short terminal spans after huge spans and handling spans with `spanLen === Infinity` via `scaleByPowerOfTwo(remaining / mantissa, -exp)`), and `pointAtScaledDistance` otherwise and for `labelPoint`.
     - `interpolateCoord` falls back to convex combination `start * (1 - ratio) + end * ratio` whenever `end - start` overflows, keeping spanning interpolation finite.

3. **AC 3 — Regression tests in `packages/edge-routing/tests/index.test.ts`**: **PASS**
   - Spec: *"Regression tests in `packages/edge-routing/tests/index.test.ts` cover large diagonal (`1.5e308`) and subnormal (`Number.MIN_VALUE`) `routeEdge` arrows and large L-shaped waypoint route `labelPoint`/`sourceHandle`/`targetHandle` placement."*
   - Implementation (`packages/edge-routing/tests/index.test.ts:L915-L1047`): Adds 8 sub-cases covering large diagonal (`1.5e308`), subnormal (`Number.MIN_VALUE`), large L-shaped waypoint route, asymmetric L-route (`1.5e308` + `100`), extreme normal normalization, subnormal multi-segment L-route, large diagonal cubic Bézier, and large spanning diagonal straight route.
   - Base-vs-head check confirmed all 8 sub-cases strictly discriminate `base` (`b0cc745f`) from `head` (`ad94b68c`).

4. **AC 4 — Full `bun run check` passes**: **DEFERRED TO VERIFY STEP (Out of read-only reviewer scope)**
   - Targeted read-only unit, typecheck, and numerical verification passed on `ad94b68c`; full `bun run check` is executed by `agents:run verify` per `AGENTS.md`.

5. **Scope & Public Contract Check**: **PASS**
   - No changes to `packages/edge-routing/src/index.ts`, `packages/edge-routing/src/contracts.ts`, or files outside `packages/edge-routing/`. No breaking API or behavior changes on ordinary finite routes.

### Minor Non-Blocking Observations (No Spec Failures)
- `packages/edge-routing/tests/index.test.ts:L995`: Comment states `(y < 5*MIN_VALUE)`, while the exact midpoint (`~4.975*MIN_VALUE`) rounds in IEEE 754 subnormal arithmetic to `5*MIN_VALUE` (correctly asserted on L1012 and still discriminating `base`'s `6*MIN_VALUE`).
- `packages/edge-routing/tests/index.test.ts:L1015`: Comment states `largeDiagCubic` would fall back to chord midpoint `(0, 0)` on `base`; because `routeBezier` sets `preferredLabelPoint` for perpendicular cardinal normals, `labelPoint` was already on-curve on `base`, while `sourceHandle` and `targetHandle` fell back to endpoints and are discriminated by L1030–L1031. Independent verification confirmed non-cardinal cubic routes without `preferredLabelPoint` also fix `labelPoint`.

### Verification Executed (Read-Only at `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4`)
- `bun test packages/edge-routing/tests/` — **15 pass, 0 fail (429 `expect()` calls)**.
- `bunx tsgo -p packages/edge-routing/tsconfig.json --noEmit` — **exit 0, no diagnostics**.
- Read-only `bun -e` base-vs-head harness comparing `b0cc745ff62c7a38aacdf5169648cf2fedccd2aa` against `ad94b68cdce83baf4a34a00b9cc411ff5e564ea4` across all 3 Issue #365 minimal reproductions and all 8 new test sub-cases — confirmed every case fails on `base` and passes on `head`.
- Read-only `bun -e` adversarial checks on `computeRouteArrow`, `computeHandlesAndLabel`, `normalizeNormal`, and `interpolateCoord` covering spanning lines and all 3 cubic tangent fallback tiers (`-1.5e308 -> 1.5e308`), subnormal cubics and normal fallbacks, extreme asymmetric spans (`1.5e308` + `100*MIN_VALUE`), subnormal `handleInset < totalLength / 4`, near-`Number.MAX_VALUE` interpolation boundaries, non-cardinal large cubic `labelPoint`, zero-length/empty segments, and invalid zero/non-finite normal rejection — **all passed**.
- Note: Consumer workspace suites (`renderer-svg`, `renderer-canvas2d`, root `boundary-reads`) require built workspace artifacts and were not built in this read-only review; full cross-package verification remains covered by `agents:run verify` (`bun run check`).

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) and changes arrow/handle/label arc-length computation and normal normalization consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d. Impact is localized to pure deterministic geometry helpers with no public export, type, lifecycle, credential, or workflow changes.",
    "evidence": "Verified diff b0cc745ff62c7a38aacdf5169648cf2fedccd2aa..ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 (tree 14812dfbf50eec65a6bae25516db72357fe2f854, patch 2d97ab421dba516ed1ced1fb17285e3c9964ad229f0ad9518a3be8845787f7b9) touching only packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts; bun test packages/edge-routing/tests/ passed (15/15, 429 assertions), bunx tsgo -p packages/edge-routing/tsconfig.json --noEmit passed, base-vs-head checks confirmed all 8 new regression sub-cases and all 3 Issue #365 minimal reproductions discriminate base vs head, and adversarial boundary checks passed. Full cross-package bun run check remains pending agents:run verify.",
    "rollback": "Revert commit ad94b68cdce83baf4a34a00b9cc411ff5e564ea4 with git revert; the change is pure stateless computation with no persisted data, schema, or external side effects."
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
