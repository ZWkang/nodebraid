# Verification report

Run: issue-391-r1-20261221 · ZWkang/nodebraid · issue #391

## Reviewed and published source

- Review base: `7fd52b0428f5df92ae60fa852770c7e4f0d2a83e`
- Independently prepared append parent: `7fd52b0428f5df92ae60fa852770c7e4f0d2a83e`
- Published head: `dd62a13d7dfc512bf3aecce6d398ddf170316f23`
- Reviewed local head: `dd62a13d7dfc512bf3aecce6d398ddf170316f23`
- Tree: `07307aa9ba4495c36c1c2a8888dc9ccd8c575711`
- Complete binary patch SHA-256: `80b24bd413b9ff2f13859bd2e6c5614934473f67bb0b977bf0180d8ec15ce3de`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public Layout Provider runtime behavior in packages/layout-dagre/src/dagre-layout-engine.ts, which carries the mandatory medium path floor for packages/*/src/ changes (and changes coordinate/margin translation timing plus rankSpacing ULP guarding). Impact is localized to @nodebraid/layout-dagre, preserves public APIs, validation boundaries, subset anchoring, and normal-range coordinates, and introduces no permissions, credentials, build/policy, or breaking contract changes.
- spec: medium — Modifies public Layout Provider implementation in packages/layout-dagre/src/dagre-layout-engine.ts (which carries a mandatory medium path floor under pr-risk) by shifting margin application post-layout and broadening the rank-spacing ULP-collapse guard to all connected nodes. Impact is localized to @nodebraid/layout-dagre with no public contract, schema, dependency, build, or workflow policy changes.
- packages/layout-dagre/src/dagre-layout-engine.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public Layout Provider runtime behavior in packages/layout-dagre/src/dagre-layout-engine.ts, which carries the mandatory medium path floor for packages/*/src/ changes (and changes coordinate/margin translation timing plus rankSpacing ULP guarding). Impact is localized to @nodebraid/layout-dagre, preserves public APIs, validation boundaries, subset anchoring, and normal-range coordinates, and introduces no permissions, credentials, build/policy, or breaking contract changes.

Evidence: Verified full diff at head dd62a13d7dfc512bf3aecce6d398ddf170316f23 against @dagrejs/dagre internals and @nodebraid/layout-api validation; observed passing bun test packages/layout-dagre/tests/index.test.ts (13 pass, 0 fail, 371 expect() calls), prettier --check, oxlint (0 warnings/0 errors), tsgo --noEmit -p packages/layout-dagre/tsconfig.json, and an in-memory 4,256-case boundary sweep (0 failures). Full workspace bun run check remains to be confirmed via agents:run verify / CI.

Rollback: Revert commit dd62a13d7dfc512bf3aecce6d398ddf170316f23 affecting packages/layout-dagre/src/dagre-layout-engine.ts and packages/layout-dagre/tests/index.test.ts; pure stateless layout computation with no persisted state or irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public Layout Provider implementation in packages/layout-dagre/src/dagre-layout-engine.ts (which carries a mandatory medium path floor under pr-risk) by shifting margin application post-layout and broadening the rank-spacing ULP-collapse guard to all connected nodes. Impact is localized to @nodebraid/layout-dagre with no public contract, schema, dependency, build, or workflow policy changes.

Evidence: Reviewed full diff between 7fd52b0428f5df92ae60fa852770c7e4f0d2a83e and dd62a13d7dfc512bf3aecce6d398ddf170316f23 across packages/layout-dagre/src/dagre-layout-engine.ts and packages/layout-dagre/tests/index.test.ts; audited @dagrejs/dagre translateGraph/positionY/assignNodeIntersects internals; ran bun test packages/layout-dagre/tests/index.test.ts (13 pass, 0 fail, 371 assertions), package tsgo --noEmit typecheck, exact Issue #391 4-case repro, normal-range bit-for-bit equivalence probe (0 diffs across 4 directions, full/subset, cycles, self-loops), and power-of-2 ULP boundary stress probe (0 failures). Full bun run check remains pending in agents:run verify.

Rollback: Revert commit dd62a13d7dfc512bf3aecce6d398ddf170316f23. The change is purely stateless in-memory layout computation with no persisted state, migration, or breaking API change, so rollback is straightforward with no irreversible effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #391: fix(layout-dagre): prevent Dagre assignNodeIntersects crash on large margins and mixed-scale non-zero connected nodes

### fix-dagre-margin-and-rank-spacing

