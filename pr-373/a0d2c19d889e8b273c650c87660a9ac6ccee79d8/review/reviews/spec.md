## Verdict: PASSED

Independent Spec Compliance Review (Round 2) for Issue #366 (`feat/issue-366`). All requirements and reproduction scenarios in Issue #366 are satisfied across both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg`, public contracts and error boundaries remain intact, and no scope creep or weakened test assertions were found.

### Revision Identity
- **base**: `3f9ab5b0ccbd6182c48df7d65a6e77dede2daafe` (confirmed merge-base)
- **head**: `a0d2c19d889e8b273c650c87660a9ac6ccee79d8` (`fix(renderers): avoid hit-test segment projection overflow and absorption`, `Refs #366`)
- **tree**: `0faaafe40d21967d7f80f6133d8ef2e52343a94a`
- **patch**: `33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538` (verified via `patchDigest(base, head)`)
- **working tree**: clean (`git status --short` empty, `git diff --check` clean)
- **changed files**:
  - `M packages/renderer-canvas2d/src/hit-test.ts`
  - `A packages/renderer-canvas2d/tests/hit-test.test.ts`
  - `M packages/renderer-svg/src/hit-test.ts`
  - `A packages/renderer-svg/tests/hit-test.test.ts`

### Requirement Compliance

