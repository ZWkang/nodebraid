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