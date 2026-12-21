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