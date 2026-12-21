# Verification report

Run: issue-368-r1-20261221 · ZWkang/nodebraid · issue #368

## Reviewed and published source

- Review base: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- Independently prepared append parent: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- Published head: `a2837062c98b6f8512cf2158d0b04dddb7505b32`
- Reviewed local head: `a2837062c98b6f8512cf2158d0b04dddb7505b32`
- Tree: `6ea5a407e9e1332221d95e938e2bbf05b5bff208`
- Complete binary patch SHA-256: `f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation under packages/layout-dagre/src/ and packages/layout-elk/src/ (path floor: medium), changing float64 coordinate translation, centroid averaging, and rank-spacing scale clamping behavior for subset, fixed-node, incremental, and nested edge-waypoint layouts without changing public APIs, exports, error codes, or proposal-validation boundaries.
- spec: medium — Modifies public layout provider runtime implementation in packages/layout-dagre/src/dagre-layout-engine.ts and packages/layout-elk/src/elk-layout-engine.ts (packages/*/src/ carries a medium risk floor under pr-risk). Changes are localized to internal IEEE-754 coordinate translation and rank-scale clamping helpers with no public API, capability, or error-contract changes.
- packages/layout-dagre/src/dagre-layout-engine.ts: minimum medium risk.
- packages/layout-elk/src/elk-layout-engine.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation under packages/layout-dagre/src/ and packages/layout-elk/src/ (path floor: medium), changing float64 coordinate translation, centroid averaging, and rank-spacing scale clamping behavior for subset, fixed-node, incremental, and nested edge-waypoint layouts without changing public APIs, exports, error codes, or proposal-validation boundaries.

Evidence: Verified at head a2837062c98b6f8512cf2158d0b04dddb7505b32 (tree 6ea5a407e9e1332221d95e938e2bbf05b5bff208, patch f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497): bun test packages/layout-dagre/tests/ packages/layout-elk/tests/ passed (35/35, 286 expects), oxlint on both packages passed (0 warnings/errors), prettier --check on all 4 changed files passed, tsgo --noEmit on both package tsconfigs passed, and numerical/real-engine probes confirmed finite translation, fractional precision, 4-direction rank-scale clamping, centroid stability, and non-finite LayoutError propagation.

Rollback: Revert commit a2837062c98b6f8512cf2158d0b04dddb7505b32 via git revert; change is confined to pure in-memory layout arithmetic and unit tests with no persisted state, schema, or public contract breakage.

### spec risk: medium

Impact and reasoning: Modifies public layout provider runtime implementation in packages/layout-dagre/src/dagre-layout-engine.ts and packages/layout-elk/src/elk-layout-engine.ts (packages/*/src/ carries a medium risk floor under pr-risk). Changes are localized to internal IEEE-754 coordinate translation and rank-scale clamping helpers with no public API, capability, or error-contract changes.

Evidence: Verified at head a2837062c98b6f8512cf2158d0b04dddb7505b32 (tree 6ea5a407e9e1332221d95e938e2bbf05b5bff208, patch f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497): bun test packages/layout-dagre/tests/ packages/layout-elk/tests/ (35 pass), bun test packages/layout-api/tests/ (166 pass), package tsgo --noEmit for layout-api/layout-dagre/layout-elk (0 errors), oxlint (0 errors; 0 warnings on changed files), prettier --check (pass), and direct execution of all 3 Issue #368 minimal reproductions. Full bun run check remains required via agents:run verify.

Rollback: Single-commit git revert of a2837062c98b6f8512cf2158d0b04dddb7505b32 cleanly restores prior translation and rank-spacing behavior across packages/layout-dagre and packages/layout-elk with no schema, persisted-state, or public-contract side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Fix finite coordinate translation and rank-scale overflow in layout-dagre and layout-elk and add regression tests.

### fix-layout-translation-and-rank-scale-overflow

Dagre subset offset/rank-spacing and ELK subset/fixed/incremental world translations avoid finite overflow; regression tests pass; full bun run check passes.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Verdict: PASSED

### Revision Identity
- `base`: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- `head`: `a2837062c98b6f8512cf2158d0b04dddb7505b32`
- `tree`: `6ea5a407e9e1332221d95e938e2bbf05b5bff208`
- `patch`: `f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497`
- Working tree: clean (`git status --short` empty, `git diff --check` clean)
- Changed files:
  - `packages/layout-dagre/src/dagre-layout-engine.ts`
  - `packages/layout-dagre/tests/index.test.ts`
  - `packages/layout-elk/src/elk-layout-engine.ts`
  - `packages/layout-elk/tests/incremental.test.ts`

### What This Change Does
Hardens world-coordinate translation and Dagre rank-spacing scale calculation against avoidable float64 overflow and catastrophic cancellation across `@nodebraid/layout-dagre` and `@nodebraid/layout-elk`. Keeps `orig` and `layout` origins separate (`WorldTranslation` / `shiftCoord` / `applyCoordTranslation` / `applyEdgeCoordTranslation`), replaces naive centroid summation with Welford online `overflowSafeMean`, clamps `rankScale` in `resolveDagreRankSpacing`, and adds public-seam regression tests covering real and mocked layout engines.

### Round 1 Blocking Findings Resolution
All Round 1 blocking findings are resolved cleanly without new regressions:
1. **Nested compound subset edge-waypoint translation** (`packages/layout-elk/src/elk-layout-engine.ts`, `applyEdgeCoordTranslation` lines 685–696): Cancels `containerOrigin - layout` first (`applyCoordTranslation(point, orig, -containerDelta)`), avoiding intermediate `point + containerOrigin` overflow under `padding = 1e308` while preserving exact fractional precision at `padding = 1e16`. Falls back to `applyCoordTranslation(point + containerOrigin, orig, layout)` and scaled half-sum `(point / 2 + containerOrigin / 2 - layout / 2 + orig / 2) * 2` when `containerOrigin - layout` overflows, while preserving `NaN`/`Infinity` propagation to `validateLayoutProposal` (`INVALID_PROPOSAL / INVALID_WAYPOINT`).
2. **Overflow-safe incremental centroid** (`packages/layout-elk/src/elk-layout-engine.ts`, `overflowSafeMean` lines 640–650): Welford update guards `diff = value - mean` with `value / count - mean / count` when `diff` overflows opposite-sign `±Number.MAX_VALUE`. Because `count >= 2` and opposite-sign updates move toward zero, intermediate arithmetic cannot overflow for finite inputs; `NaN` and `±Infinity` still propagate to `INVALID_PROPOSAL / INVALID_POSITION`. Verified on multi-node real ELK stress runs (3 and 15 nodes at `padding = 0`, `1e308`, `Number.MAX_VALUE`) with no centroid drift.
3. **Smaller-magnitude difference selection** (`applyCoordTranslation` in `packages/layout-elk/src/elk-layout-engine.ts` lines 667–683; `shiftCoord` in `packages/layout-dagre/src/dagre-layout-engine.ts` lines 141–157): Chooses `orig + (value - layout)` when `|value - layout| <= |orig - layout|` (or `orig - layout` overflows), otherwise `value + (orig - layout)`, with a 1-ULP boundary fallback and raw fallback. Preserves exact anchors for single fixed nodes (`100`, `-100`, `-7e307` under `padding = 1e308`), subset anchors (`-1e308`, `-7e307`, `100`), and zero-shift layouts.
4. **Dagre rank-scale clamp** (`packages/layout-dagre/src/dagre-layout-engine.ts`, `resolveDagreRankSpacing` line 122): `Math.min(Number.MAX_VALUE, totalRankExtent + rankMargin)` prevents `ranksep: Infinity` when summed extents overflow. Verified across all 4 directions (`TB`, `BT`, `LR`, `RL`) with two `1e308`-extent nodes plus a connected zero-extent node, and with `1e308` margins.

### Blocking Findings
None. No documented repository standard violations, ADR-0026 boundary regressions, or logic bugs found in the changed code.

### Non-Blocking Observations (Judgement Calls)
1. **Possible Duplicated Code** (`packages/layout-dagre/src/dagre-layout-engine.ts:141-157` and `packages/layout-elk/src/elk-layout-engine.ts:667-683`): `shiftCoord` and `applyCoordTranslation` implement identical 17-line float64 translation logic across two sibling provider packages. Keeping them private avoids widening `@nodebraid/layout-api`'s public contract (`principle-boundary-discipline`, `principle-laziness-protocol`), so duplication here is an acceptable boundary trade-off.
2. **Possible Middle Man** (`packages/layout-elk/src/elk-layout-engine.ts:630-638`): `incrementalAxisTranslation` is a 9-line single-caller wrapper around two `overflowSafeMean` calls; inlining it into `incrementalComponentTranslation` would remove ~10 lines without reducing clarity (Lean: `-10` lines possible).
3. **Pre-existing compound child position accumulation** (`packages/layout-elk/src/elk-layout-engine.ts:394-414`, untouched by this diff): `visitNodes` still accumulates `worldX = originX + child.x` before `subsetBoundingBoxTranslation`, so nested child node positions (unlike edge waypoints) still round to ULP=2 at `padding = 1e16` (`a.x = 40` vs `40.7083...`) and overflow when `padding = 1e308` plus a child's local offset (e.g., `direction: 'RIGHT'` with two `0.8e308`-wide children) exceeds `Number.MAX_VALUE`. This is pre-existing on `base` and not a regression of this patch; noted for any future follow-up.

### Verification Executed
All checks ran read-only at `a2837062c98b6f8512cf2158d0b04dddb7505b32`:
- Revision identity: `git rev-parse HEAD`, `git rev-parse HEAD^{tree}`, `git status --short`, `git diff --check`, and `patchDigest(base, head)` via `scripts/local-agent-run.ts` — all matched pinned values.
- Unit & contract tests: `bun test packages/layout-dagre/tests/ packages/layout-elk/tests/` — **35 pass, 0 fail** (286 `expect()` calls across 4 files).
- Lint: `bunx oxlint packages/layout-dagre packages/layout-elk` — **0 warnings, 0 errors** (15 files).
- Format: `bunx prettier --check packages/layout-dagre/src/dagre-layout-engine.ts packages/layout-dagre/tests/index.test.ts packages/layout-elk/src/elk-layout-engine.ts packages/layout-elk/tests/incremental.test.ts` — **passed**.
- Typecheck: `bunx tsgo --noEmit -p packages/layout-dagre/tsconfig.json && bunx tsgo --noEmit -p packages/layout-elk/tsconfig.json` — **passed** (0 errors).
- Numerical & real-engine probes (`bun -e`):
  - Exhaustive grid checks on `applyCoordTranslation` (4,913 triples), `applyEdgeCoordTranslation` (28,561 quadruples), `overflowSafeMean` (11 extreme arrays up to 101 elements with `±Number.MAX_VALUE`), and `NaN`/`±Infinity` propagation — **0 failures**.
  - Real Dagre 4-direction (`TB`/`BT`/`LR`/`RL`) `1e308` rank-extent overflow and `1e308` margin probes + zero-shift fractional subset probe — **all finite and exact**.
  - Real ELK 15-node incremental stress (`padding = Number.MAX_VALUE` and `padding = 0`), stress subset (`-1e308` under `padding = 1e308`), nested compound precision (`padding = 1e16`), and mocked `NaN`/`±Infinity` waypoint/fixed/incremental rejection — **all passed**.
- **Verification limits (read-only review):** Root `bunx tsgo --noEmit` and root integration suites (`tests/layout-providers.test.ts`, `tests/boundary-reads.test.ts`) require pre-built workspace `dist/` artifacts for `@nodebraid/core` and `@nodebraid/adapter-react`, which are not built during read-only review; full `bun run check` remains for `agents:run verify`.

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation under packages/layout-dagre/src/ and packages/layout-elk/src/ (path floor: medium), changing float64 coordinate translation, centroid averaging, and rank-spacing scale clamping behavior for subset, fixed-node, incremental, and nested edge-waypoint layouts without changing public APIs, exports, error codes, or proposal-validation boundaries.",
    "evidence": "Verified at head a2837062c98b6f8512cf2158d0b04dddb7505b32 (tree 6ea5a407e9e1332221d95e938e2bbf05b5bff208, patch f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497): bun test packages/layout-dagre/tests/ packages/layout-elk/tests/ passed (35/35, 286 expects), oxlint on both packages passed (0 warnings/errors), prettier --check on all 4 changed files passed, tsgo --noEmit on both package tsconfigs passed, and numerical/real-engine probes confirmed finite translation, fractional precision, 4-direction rank-scale clamping, centroid stability, and non-finite LayoutError propagation.",
    "rollback": "Revert commit a2837062c98b6f8512cf2158d0b04dddb7505b32 via git revert; change is confined to pure in-memory layout arithmetic and unit tests with no persisted state, schema, or public contract breakage."
  }
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Verdict: PASSED

Independent Spec Compliance Review (Round 2) for Issue #368 (`fix(layout): avoid finite coordinate translation and rank-scale overflow in layout-dagre and layout-elk`).

### Revision Identity
- `base`: `d5574b11ff0aec1e105822e7b585cc02edafe7df` (verified `merge-base` matches `base`)
- `head`: `a2837062c98b6f8512cf2158d0b04dddb7505b32` (`fix(layout): avoid finite translation and rank-scale overflow`, `Refs #368`)
- `tree`: `6ea5a407e9e1332221d95e938e2bbf05b5bff208`
- `patch`: `f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497`
- Working tree: clean (empty `git status --porcelain` before and after checks)
- Changed files (4):
  - `packages/layout-dagre/src/dagre-layout-engine.ts`
  - `packages/layout-dagre/tests/index.test.ts`
  - `packages/layout-elk/src/elk-layout-engine.ts`
  - `packages/layout-elk/tests/incremental.test.ts`