| Requirement (Issue #366) | Status | Verification / Code Reference |
| --- | --- | --- |
| Replace unscaled `distanceToSegment` (`dx*dx + dy*dy`) and overflowing `sourceScreen`/`destinationScreen` projection in `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts` | PASS | Identical `distanceToProjectedSegment` + `exactProjectedDistanceToSegment` implementation in `packages/renderer-canvas2d/src/hit-test.ts` (L206, L265–450) and `packages/renderer-svg/src/hit-test.ts` (L231, L285–470). |
| Handle `\|dx\|, \|dy\| > 1e154` (repro `(-1e155, 50) -> (1e155, 50)` and `(0, 50) -> (1e155, 50)`) | PASS | Covered by exact dyadic BigInt arithmetic (`numberToDyadic`, `subDyadic`, `addDyadic`, `mulDyadic`, `dyadicMagnitude`, `dyadicNorm`, `scaleByPowerOfTwo`); verified both exact repros (including both `n3` at `(-20, 30)` and `(-40, 30)`). |
| Handle spanning `±1e308` endpoints, `viewport.zoom > 1` screen-projection overflow, spanning diagonals, large-pan viewports, degenerate zero-length and sub-scale edges | PASS | Dyadic arithmetic computes `(end - start) * zoom`, `point - (start * zoom + pan)`, endpoint dot-product signs, and `\|U × V\| / \|U\|` without float64 intermediate overflow or pan absorption. Verified `±Number.MAX_VALUE`, `zoom = 2`, `zoom = 1e200`, `zoom = 1e-308` / `Number.MIN_VALUE`, pans `1e16`/`1e17`/`1e155`/`-1e308`/`-Number.MAX_VALUE`, spanning diagonals, and degenerate zero-length edges. |
| Preserve exact normal-range behavior and `<= edgeHitTolerance` semantics | PASS | Guarded float64 fast path (`max(\|coords\|, \|viewport\|) <= 1e5`, `zoom ∈ [1e-2, 1e2]`, `squaredLength >= 1e-12` or coincident endpoints) preserves exact normal-range behavior; exact path preserves `<= edgeHitTolerance` boundary semantics (verified `d = 4` hit vs `d = 4 + 1e-9` miss on normal and extreme coordinates, plus 3,000 randomized Canvas2D/SVG/reference parity trials with 0 mismatches). |
| Public contracts, error types, and non-straight hit-test paths intact (no scope creep) | PASS | `hitTestProjection` signature, `HitTestScene`, `captureScreenPoint` (`RendererError('INVALID_SCREEN_POINT')`), out-of-bounds `null`, `edgeGeometries`, `isDefaultRoutedEdge`, port/anchor/node hit-testing, and SVG container hierarchy precedence are unchanged. |
| Regression tests added in both `packages/renderer-canvas2d/tests/` and `packages/renderer-svg/tests/` without weakening assertions | PASS | Newly added `packages/renderer-canvas2d/tests/hit-test.test.ts` and `packages/renderer-svg/tests/hit-test.test.ts` directly cover all Issue #366 scenarios (on-edge `toEqual` hits, within-tolerance hits, and off-edge misses) plus pan-absorption, diagonal, mixed pan+zoom, non-finite `worldPoint`, zero-length, and tiny-scale edge cases. No existing tests were modified. |
| Full `bun run check` passes | DEFERRED TO VERIFY | Read-only checks below pass on this revision; full `bun run check` (workspace build + browser suites + docs) is owned by `agents:run verify`. |

### Blocking Findings
None.

### Non-Blocking Observations
1. **Underflow at `edgeHitTolerance === 0`**: When `detNorm !== null` (point strictly off-segment) but the true screen-pixel distance is below IEEE-754 float64 subnormal minimum (`< 2^-1075`, e.g., `1e-400` px at `zoom = 1e-200`), `scaleByPowerOfTwo` underflows to `0`, which compares `<= 0` if a caller explicitly configures `edgeHitTolerance: 0`. This matches standard float64 distance semantics and prior behavior and does not affect positive tolerances.
2. **Root `tsgo` in unbuilt worktree**: Running root `bunx tsgo --noEmit` without prior workspace build reports 6 `TS2307`/`TS7006` errors solely for unbuilt unrelated packages (`@nodebraid/layout-elk` and `@nodebraid/adapter-react` in `benchmarks/headless/scenarios.ts`, `tests/boundary-reads.test.ts`, `tests/layout-providers.test.ts`). Both affected renderer projects pass `tsgo --noEmit` cleanly with 0 errors.

### Verification Executed (at `a0d2c19d889e8b273c650c87660a9ac6ccee79d8`)
- Revision identity & cleanliness: `git rev-parse HEAD`, `git rev-parse HEAD^{tree}`, `git merge-base`, `git status --short`, `git diff --check`, and `patchDigest(base, head)` — all matched expected values.
- `bun test packages/renderer-canvas2d/tests/ packages/renderer-svg/tests/` — **33 pass, 0 fail** (356 `expect()` calls across 8 files).
- `bunx tsgo --noEmit -p packages/renderer-canvas2d/tsconfig.json` and `bunx tsgo --noEmit -p packages/renderer-svg/tsconfig.json` — **exit 0** (0 errors).
- `bunx oxlint` (full repo: 0 errors, 22 pre-existing warnings in unrelated files) and `bunx oxlint` on the 4 changed files — **0 errors, 0 warnings**.
- `bunx prettier --check` on all 4 changed files — **pass**.
- Read-only parity & boundary probe across Canvas2D and SVG: 3,000 randomized normal/zoomed/panned trials (0 mismatches), exact boundary `d = 4` vs `d = 4 + 1e-9`, `±Number.MAX_VALUE` + `Number.MIN_VALUE` worst-case exponent spread (100 calls in ~4.2 ms), `n3=(-40, 30)` repro, `-0` coordinates, `INVALID_SCREEN_POINT`, and out-of-bounds `null` checks.

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation under packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts (hitting the packages/*/src/ medium path floor) to replace unscaled float64 straight-edge hit-test projection with a guarded float64 fast path and exact dyadic BigInt fallback. Impact is localized to default straight-edge distance calculation with no public API, error type, or lifecycle changes.",
    "evidence": "Verified at head a0d2c19d889e8b273c650c87660a9ac6ccee79d8 (tree 0faaafe40d21967d7f80f6133d8ef2e52343a94a, patch 33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538): identical implementation in both renderers; bun test packages/renderer-canvas2d/tests/ packages/renderer-svg/tests/ passed 33/33 (356 assertions); package tsgo --noEmit passed for both renderer packages; oxlint passed with 0 errors and 0 warnings on changed files; prettier --check passed; 3,000 randomized parity trials and extreme/boundary probes passed with 0 mismatches. Full bun run check and browser suites remain to be confirmed by agents:run verify.",
    "rollback": "Run git revert a0d2c19d889e8b273c650c87660a9ac6ccee79d8 to restore the prior distanceToSegment helpers in both renderers and remove the two added hit-test unit test files. Pure in-memory geometry change with no persistent state, schema, or irreversible side effects."
  }
}
```