# Verification report

Run: issue-357-r1-20261218 · ZWkang/nodebraid · issue #357

## Reviewed and published source

- Review base: `8da81275b07f413f590a3ca431877151a6210918`
- Independently prepared append parent: `8da81275b07f413f590a3ca431877151a6210918`
- Published head: `7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31`
- Reviewed local head: `7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31`
- Tree: `8337a109d50b4d54aaa0f22faf318af672c34103`
- Complete binary patch SHA-256: `25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public package geometry implementation in packages/edge-routing/src/geometry.ts (subject to the packages/*/src/ minimum medium floor) affecting Bézier bounds extrema and arrow triangle hit-testing consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d. Public contracts, exports, and runtime boundaries are unchanged, and no high-risk policy, permission, build, or destructive state surfaces are touched.
- spec: medium — Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (medium path floor under pr-risk) affecting cubic Bézier bounds (computeRouteBounds) and arrow hit-testing (distanceToEdgeRoute), consumed by packages/core, packages/renderer-svg, and packages/renderer-canvas2d. No public API signature, permission, credential, persistence, build, or workflow-policy changes.
- packages/edge-routing/src/geometry.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public package geometry implementation in packages/edge-routing/src/geometry.ts (subject to the packages/*/src/ minimum medium floor) affecting Bézier bounds extrema and arrow triangle hit-testing consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d. Public contracts, exports, and runtime boundaries are unchanged, and no high-risk policy, permission, build, or destructive state surfaces are touched.

Evidence: Verified exact head 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31, tree 8337a109d50b4d54aaa0f22faf318af672c34103, and patch SHA-256 25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112 across packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts. Passed bun test packages/edge-routing/tests/ (14/14, 396 expect calls), bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json, bunx oxlint, bunx prettier --check, git diff --check, and read-only exact-BigInt/extreme-scale numerical checks; full repo check and cross-package browser/consumer suites remain for agents:run verify.

Rollback: Run git revert 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31 to restore packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts. The change is purely stateless geometry math with no persisted data, schema changes, or irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (medium path floor under pr-risk) affecting cubic Bézier bounds (computeRouteBounds) and arrow hit-testing (distanceToEdgeRoute), consumed by packages/core, packages/renderer-svg, and packages/renderer-canvas2d. No public API signature, permission, credential, persistence, build, or workflow-policy changes.

Evidence: Verified exact base 8da81275b07f413f590a3ca431877151a6210918, head 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31, tree 8337a109d50b4d54aaa0f22faf318af672c34103, and binary patch digest 25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112 across packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts. Read-only checks passed: bun test packages/edge-routing/tests/ (14/14, 396 assertions), bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json, git diff --check HEAD^..HEAD, plus standalone base-vs-head probes confirming Issue #357 reproductions, test discrimination, extreme-scale/subnormal/high-aspect-ratio handling, and 0/10,000 normal-range triangle parity mismatches. Full bun run check remains pending managed agents:run verify.

Rollback: Revert commit 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31 (git revert 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31) to restore packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts to base 8da81275b07f413f590a3ca431877151a6210918; pure computation with no persisted state, schema, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #357: scale-normalize cubicAxisExtrema and distanceToTriangle in @nodebraid/edge-routing to avoid finite overflow/underflow

### scale-normalize-edge-routing-geometry

Translate and scale-normalize coordinates in cubicAxisExtrema and distanceToTriangle so bezier route bounds and arrow interior hit-testing stay accurate across extreme large and small finite coordinate scales, with regression tests.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Independent Standards Code Review (Round 4) — Issue #357

**Verdict:** `passed`

### Verified Revision Identity
- **Branch:** `feat/issue-357`
- **Base (`HEAD^`):** `8da81275b07f413f590a3ca431877151a6210918`
- **Head:** `7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31`
- **Tree:** `8337a109d50b4d54aaa0f22faf318af672c34103`
- **Binary patch SHA-256:** `25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112`
- **Working tree:** clean (`git status --short` empty)
- **Changed files:** `packages/edge-routing/src/geometry.ts`, `packages/edge-routing/tests/index.test.ts` (`2 files changed, 297 insertions(+), 14 deletions(-)`)

### What This Change Does
Replaces unnormalized cubic extrema and triangle cross-product math in `packages/edge-routing/src/geometry.ts` with delta-normalized Citardauq root finding in `cubicAxisExtrema` and an exact-exponent `crossSign` helper plus half-scaling overflow guards (including `bcx, bcy, bpx, bpy`) in `distanceToTriangle`, backed by public-seam regression tests in `packages/edge-routing/tests/index.test.ts`.

### Audit Summary
- **Documented standards & domain boundaries:** Preserves zero-runtime/zero-DOM purity (ADR-0099), existing public exports (`packages/edge-routing/src/index.ts`, `contracts.ts`), strict types, and hot-path zero-allocation pointer hit-testing (`packages/renderer-svg/src/hit-test.ts`, `packages/renderer-canvas2d/src/hit-test.ts`; assumed load: hundreds–thousands of edges per pointer move).
- **Numerical correctness (`crossSign`, `distanceToTriangle`, `cubicAxisExtrema`):**
  - `crossSign`: All finite nonzero IEEE 754 doubles (including `Number.MIN_VALUE`, subnormals near `2^-1030`, and `Number.MAX_VALUE`) normalize via exact power-of-2 division into `[1 - 2^-44, 2)` with zero mantissa rounding; `|diff| > 2` short-circuit is provably sound (`8 * (1 - 2^-44)^2 > 4`). Exact BigInt rational fuzzing found 0 sign flips and 0 false non-zeros on exact zeros.
  - `distanceToTriangle`: Bounding-box precheck is monotone-safe in IEEE 754, eliminates `crossSign` calls on exterior pointer tests, and half-scaling stays finite even at `±Number.MAX_VALUE`. Anchoring `s3` at `tip` (`crossSign(px, py, cx, cy)`) matches `s1` symmetrically around `tip` with standard `<= 0.5 ULP` relative coordinate precision.
  - `cubicAxisExtrema`: Half-scaling handles spanning `±1e308` controls (`halfScaledBezier` genuinely hits `raw dx = ±Infinity`), `|a| < 1e-12` guarantees `|b| >= 0.5 - 1e-12` for any root in `(0, 1)`, and Citardauq with `q === 0` guard avoids cancellation and `0 / 0`.
- **Fowler smell baseline:** No actionable smells. Repeating the clamped exponent expression 4 times inside `crossSign` avoids hot-path helper overhead; dual `Number.isFinite` checks in `distanceToTriangle` have distinct jobs (overflow trigger vs. non-finite input guard).

### Findings

**Must fix:** None.

**Should fix (non-blocking judgement call):**
1. **No test isolates `bcx`/`bcy`/`bpx`/`bpy`-only overflow in `distanceToTriangle`** (`packages/edge-routing/src/geometry.ts:L345-348`, `packages/edge-routing/tests/index.test.ts:L810-820`)
   - **What this is:** The half-scaling guard checks `bcx, bcy, bpx, bpy` so triangles whose tip-to-vertex differences stay finite while the base edge overflows still run the interior test.
   - **Problem:** In `spanningArrowRoute`, `bx = -1e308 - 1e308 = -Infinity` already triggers half-scaling, so deleting lines 345–348 leaves all tests passing even though a direct `distanceToEdgeRoute` call with `{ tip: { x: 0, y: 1e307 }, left: { x: -1e308, y: 0 }, right: { x: 1e308, y: 0 } }` and point `{ x: 0, y: 5e306 }` would falsely return `5e306` instead of `0`. (`routeEdge()` itself cannot produce such an arrow because `validateFiniteResult` rejects infinite `bounds.width`.)
   - **Fix:** Optionally add one assertion on a `tip: (0, 1e307), left: (-1e308, 0), right: (1e308, 0)` arrow inside the existing extreme-scale test.
   - **If we skip it:** No current bug; a future refactor dropping `bcx/bcy/bpx/bpy` from the overflow guard would not be caught automatically.

### Observed Checks & Limits (at `7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31`)
- `bun test packages/edge-routing/tests/` — **passed** (14 pass, 0 fail, 396 assertions across 2 files)
- `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json` — **passed** (exit 0)
- `bunx oxlint packages/edge-routing/src/geometry.ts packages/edge-routing/tests/index.test.ts` — **passed** (0 warnings, 0 errors)
- `bunx prettier --check packages/edge-routing/src/geometry.ts packages/edge-routing/tests/index.test.ts` — **passed**
- `git diff --check HEAD^..HEAD` and `git diff --check` — **passed**
- Read-only `bun -e` numerical checks: exact BigInt rational fuzzing of `crossSign` (0 sign flips, 0 non-zeros on exact zeros), `Math.log2` power-of-2 boundary sweep (`e ∈ [-1074, 1023]`, normalized range `[0.9999999999999432, 1.9999999999999998]`), `cubicAxisExtrema` bounds fuzzing (7 scales `1e-300..1e307` × 10 shapes, 0 failures), plus `MAX_VALUE`, subnormal, `bcx`-only overflow, and collinear checks.
- **Not checked:** Full monorepo `bun run check`, sibling consumer tests (`packages/core/tests/index.test.ts`, `tests/boundary-reads.test.ts`, SVG/Canvas 2D renderer and browser suites), which require building sibling workspace declarations and are deferred to `agents:run verify`.

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public package geometry implementation in packages/edge-routing/src/geometry.ts (subject to the packages/*/src/ minimum medium floor) affecting Bézier bounds extrema and arrow triangle hit-testing consumed by @nodebraid/core, @nodebraid/renderer-svg, and @nodebraid/renderer-canvas2d. Public contracts, exports, and runtime boundaries are unchanged, and no high-risk policy, permission, build, or destructive state surfaces are touched.",
  "evidence": "Verified exact head 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31, tree 8337a109d50b4d54aaa0f22faf318af672c34103, and patch SHA-256 25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112 across packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts. Passed bun test packages/edge-routing/tests/ (14/14, 396 expect calls), bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json, bunx oxlint, bunx prettier --check, git diff --check, and read-only exact-BigInt/extreme-scale numerical checks; full repo check and cross-package browser/consumer suites remain for agents:run verify.",
  "rollback": "Run git revert 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31 to restore packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts. The change is purely stateless geometry math with no persisted data, schema changes, or irreversible side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Review (Round 4) — Issue #357

- **Verdict**: `passed`
- **Verified Revision Identity**:
  - Branch: `feat/issue-357`
  - Base (`HEAD^`): `8da81275b07f413f590a3ca431877151a6210918`
  - Head: `7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31`
  - Tree: `8337a109d50b4d54aaa0f22faf318af672c34103`
  - Canonical binary patch SHA-256 (`patchDigest`): `25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112`
  - Changed files (clean worktree): `packages/edge-routing/src/geometry.ts`, `packages/edge-routing/tests/index.test.ts`

### Acceptance Criteria Trace

| AC | Requirement Summary | Status | Evidence |
| --- | --- | --- | --- |
| AC 1 | Translate & scale-normalize `cubicAxisExtrema` (half-scaling overflow + relative small-scale thresholds + large offsets) for `computeRouteBounds` | Satisfied | `packages/edge-routing/src/geometry.ts` (`cubicAxisExtrema`, L220-257): consecutive differences translate offsets, half-scaling handles finite-difference overflow (`±1e308`), `scale` normalizes `u0,u1,u2` to `[-1,1]` so `1e-12` thresholds are relative, Citardauq root formula avoids cancellation. Verified against base across `1e156`, `1e307`, spanning `±1e308` (raw diffs `[Infinity, 0, -Infinity]`), `1e-14`, subnormals (`1e-315`, `5e-324`), and large offsets (`1e14 + 0.05`, `1e307 + 1e293`). |
| AC 2 | Translate & scale-normalize `distanceToTriangle` (matching `distanceToSegment`/`distanceToCubic` scaling discipline) for interior hit-testing without overflow/underflow while preserving exterior & degenerate distance | Satisfied | `packages/edge-routing/src/geometry.ts` (`crossSign`, L298-324; `distanceToTriangle`, L326-389): vertex-relative differences with half-scaling fallback, AABB guard, and per-factor power-of-2 exponent normalization in `crossSign` (zero mantissa rounding, exact sign parity across `[-1074..1023]`, 0/50k random `crossSign` mismatches, 0/10k random normal-range triangle mismatches vs base). Verified interior `0` and finite exterior/degenerate distances for `1e160`, `1e-170`, spanning `±1e308`, subnormals (`1e-315`), high-aspect-ratio (`1e307/1e-17`, `1e308/1e-15`, `±1e308/1e-320`, `1e307/1e10`), diagonal collinear, and extreme-ratio collinear triangles. |
| AC 3 | Regression tests in `packages/edge-routing/tests/index.test.ts` covering `1e156`/`1e307`, `1e-14` Bézier bounds and `1e160`, `1e-170` arrow interior hit-testing | Satisfied | `packages/edge-routing/tests/index.test.ts` (L725-913): covers all required scales plus spanning `±1e308`, large offset `1e14`, exterior/degenerate/diagonal/extreme-ratio collinear, and slender `1e307/1e-17` & `1e308/1e-15` cases. Confirmed discrimination: all 5 Bézier cases and all 3 large/spanning/small arrow interior cases fail on base `8da81275b07f413f590a3ca431877151a6210918` and pass on head; parity/guard assertions match base exactly. |
| AC 4 | Full `bun run check` passes | Pending managed verify | Read-only package checks passed at head `7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31`: `bun test packages/edge-routing/tests/` (14 pass, 0 fail, 396 assertions), `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json` (exit 0), `git diff --check HEAD^..HEAD` (clean). Full `bun run check` remains for `agents:run verify`. |

### Findings

- **(a) Missing or partial requirements**: None in the patch (AC 4 full `bun run check` is deferred to managed `agents:run verify`).
- **(b) Scope creep**: None. Only `packages/edge-routing/src/geometry.ts` and `packages/edge-routing/tests/index.test.ts` changed; no public exports, signatures, error contracts, or ADR-0099 invariants changed.
- **(c) Implementation defects**: None. (Non-blocking note: `s3 = crossSign(px, py, cx, cy)` anchors edge `c->a` at `tip` instead of `right`, shifting sub-ULP `< Number.EPSILON * scale` resolution on edge `c->a` from `right` to `tip`, within IEEE 754 ULP tolerance and symmetric around `arrow.tip`.)

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (medium path floor under pr-risk) affecting cubic Bézier bounds (computeRouteBounds) and arrow hit-testing (distanceToEdgeRoute), consumed by packages/core, packages/renderer-svg, and packages/renderer-canvas2d. No public API signature, permission, credential, persistence, build, or workflow-policy changes.",
  "evidence": "Verified exact base 8da81275b07f413f590a3ca431877151a6210918, head 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31, tree 8337a109d50b4d54aaa0f22faf318af672c34103, and binary patch digest 25c6696fd8c9af67205a23b743ad2438faf0b55d307b1f8a0b5590c0fa9ac112 across packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts. Read-only checks passed: bun test packages/edge-routing/tests/ (14/14, 396 assertions), bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json, git diff --check HEAD^..HEAD, plus standalone base-vs-head probes confirming Issue #357 reproductions, test discrimination, extreme-scale/subnormal/high-aspect-ratio handling, and 0/10,000 normal-range triangle parity mismatches. Full bun run check remains pending managed agents:run verify.",
  "rollback": "Revert commit 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31 (git revert 7c4b2d59e99d5f5c6fed718a125fbbbf8f7d7d31) to restore packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts to base 8da81275b07f413f590a3ca431877151a6210918; pure computation with no persisted state, schema, or irreversible side effects."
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