### Criterion-by-Criterion Compliance Checklist
1. **Dagre subset translation for nodes & `edgeWaypoints` (AC 1 / Round 1 smaller-magnitude ordering)**: **PASS**
   - `packages/layout-dagre/src/dagre-layout-engine.ts` replaces pre-subtracted `offsetX`/`offsetY` with `origMinX/Y` + `layoutMinX/Y` and `shiftCoord(value, origOrigin, layoutOrigin)` across both node positions (`L72-80`) and interior `edgeWaypoints` (`L94-95`).
   - `shiftCoord` (`L141-157`) prefers anchor-relative `origOrigin + (value - layoutOrigin)` when `delta` overflows or `|shifted| <= |delta|`, avoiding `-Infinity` on opposite-sign `±1e308` anchors and preventing ULP loss on normal/finite anchors (`100`, `-7e307`) under `marginX: 1e308`.
2. **Dagre `resolveDagreRankSpacing` overflow guard (AC 1)**: **PASS**
   - `packages/layout-dagre/src/dagre-layout-engine.ts:L122` bounds `rankScale = Math.min(Number.MAX_VALUE, totalRankExtent + rankMargin)`, keeping `ranksep` finite (`Math.max(1e-9, rankScale * 1e-12)`) when `totalRankExtent + rankMargin` overflows `Infinity` alongside a connected zero-rank-extent node. Verified finite across `TB`, `BT`, `LR`, and `RL`.
