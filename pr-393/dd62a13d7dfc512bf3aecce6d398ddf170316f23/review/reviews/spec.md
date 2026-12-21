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