dagreLayoutEngine.compute completes without assignNodeIntersects crashes on large margins and mixed-scale non-zero connected nodes across all directions and full/subset modes while preserving normal-range layout.

Dependencies: none

### add-regression-tests

Regression tests in packages/layout-dagre/tests/index.test.ts cover all reproduced cases and pass.

Dependencies: fix-dagre-margin-and-rank-spacing

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Independent Standards Review (Round 2) — Issue #391

- **Status:** `PASSED`
- **Review Identity:**
  - Base: `7fd52b0428f5df92ae60fa852770c7e4f0d2a83e`
  - Head: `dd62a13d7dfc512bf3aecce6d398ddf170316f23`
  - Tree: `07307aa9ba4495c36c1c2a8888dc9ccd8c575711`
  - Patch: `80b24bd413b9ff2f13859bd2e6c5614934473f67bb0b977bf0180d8ec15ce3de`
  - Changed files: `packages/layout-dagre/src/dagre-layout-engine.ts`, `packages/layout-dagre/tests/index.test.ts`

### Concise Summary

**What this change does:** Passes `marginx: 0` / `marginy: 0` into Dagre and applies `marginX` / `marginY` post-layout for full layouts (while keeping subset layouts anchored to their original bounding box), so large margins no longer collapse coordinates below float64 ULP before Dagre's `assignNodeIntersects`. It also generalizes `resolveDagreRankSpacing` to consider the minimum connected node rank extent against total rank scale (including `rankSpacing * input.nodes.length`) instead of only zero-extent nodes, preventing `assignNodeIntersects` crashes on mixed-scale connected nodes.

**Round 1 Resolution Check (all verified resolved):**
1. **Deduplicated translation helpers:** `packages/layout-dagre/src/dagre-layout-engine.ts` (`L73-L102`) extracts `applyMargin`, `translateX`, and `translateY`, shared cleanly by both `positions` (`L83-L84`) and interior `edgeWaypoints` (`L101-L102`), with no extra allocation when neither `hasSubsetOffset` nor `applyMargin` is active.
2. **Post-layout margin translation tests across all 4 directions:** `packages/layout-dagre/tests/index.test.ts` (`L610-L662`) verifies exact `(+30, +45)` shifts for both node `positions` and non-empty interior `edgeWaypoints` across `TB`, `BT`, `LR`, and `RL`.
3. **`(0, 0)`-anchored subset margin-ignore test:** `packages/layout-dagre/tests/index.test.ts` (`L634-L638`, `L664-L675`) verifies that a `(0, 0)`-anchored subset (`hasSubsetOffset === false`) ignores non-zero `marginX: 30, marginY: 45` across all 4 directions for both positions and waypoints.
4. **Non-empty waypoint assertions:** Every waypoint verification block in the added test (`L542`, `L563`, `L603`, `L656`, `L731`) explicitly asserts non-empty waypoints before checking finiteness or bounds.

**Standards, Principles & Ponytail Review:**
- **Documented standards & Fowler smell baseline:** Clean. No hard violations and no actionable code smells. Naming (`applyMargin`, `translateX`, `translateY`, `connectedNodeIds`, `minConnectedRankExtent`, `effectiveStep`), module boundaries, and Conventional Commit format conform to `AGENTS.md`, `CONTEXT.md`, `docs/adr/0026-validate-layout-contracts-at-their-ownership-boundaries.md`, and `docs/adr/0118-extend-layout-for-nesting-subsets-ports-waypoints-and-workers.md`.
- **Engineering principles:**
  - `principle-fix-root-causes`: Verified directly against `@dagrejs/dagre` (`translateGraph` runs prior to `assignNodeIntersects`/`intersectRect`, and `makeSpaceForEdgeLabels` halves `ranksep`); both root causes are fixed without masking errors or altering normal-range layout results.
  - `principle-boundary-discipline`: Preserves config validation in `packages/layout-dagre/src/dagre-config.ts` and proposal validation in `packages/layout-api/src/proposal-validation.ts`.
  - `principle-laziness-protocol`: Minimal, focused change (`+37 / -31` lines in `packages/layout-dagre/src/dagre-layout-engine.ts`), single pass over edges and nodes (`O(|E| + |V|)`), early exit when there are no non-self edges.
  - `principle-test-behavior-not-implementation`: All regression assertions drive the public `createCanvasKernel` / `createLayoutInput` / `dagreLayoutEngine.compute` seam without weakening any existing tests.