3. **ELK `WorldTranslation` for subset, fixed, and incremental layouts (AC 2 / Round 1 `overflowSafeMean` & smaller-magnitude ordering)**: **PASS**
   - `packages/layout-elk/src/elk-layout-engine.ts` represents translations as anchor pairs `{ origX, origY, layoutX, layoutY }` (`WorldTranslation`, `ZERO_TRANSLATION`) across `subsetBoundingBoxTranslation` (`L568-594`), `fixedComponentTranslation` (`L596-628`), and `incrementalComponentTranslation` (`L652-665`).
   - `overflowSafeMean` (`L640-650`) guards `diff = value - mean` with `Number.isFinite(diff) ? diff / count : value / count - mean / count`, remaining finite at `padding = 1e308` and `padding = Number.MAX_VALUE` as well as opposite-sign `±1e308` inputs.
   - `applyCoordTranslation` (`L667-683`) uses smaller-magnitude ordering (`|value - layout| <= |orig - layout|`) before direct `value + (orig - layout)`, preserving exact single/multi fixed-node positions (including inside `fixedComponentTranslation`'s `nearlyEqual` check), subset anchors (`-1e308`, `-7e307`, `100`), and incremental component centroid (`meanX ≈ 100`).
4. **ELK nested compound subset edge-waypoint translation (AC 2 / Round 1 `applyEdgeCoordTranslation`)**: **PASS**
   - `applyEdgeCoordTranslation` (`packages/layout-elk/src/elk-layout-engine.ts:L459-462, L685-696`) computes `containerDelta = containerOrigin - layout` before combining with `point` and `orig`, with finite `world = point + containerOrigin` and half-scaled `(point/2 + containerOrigin/2 - layout/2 + orig/2) * 2` fallbacks. Avoids `point + containerOrigin` overflow (`0.8e308` + `1e308` padding) and preserves fractional waypoint precision under large padding (`1e16`).
5. **Regression tests & Round 1 non-vacuous Dagre waypoint assertion (AC 3)**: **PASS**
   - `packages/layout-dagre/tests/index.test.ts:L390-507` covers Dagre extreme subset (`-1e308`, `marginX: 1e308`, `emitWaypoints: true`) with non-vacuous `edgeWaypoints.some(e => e.waypoints.length > 0)` and finite checks on all waypoints, exactness for `[100, -7e307]` anchors, and `resolveDagreRankSpacing` overflow.
   - `packages/layout-elk/tests/incremental.test.ts:L172-450` covers ELK layered subset (`[-1e308, -7e307, 100]`), stress incremental (`padding: 1e308` and `Number.MAX_VALUE` with centroid assertion), real (`[100, -100, -7e307]`) and mocked (`[-1e308, -7e307]`) fixed-node translation, nested compound subset edge-waypoint overflow & fractional precision, and top-level extreme subset waypoints.
   - No existing assertions were removed or weakened.
6. **Public contracts, error types, and behavior boundaries**: **PASS**
   - Exports, capabilities (`dagreLayoutEngine.capabilities`, `elkLayoutEngine.capabilities` / `resolveCapabilities`), `LayoutError` codes/details (`INVALID_PROPOSAL` / `INCONSISTENT_FIXED_TRANSLATION`, `UNSUPPORTED_FEATURE`), and `validateLayoutProposal` rejection of genuine non-finite provider outputs remain intact. No scope creep.
7. **Full `bun run check` (AC 4)**: **Deferred to coordinator `agents:run verify`**
   - Read-only review verified package tests, package-level typecheck, lint, formatting, and all three Issue #368 minimal reproductions; full workspace build, root typecheck, browser suites, and docs checks require write/build steps outside read-only review scope.

### Blocking Findings
None.

### Non-Blocking Observations
1. `packages/layout-dagre/tests/index.test.ts:L435-440` checks `Number.isFinite(pt.x)` / `Number.isFinite(pt.y)` on extreme subset waypoints; tightening to also assert `pt.x === -1e308` (observed in direct probe: `{ x: -1e308, y: 75 | 125 | 175 }`) would guard against unshifted `+1e308` waypoints as well.

### Verification Executed (at `a2837062c98b6f8512cf2158d0b04dddb7505b32`)
- `bun test packages/layout-dagre/tests/ packages/layout-elk/tests/`: **PASS** (35/35 tests, 286 `expect()` calls)
- `bun test packages/layout-api/tests/`: **PASS** (166/166 tests, 1217 `expect()` calls)
- `bunx tsgo --noEmit -p packages/layout-api/tsconfig.json`, `-p packages/layout-dagre/tsconfig.json`, `-p packages/layout-elk/tsconfig.json`: **PASS** (all exit 0). Root `bunx tsgo --noEmit` exits 1 with 97 pre-existing missing-declaration errors for unbuilt `@nodebraid/core` in the clean worktree (requires `bun run build` during full `agents:run verify`).
- `bunx oxlint .`: **PASS** (0 errors, 22 pre-existing warnings outside touched packages); `bunx oxlint` on the 4 changed files: **PASS** (0 errors, 0 warnings).
- `bunx prettier --check --ignore-unknown .`: **PASS** (all matched files formatted).
- Read-only `bun -e` reproduction of all 3 Issue #368 minimal repros plus 4-direction `resolveDagreRankSpacing` and opposite-sign incremental probes: **PASS** (all returned finite, exact expected proposals).

```json
{"risk": {"level": "medium", "rationale": "Modifies public layout provider runtime implementation in packages/layout-dagre/src/dagre-layout-engine.ts and packages/layout-elk/src/elk-layout-engine.ts (packages/*/src/ carries a medium risk floor under pr-risk). Changes are localized to internal IEEE-754 coordinate translation and rank-scale clamping helpers with no public API, capability, or error-contract changes.", "evidence": "Verified at head a2837062c98b6f8512cf2158d0b04dddb7505b32 (tree 6ea5a407e9e1332221d95e938e2bbf05b5bff208, patch f5d13071f2c405b997ac71cd10bd9f56e854c31f10345718c0eb573f4f328497): bun test packages/layout-dagre/tests/ packages/layout-elk/tests/ (35 pass), bun test packages/layout-api/tests/ (166 pass), package tsgo --noEmit for layout-api/layout-dagre/layout-elk (0 errors), oxlint (0 errors; 0 warnings on changed files), prettier --check (pass), and direct execution of all 3 Issue #368 minimal reproductions. Full bun run check remains required via agents:run verify.", "rollback": "Single-commit git revert of a2837062c98b6f8512cf2158d0b04dddb7505b32 cleanly restores prior translation and rank-spacing behavior across packages/layout-dagre and packages/layout-elk with no schema, persisted-state, or public-contract side effects."}}
```

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
