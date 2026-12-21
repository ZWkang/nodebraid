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