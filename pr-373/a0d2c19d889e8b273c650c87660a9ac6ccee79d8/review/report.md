# Verification report

Run: issue-366-r1-20261221 · ZWkang/nodebraid · issue #366

## Reviewed and published source

- Review base: `3f9ab5b0ccbd6182c48df7d65a6e77dede2daafe`
- Independently prepared append parent: `3f9ab5b0ccbd6182c48df7d65a6e77dede2daafe`
- Published head: `a0d2c19d889e8b273c650c87660a9ac6ccee79d8`
- Reviewed local head: `a0d2c19d889e8b273c650c87660a9ac6ccee79d8`
- Tree: `0faaafe40d21967d7f80f6133d8ef2e52343a94a`
- Complete binary patch SHA-256: `33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies internal straight-edge hit-testing distance math inside public framework packages (packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts, carrying the packages/*/src/ medium path floor) with no public API, export, permission, or build-policy changes. Eliminates overflow and pan-absorption false hits while preserving fast-path performance and cross-renderer parity.
- spec: medium — Modifies public framework implementation under packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts (hitting the packages/*/src/ medium path floor) to replace unscaled float64 straight-edge hit-test projection with a guarded float64 fast path and exact dyadic BigInt fallback. Impact is localized to default straight-edge distance calculation with no public API, error type, or lifecycle changes.
- packages/renderer-canvas2d/src/hit-test.ts: minimum medium risk.
- packages/renderer-svg/src/hit-test.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies internal straight-edge hit-testing distance math inside public framework packages (packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts, carrying the packages/*/src/ medium path floor) with no public API, export, permission, or build-policy changes. Eliminates overflow and pan-absorption false hits while preserving fast-path performance and cross-renderer parity.

Evidence: Verified at head a0d2c19d889e8b273c650c87660a9ac6ccee79d8 (tree 0faaafe40d21967d7f80f6133d8ef2e52343a94a, patch 33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538): renderer-canvas2d and renderer-svg unit tests (33/33 pass), oxlint (0 errors), prettier --check (clean), tsgo --noEmit for both packages (pass), and 70,000-case numerical fast-vs-exact and extreme IEEE-754 probe (0 failures, max fast/exact diff 3.73e-9 px). Full bun run check and browser suites were not run in this read-only review.

Rollback: Revert commit a0d2c19d889e8b273c650c87660a9ac6ccee79d8 (git revert a0d2c19d889e8b273c650c87660a9ac6ccee79d8); changes are self-contained within four renderer hit-test source/test files with no persisted state, schema, or external contract side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts (hitting the packages/*/src/ medium path floor) to replace unscaled float64 straight-edge hit-test projection with a guarded float64 fast path and exact dyadic BigInt fallback. Impact is localized to default straight-edge distance calculation with no public API, error type, or lifecycle changes.

Evidence: Verified at head a0d2c19d889e8b273c650c87660a9ac6ccee79d8 (tree 0faaafe40d21967d7f80f6133d8ef2e52343a94a, patch 33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538): identical implementation in both renderers; bun test packages/renderer-canvas2d/tests/ packages/renderer-svg/tests/ passed 33/33 (356 assertions); package tsgo --noEmit passed for both renderer packages; oxlint passed with 0 errors and 0 warnings on changed files; prettier --check passed; 3,000 randomized parity trials and extreme/boundary probes passed with 0 mismatches. Full bun run check and browser suites remain to be confirmed by agents:run verify.

Rollback: Run git revert a0d2c19d889e8b273c650c87660a9ac6ccee79d8 to restore the prior distanceToSegment helpers in both renderers and remove the two added hit-test unit test files. Pure in-memory geometry change with no persistent state, schema, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #366: avoid squaredLength and screen-projection overflow in hit-test distanceToSegment across renderer-canvas2d and renderer-svg

### fix-renderer-hit-test-distance-to-segment

Replace unscaled distanceToSegment in packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts with overflow-safe world-space segment distance and add regression tests in both packages with full bun run check passing.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Verdict: PASSED

### Revision Identity
- `base`: `3f9ab5b0ccbd6182c48df7d65a6e77dede2daafe`
- `head`: `a0d2c19d889e8b273c650c87660a9ac6ccee79d8`
- `tree`: `0faaafe40d21967d7f80f6133d8ef2e52343a94a`
- `patch`: `33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538`
- Branch: `feat/issue-366` (clean working tree, 1 commit, 4 files changed)

### What This Change Does
Replaces naive screen-space `distanceToSegment` in both `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts` with `distanceToProjectedSegment`: a guarded float64 fast path for ordinary coordinates (`max(|coords|) <= 1e5`, `zoom` in `[1e-2, 1e2]`, `squaredLength >= 1e-12`) backed by `exactProjectedDistanceToSegment` using exact `BigInt` dyadic arithmetic for all out-of-envelope, degenerate, extreme-scale, and large-pan cases. Adds mirrored straight-edge regression suites in `packages/renderer-canvas2d/tests/hit-test.test.ts` and `packages/renderer-svg/tests/hit-test.test.ts`.

### Round 1 Regression & Mathematical Soundness Assessment
- **Pan-absorption fix verified**: Round 1's large-pan false-hit defect (`viewport.x = -1e155 / -1e17 / -1e16`) is eliminated at its root cause because screen projection `world * zoom + pan`, endpoint offsets `P - A` / `P - B`, dot-product sign tests (`dotStart <= 0`, `dotEnd >= 0`), and perpendicular determinant `ux * vy - uy * vx` are evaluated without rounding in `exactProjectedDistanceToSegment`.
- **Full IEEE-754 dynamic range**: `numberToDyadic` decodes normal, subnormal, and zero float64 values accurately via shared typed-array views; `dyadicMagnitude` normalizes to `[1, 2)` with round-half-up carry handling; `dyadicNorm` scales by `2^-diff` (dropping terms past 60 bits where contribution `< 2^-121`); `scaleByPowerOfTwo` steps by `±512` to avoid premature overflow/underflow and terminates in at most 3 iterations. Non-finite inputs and `viewport.zoom <= 0` safely return `Number.POSITIVE_INFINITY`.
- **Fast-path vs exact-path agreement**: Inside the fast-path envelope, projected coordinates stay `<= 1.01e7` (ULP `<= 1.86e-9` px) and `squaredLength` stays in `[1e-12, 8.2e14]`. Probing 50,000 random and boundary inputs showed max absolute difference `3.73e-9` px; 20,000 extreme IEEE-754 combinations (`0`, `±Number.MIN_VALUE` through `±Number.MAX_VALUE`, zooms `Number.MIN_VALUE` to `Number.MAX_VALUE`) produced 0 `NaN`s and 0 negative distances. Worst-case exponent-span BigInt call (~13.5k bits) averaged ~21.6 µs (1,000 calls in 21.6 ms).
- **Broad-phase & cross-renderer parity**: `broadPhaseWorldTolerance` (`base + scale * 1e-9`) safely covers inverse-projection rounding (`<= 2^-52`) and `queryPointCandidates` falls back to `ALL_WORLD_BOUNDS` when `worldPoint` or `tolerance` is non-finite. The new code in `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts` is byte-for-byte identical, and no public exports or contracts changed.

### Blocking Findings
None.

### Non-blocking Observations
1. **Duplicated Code (baseline smell — judgement call)** (`packages/renderer-canvas2d/src/hit-test.ts:L265-450` and `packages/renderer-svg/src/hit-test.ts:L285-470`): ~185 lines of dyadic helpers and `distanceToProjectedSegment` are duplicated verbatim across both renderers. Acceptable here to preserve ADR-0120's independent sibling-package boundary without widening `@nodebraid/edge-routing` or `@nodebraid/renderer-api` public exports for an internal helper; both copies must stay synchronized on future changes.
2. **Minor deferrals in `exactProjectedDistanceToSegment` and fast path (nice to have)** (`packages/renderer-canvas2d/src/hit-test.ts:L366-367,L438-443` and `packages/renderer-svg/src/hit-test.ts:L386-387,L458-463`): `bx`/`by` are computed before the `uNorm === null` and `dotStart.mantissa <= 0n` early returns even though only the `wx`/`wy` branch uses them; in the fast path, checking `start.x === end.x && start.y === end.y` before computing `bx`/`by`/`dx`/`dy`/`squaredLength` avoids minor redundant work on degenerate edges.

### Verification Executed
All checks ran read-only at `head` `a0d2c19d889e8b273c650c87660a9ac6ccee79d8`:
- Revision identity verified: `git rev-parse HEAD`, `HEAD^{tree}`, `git status --short` (clean), `git diff --check` (clean), and `patchDigest(base, head)` matched `33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538`.
- `bun test packages/renderer-canvas2d/tests/ packages/renderer-svg/tests/`: 33 pass, 0 fail (356 `expect()` calls across 8 files).
- `bunx oxlint` on all 4 changed files: 0 warnings, 0 errors.
- `bunx prettier --check` on all 4 changed files: all clean.
- `bunx tsgo --noEmit -p packages/renderer-canvas2d/tsconfig.json` and `bunx tsgo --noEmit -p packages/renderer-svg/tsconfig.json`: passed with 0 errors.
- Read-only numerical probe (50,000 fast-vs-exact boundary/random cases, 20,000 extreme IEEE-754 combinations including `Number.MIN_VALUE`/`Number.MAX_VALUE`, exact geometric assertions, and worst-case BigInt timing): passed.
- **Not checked in this read-only pass**: full `bun run check`, workspace `dist/` rebuilds, and real-browser suites (`bun run test:browser`), which remain for `agents:run verify` / CI.

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies internal straight-edge hit-testing distance math inside public framework packages (packages/renderer-canvas2d/src/hit-test.ts and packages/renderer-svg/src/hit-test.ts, carrying the packages/*/src/ medium path floor) with no public API, export, permission, or build-policy changes. Eliminates overflow and pan-absorption false hits while preserving fast-path performance and cross-renderer parity.",
    "evidence": "Verified at head a0d2c19d889e8b273c650c87660a9ac6ccee79d8 (tree 0faaafe40d21967d7f80f6133d8ef2e52343a94a, patch 33a9d4f0fb53d5fbf9ca90882607a12a2d414fea73b60cfbc599335fc2220538): renderer-canvas2d and renderer-svg unit tests (33/33 pass), oxlint (0 errors), prettier --check (clean), tsgo --noEmit for both packages (pass), and 70,000-case numerical fast-vs-exact and extreme IEEE-754 probe (0 failures, max fast/exact diff 3.73e-9 px). Full bun run check and browser suites were not run in this read-only review.",
    "rollback": "Revert commit a0d2c19d889e8b273c650c87660a9ac6ccee79d8 (git revert a0d2c19d889e8b273c650c87660a9ac6ccee79d8); changes are self-contained within four renderer hit-test source/test files with no persisted state, schema, or external contract side effects."
  }
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