- **Ponytail verdict:** Looks good. Ship.
- **Checked:** Full diff, `packages/layout-dagre/src/dagre-layout-engine.ts`, `packages/layout-dagre/src/dagre-config.ts`, `packages/layout-dagre/src/contracts.ts`, `packages/layout-dagre/tests/index.test.ts`, `packages/layout-api/src/layout-engine.ts`, `packages/layout-api/src/proposal-validation.ts`, `tests/layout-provider-contract.ts`, `tests/layout-providers.test.ts`, `@dagrejs/dagre` layout internals, read-only package tests (`bun test packages/layout-dagre/tests/index.test.ts`: 13 pass, 0 fail, 371 assertions), `prettier --check` (clean), `oxlint` (0 warnings, 0 errors), `tsgo --noEmit -p packages/layout-dagre/tsconfig.json` (clean), `git diff --check` (clean), and an in-memory 4,256-case adversarial boundary sweep (power-of-2 ULP boundaries, cycles, chains, disconnected large nodes, parallel edges, self-loops, large margins/spacings: 0 failures).
- **Not checked:** Workspace build artifacts, root integration suites requiring built `@nodebraid/core`, and full `bun run check` / browser checks (read-only review pass; owned by `agents:run verify` and CI).

### Detailed Findings

- **Blocking findings:** None.
- **Non-blocking findings:** None.

### Risk Assessment (`pr-risk`)

- **level:** `medium` (route: `quick-human`)
- **rationale:** Modifies public Layout Provider runtime behavior in `packages/layout-dagre/src/dagre-layout-engine.ts`, which carries the mandatory `medium` path floor for `packages/*/src/` changes (and changes coordinate/margin translation timing plus `rankSpacing` ULP guarding). Impact is localized to `@nodebraid/layout-dagre`, preserves public APIs, validation boundaries, subset anchoring, and normal-range coordinates, and introduces no permissions, credentials, build/policy, or breaking contract changes.
- **evidence:** Verified full diff at head `dd62a13d7dfc512bf3aecce6d398ddf170316f23` against `@dagrejs/dagre` internals and `@nodebraid/layout-api` validation; observed passing `bun test packages/layout-dagre/tests/index.test.ts` (13 pass, 0 fail, 371 expect() calls), `prettier --check`, `oxlint` (0 warnings/0 errors), `tsgo --noEmit -p packages/layout-dagre/tsconfig.json`, and an in-memory 4,256-case boundary sweep (0 failures). Full workspace `bun run check` remains to be confirmed via `agents:run verify` / CI.
- **rollback:** Revert commit `dd62a13d7dfc512bf3aecce6d398ddf170316f23` affecting `packages/layout-dagre/src/dagre-layout-engine.ts` and `packages/layout-dagre/tests/index.test.ts`; pure stateless layout computation with no persisted state or irreversible side effects.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Review (Round 2) — Issue #391

- **Status:** PASSED
- **Reviewed Revision:** `7fd52b0428f5df92ae60fa852770c7e4f0d2a83e..dd62a13d7dfc512bf3aecce6d398ddf170316f23` (tree `07307aa9ba4495c36c1c2a8888dc9ccd8c575711`)
- **Changed Files:** `packages/layout-dagre/src/dagre-layout-engine.ts`, `packages/layout-dagre/tests/index.test.ts`
- **Risk Level:** `medium` (route: `quick-human`)

### Concise Summary
The patch faithfully resolves both float64 ULP-collapse causes of `@dagrejs/dagre`'s `assignNodeIntersects` crash in `packages/layout-dagre/src/dagre-layout-engine.ts` with no scope creep and full regression coverage in `packages/layout-dagre/tests/index.test.ts`. Passing `marginx: 0, marginy: 0` into Dagre and applying `(+marginX, +marginY)` post-layout to full-layout positions and interior waypoints avoids margin-induced coordinate collapse while keeping subset anchoring (including `(0, 0)`-anchored subsets) margin-independent. Generalizing `resolveDagreRankSpacing` from zero-rank-extent nodes to the minimum rank extent of all non-self-loop connected nodes prevents ULP collapse for mixed-scale non-zero connected graphs while leaving normal-range layouts unchanged. All Round 1 test coverage findings are resolved.

### Per-AC Verification Matrix

| AC | Requirement | Implementation & Test Evidence | Result |
| --- | --- | --- | --- |
| AC 1 | Large `marginX`/`marginY` (`1e18`, `1e20`, `1e308`) across `TB`/`BT`/`LR`/`RL` and full/subset modes complete with finite positions and finite interior waypoints | `packages/layout-dagre/src/dagre-layout-engine.ts` (`marginx: 0, marginy: 0` into Dagre; post-layout `translateX`/`translateY` applying `(+marginX, +marginY)` only when `input.isSubset !== true`). `packages/layout-dagre/tests/index.test.ts` covers all 4 directions, `1e20`/`1e18`/`1e308`, full & subset modes, and exact asymmetric single-axis repros (`marginX: 0, marginY: 1e20` and `marginY: 1e18`) with non-empty finite waypoint assertions. | PASS |
| AC 2 | Mixed-scale non-zero connected nodes (`1e20` + `100`, `1e300` + `100`) succeed with `0` margins | `resolveDagreRankSpacing` computes `minConnectedRankExtent` over non-self-loop connected nodes, bounds coordinate magnitude with `rankScale = Math.min(Number.MAX_VALUE, totalRankExtent + config.rankSpacing * input.nodes.length)`, and guards `effectiveStep <= rankScale * Number.EPSILON` with `Math.max(config.rankSpacing, 1e-9, rankScale * 1e-12)`. Verified against Dagre's `positionY` / `undoCoordinateSystem` / `translateGraph` / `assignNodeIntersects` math and power-of-2 ULP boundary sweeps. `packages/layout-dagre/tests/index.test.ts` covers `1e20+100`, `1e300+100`, and exact power-of-2 boundaries across `LR`/`TB`/`BT`/`RL` with `0` margins and non-empty finite waypoint assertions. | PASS |
| AC 3 | Normal-range output (positions, margins, waypoints, subset anchoring) remains unchanged | Post-layout margin addition matches Dagre's `translateGraph` bit-for-bit across all 4 directions, cycles, self-loops, multi-rank edges, distinct/fractional margins, and subset modes; normal-range `resolveDagreRankSpacing` returns `config.rankSpacing` unchanged. `packages/layout-dagre/tests/index.test.ts` asserts exact `(+30, +45)` shift for both positions and non-empty interior waypoints across `TB`/`BT`/`LR`/`RL`, plus `(0, 0)`-anchored subset ignoring non-zero margins when `hasSubsetOffset === false`. | PASS |
| AC 4 | Regression tests in `packages/layout-dagre/tests/index.test.ts` cover all reproduced cases, and `bun run check` passes | All 4 Issue #391 reproduction cases plus Round 1 coverage gaps are tested in `packages/layout-dagre/tests/index.test.ts`. Verified `bun test packages/layout-dagre/tests/index.test.ts` (13/13 pass, 371 `expect()` calls), package `typecheck:self` (`tsgo --noEmit`), and the exact Issue #391 4-case repro against `@nodebraid/layout-dagre`. Full repo `bun run check` was not run in this read-only review and remains required in `agents:run verify`. | PASS (subject to `agents:run verify` running full `bun run check`) |

### Findings
- **Blocking:** None.
- **Non-blocking:** None (no missing/partial spec requirements, no scope creep, no wrong behavior detected).

### Independent PR Risk Assessment (`pr-risk`)
```json
{
  "level": "medium",
  "rationale": "Modifies public Layout Provider implementation in packages/layout-dagre/src/dagre-layout-engine.ts (which carries a mandatory medium path floor under pr-risk) by shifting margin application post-layout and broadening the rank-spacing ULP-collapse guard to all connected nodes. Impact is localized to @nodebraid/layout-dagre with no public contract, schema, dependency, build, or workflow policy changes.",
  "evidence": "Reviewed full diff between 7fd52b0428f5df92ae60fa852770c7e4f0d2a83e and dd62a13d7dfc512bf3aecce6d398ddf170316f23 across packages/layout-dagre/src/dagre-layout-engine.ts and packages/layout-dagre/tests/index.test.ts; audited @dagrejs/dagre translateGraph/positionY/assignNodeIntersects internals; ran bun test packages/layout-dagre/tests/index.test.ts (13 pass, 0 fail, 371 assertions), package tsgo --noEmit typecheck, exact Issue #391 4-case repro, normal-range bit-for-bit equivalence probe (0 diffs across 4 directions, full/subset, cycles, self-loops), and power-of-2 ULP boundary stress probe (0 failures). Full bun run check remains pending in agents:run verify.",
  "rollback": "Revert commit dd62a13d7dfc512bf3aecce6d398ddf170316f23. The change is purely stateless in-memory layout computation with no persisted state, migration, or breaking API change, so rollback is straightforward with no irreversible effects."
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
