# Verification report

Run: issue-353-r1-20261218 · ZWkang/nodebraid · issue #353

## Reviewed and published source

- Review base: `a2ee12a62ebc1f580f2f7801704de912a2c9e7a9`
- Independently prepared append parent: `a2ee12a62ebc1f580f2f7801704de912a2c9e7a9`
- Published head: `3a3b8f498aeeb1acb209eab41bfbed7b9042f91a`
- Reviewed local head: `3a3b8f498aeeb1acb209eab41bfbed7b9042f91a`
- Tree: `118e8c2958398f24a6decc0ca158a1a8b2150d80`
- Complete binary patch SHA-256: `f6e9ec46dedf6609ed2a741ef0200cf95ff93df128dc6455e2f72fa7679ca5a0`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework runtime implementation under packages/renderer-canvas2d/src/projection-index.ts (which carries a medium path floor) to fix stale R-tree retention on Document reset in the Canvas 2D renderer. No public API signature, permission, build, dependency, or policy boundary changes are introduced.
- spec: medium — Modifies public framework implementation in packages/renderer-canvas2d/src/projection-index.ts (medium path floor under pr-risk) to fix Canvas 2D Document reset spatial-index clearing and hitTest behavior; no public contract, permission, build, or workflow boundaries change.
- packages/renderer-canvas2d/src/projection-index.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework runtime implementation under packages/renderer-canvas2d/src/projection-index.ts (which carries a medium path floor) to fix stale R-tree retention on Document reset in the Canvas 2D renderer. No public API signature, permission, build, dependency, or policy boundary changes are introduced.

Evidence: Reviewed complete diff (+209/-0 across packages/renderer-canvas2d/src/projection-index.ts, packages/renderer-canvas2d/tests/projection-index.test.ts, and packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts), SpatialIndex clear/bulkLoad semantics, SvgProjectionIndex reset parity, all 20 Canvas2dProjectionIndex fields, and Canvas2dRenderer reset/rollback/dispose paths. Observed passing read-only checks at head 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a: bun test packages/renderer-canvas2d/tests/ (5 pass, 0 fail), tsgo --noEmit, oxlint (0 errors/warnings), prettier --check, and git diff --check. Real Chromium browser tests and full workspace build remain pending serialized verification.

Rollback: Revert commit 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a via git revert; the change is purely in-memory renderer state and tests with no persistent data, schema, or external side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation in packages/renderer-canvas2d/src/projection-index.ts (medium path floor under pr-risk) to fix Canvas 2D Document reset spatial-index clearing and hitTest behavior; no public contract, permission, build, or workflow boundaries change.

Evidence: Verified exact revision 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a (tree 118e8c2958398f24a6decc0ca158a1a8b2150d80, patch f6e9ec46dedf6609ed2a741ef0200cf95ff93df128dc6455e2f72fa7679ca5a0); inspected projection-index.ts, hit-test.ts, canvas2d-renderer.ts, and SVG parity in packages/renderer-svg/src/projection-index.ts; bun test packages/renderer-canvas2d/tests/ (5 pass, 0 fail), tsgo --noEmit (covering src, tests, browser-tests), and the Issue #353 reproduction script all passed; Chromium browser tests and full bun run check remain gated by serialized agents:run verify and CI.

Rollback: Revert single commit 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a cleanly with git revert; no persistent state, schema, or irreversible side effects exist (reverting only restores the prior stale-spatial-index behavior on Canvas 2D Document reset).

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #353: clear nodeSpatial and edgeSpatial in Canvas2dProjectionIndex.reset()

### clear-canvas2d-spatial-on-reset

Clear nodeSpatial and edgeSpatial before bulkLoad in Canvas2dProjectionIndex.reset() and add regression tests covering Document reset to smaller/empty snapshots with configured edges and hitTest().

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Round 1 Standards Code Review — Issue #353 (`ponytail-review` + `pr-risk`)

**What this change does:**
`SpatialIndex.bulkLoad()` merges entries into an existing R-tree and returns early on empty input without removing previous entries. This change adds `this.nodeSpatial.clear()` and `this.edgeSpatial.clear()` before `bulkLoad()` inside `Canvas2dProjectionIndex.reset()` so resetting to a smaller or empty Document no longer retains stale Node and Edge spatial entries or crashes `hitTest` when configured edge routing is enabled. It adds a headless regression unit test and real-renderer parity reset assertions.

### Findings

**Must fix:** None.

**Should fix:** None.

**Nice to have:**
1. **Repeated `hitTestProjection` option blocks in unit test** (`packages/renderer-canvas2d/tests/projection-index.test.ts:L60-159`)
   - **What this is:** Four assertions call `hitTestProjection` with the same viewport, tolerances, and `Canvas2dProjectionIndex` fields, varying only the probe point, `ports`, and `geometries`.
   - **Problem:** Repeating the same 19-line call shape four times adds ~55 lines of test boilerplate to read and maintain.
   - **Fix:** Extract a small local helper `hitTest(point, state)` inside `packages/renderer-canvas2d/tests/projection-index.test.ts`.
   - **If we skip it:** No behavioral impact; the test remains valid and clear enough to ship as-is.

Lean: ~55 lines possible in `packages/renderer-canvas2d/tests/projection-index.test.ts` (non-blocking).

### Audit Summary

1. **Root cause & connected callers (`packages/spatial-index/src/spatial-index.ts`, `packages/renderer-svg/src/projection-index.ts`, `packages/kernel/src/graph-index.ts`):**
   - Confirmed `SpatialIndex.bulkLoad` (`packages/spatial-index/src/spatial-index.ts:L205-249`) is contractually an upsert/merge that early-returns when `validated.length === 0` (`L221`) and retains unmentioned IDs in `entries`. `clear()` (`L261-264`) resets both `entries` and `root` in O(1).
   - Confirmed `SvgProjectionIndex.reset()` (`packages/renderer-svg/src/projection-index.ts:L141-167`) already calls `this.nodeSpatial.clear()` and `this.edgeSpatial.clear()` before `bulkLoad`.
   - Checked all other production `bulkLoad` callers repo-wide: `packages/kernel/src/graph-index.ts:L331-361` instantiates a fresh `createSpatialIndex()` before calling `bulkLoad`. No other caller leaks stale entries on reset.

2. **Full stale-state audit of `Canvas2dProjectionIndex.reset()` (`packages/renderer-canvas2d/src/projection-index.ts:L38-134`):**
   - Audited all 20 instance fields: `selectedNodeIds`, `selectedEdgeIds`, `reconnectingEdgeId`, `dragNodes`, `dragEdges`, `baselineNodes`, `baselineEdges`, `incidentEdges`, `portsByNode`, `laneGroups`, `laneInfo`, `orthogonalAvoidEdgeIds`, `nodeSpatial`, `edgeSpatial`, `canonicalNodeIds`, `canonicalEdgeIds`, `baselineNodeEnvelope`, `baselineEdgeEnvelope`, `effectiveNodeEnvelope`, and `effectiveEdgeEnvelope`.
   - Every field is explicitly cleared or reassigned during `reset()`. No remaining stale-state leak was found.

3. **Renderer reset, rollback, and dispose paths (`packages/renderer-canvas2d/src/canvas2d-renderer.ts`):**
   - On `reset` (`L865-946`), all validation (`acceptRendererDocumentUpdate`, `validateSessionSnapshot`, `acceptPortSnapshot`, `resolveEdgePresentations`, `createEdgeGeometries`, `preflightResetSpatialEntries`) and synchronous candidate painting (`paintCandidateWithRollback`) complete before `projectionIndex.reset(...)` is invoked (`L932`). Failed paints roll back without mutating `projectionIndex`.
   - `preflightResetSpatialEntries` produces validated non-empty IDs with finite clamped ordered bounds (`computeNodeBounds`, `computeRoutedEdgeBounds`, `computeStraightEdgeBounds`), so `bulkLoad()` cannot throw after `clear()`.
   - `dispose()` (`L1618-1656`) marks `disposed = true`, cancels scheduled frames, tears down listeners/canvas/observer, and releases target reservation; `assertActive()` blocks all post-dispose reads.
   - Load assumption: large graphs up to 5,000 nodes / 10,000 edges (per overview benchmark in `packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts`). Calling O(1) `clear()` before `bulkLoad()` eliminates unbounded memory growth and stale R-tree bloat across repeated resets.

4. **Test audit (`packages/renderer-canvas2d/tests/projection-index.test.ts` & `packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts`):**
   - Diff is purely additive (`+209 / -0`); zero existing assertions were weakened, removed, or skipped.
   - `projection-index.test.ts` asserts positive baseline hits (`n1`, `e1`, and `hitTestProjection` returning `{ type: 'edge', edgeId: 'e1' }`) before testing both reset-to-smaller (`[n3]`, 0 edges) and reset-to-empty (`[]`). Direct `nodeSpatial.queryPoint` and `edgeSpatial.queryPoint` checks guarantee regressions in either `clear()` call fail immediately, and `hitTestProjection` with `edgeGeometries` covers the `Accepted Edge Geometry is missing.` crash path.
   - `renderer-contract.entry.ts` (`runFullRendererApiParityCases`, `L1163-1208`) exercises the public `CanvasRenderer.updateDocument({ type: 'reset', ... })` and `renderer.hitTest(...)` seam with configured `edges` and `frameBatching: false`, reusing coordinates (`{ x: 230, y: 120 }`) already proven to hit `e1` earlier in the same test (`L1017`), then checking smaller (`n-reset` at `(440, 260)`, probed inside the `500x360` target at `(490, 290)` away from connection anchors) and empty resets.

### Observed Read-Only Verification & Limits

All commands ran in the clean worktree at head `3a3b8f498aeeb1acb209eab41bfbed7b9042f91a`:
- `bun test packages/renderer-canvas2d/tests/` — **PASSED** (5 pass, 0 fail, 47 `expect()` calls across `types.test.ts` and `projection-index.test.ts`).
- `bunx tsgo --noEmit -p packages/renderer-canvas2d/tsconfig.json` — **PASSED** (exit 0, no diagnostics; covers `src/`, `tests/`, and `browser-tests/`).
- `bunx oxlint packages/renderer-canvas2d/src/projection-index.ts packages/renderer-canvas2d/tests/projection-index.test.ts packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts` — **PASSED** (0 warnings, 0 errors).
- `bunx prettier --check packages/renderer-canvas2d/src/projection-index.ts packages/renderer-canvas2d/tests/projection-index.test.ts packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts` — **PASSED** (all matched files formatted).
- `git diff --check a2ee12a62ebc1f580f2f7801704de912a2c9e7a9..HEAD` and `git diff --check` — **PASSED** (exit 0, no whitespace/conflict issues).
- `git status --short --branch` — clean (`## feat/issue-353`).

**Not checked (read-only review limits):**
- Real Chromium browser suites (`packages/renderer-canvas2d/browser-tests/renderer-contract.browser.ts` and `cross-backend-contract.browser.ts`), workspace `dist/` build, and full `bun run check` were intentionally not executed in this read-only review and remain for serialized verification.

### Verdict

- **Standards Review Verdict:** `passed` (`Verdict: Ship.`)

### Verified Revision Identity

- `base`: `a2ee12a62ebc1f580f2f7801704de912a2c9e7a9`
- `head`: `3a3b8f498aeeb1acb209eab41bfbed7b9042f91a`
- `tree`: `118e8c2958398f24a6decc0ca158a1a8b2150d80`
- `patch`: `f6e9ec46dedf6609ed2a741ef0200cf95ff93df128dc6455e2f72fa7679ca5a0`

### Independent `pr-risk` Classification

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime implementation under packages/renderer-canvas2d/src/projection-index.ts (which carries a medium path floor) to fix stale R-tree retention on Document reset in the Canvas 2D renderer. No public API signature, permission, build, dependency, or policy boundary changes are introduced.",
  "evidence": "Reviewed complete diff (+209/-0 across packages/renderer-canvas2d/src/projection-index.ts, packages/renderer-canvas2d/tests/projection-index.test.ts, and packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts), SpatialIndex clear/bulkLoad semantics, SvgProjectionIndex reset parity, all 20 Canvas2dProjectionIndex fields, and Canvas2dRenderer reset/rollback/dispose paths. Observed passing read-only checks at head 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a: bun test packages/renderer-canvas2d/tests/ (5 pass, 0 fail), tsgo --noEmit, oxlint (0 errors/warnings), prettier --check, and git diff --check. Real Chromium browser tests and full workspace build remain pending serialized verification.",
  "rollback": "Revert commit 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a via git revert; the change is purely in-memory renderer state and tests with no persistent data, schema, or external side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Round 1 Spec Compliance Review — Issue #353

### Spec Source & Discussion Status
- Originating spec: archived Issue #353 (`fix(renderer-canvas2d): clear nodeSpatial and edgeSpatial in Canvas2dProjectionIndex.reset()`), 0 comments (`issue-353.json`, `issue-353-comments.json`, `prepared-task.json`).
- Changed files (3 files, +209/-0):
  - `packages/renderer-canvas2d/src/projection-index.ts`
  - `packages/renderer-canvas2d/tests/projection-index.test.ts`
  - `packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts`

### Findings per Acceptance Criterion
- **AC 1** — *"Canvas2dProjectionIndex.reset() calls `this.nodeSpatial.clear()` and `this.edgeSpatial.clear()` before `bulkLoad()` so stale Node and Edge entries are removed on every Document reset (including resets to a smaller or empty Document)."*
  - **Met.** `packages/renderer-canvas2d/src/projection-index.ts:124-127` calls `this.nodeSpatial.clear()` and `this.edgeSpatial.clear()` immediately before `this.nodeSpatial.bulkLoad(spatialEntries.nodeEntries)` and `this.edgeSpatial.bulkLoad(spatialEntries.edgeEntries)`, matching `packages/renderer-svg/src/projection-index.ts:141,152`. Because `SpatialIndex.clear()` clears `entries` and resets the root leaf, subsequent `bulkLoad([])` early return on an empty Document leaves empty spatial indices. All other `Canvas2dProjectionIndex` state (baseline maps, incident edges, ports, lanes, `orthogonalAvoidEdgeIds`, drag overlays, canonical IDs, envelopes) is already cleared or reassigned in `reset()`, and `canvas2d-renderer.ts:865-940` only calls `projectionIndex.reset()` after all preflight validation and synchronous paint succeed.
- **AC 2** — *"Add regression tests in `packages/renderer-canvas2d/` (including public-seam browser test coverage in `renderer-contract.entry.ts` / `renderer-contract.browser.ts` if appropriate) verifying that resetting a Canvas 2D Renderer with configured `edges` to a new or empty Document removes stale nodes/edges from spatial queries and `hitTest()` over removed edge/node coordinates returns `{ type: 'canvas', ... }` cleanly instead of throwing `Error('Accepted Edge Geometry is missing.')`."*
  - **Met.**
    - Unit regression test (`packages/renderer-canvas2d/tests/projection-index.test.ts`): configures `edges` (`straight`), resets across initial (`n1`, `n2`, `e1`) → smaller (`n3`) → empty (`0N/0E`) Documents, and asserts `nodeSpatial.queryPoint`, `edgeSpatial.queryPoint`, and `hitTestProjection()` (pre-reset hits `e1` at `(150, 25)`; post-smaller-reset clears `n1`/`e1`, indexes `n3`, and returns `{ type: 'canvas' }` at `(150, 25)` and `(50, 25)`; post-empty-reset clears `n3` and returns `{ type: 'canvas' }` at `(450, 425)`).
    - Public-seam browser contract regression (`packages/renderer-canvas2d/browser-tests/renderer-contract.entry.ts:1163-1207`, inside `runFullRendererApiParityCases` where `edges` is configured on a `500x360` target): resets viewport to `{ x: 0, y: 0, zoom: 1 }` with empty selection, then resets to `smallerKernel` (`n-reset` at `(440, 260)`, `100x60`) and `emptyKernel`. Verified coordinates:
      - `{ x: 230, y: 120 }` hits `e1` (`n1:p-right (160, 120)` → `n2:p-left (300, 120)`) before reset (asserted at lines 1017-1018) and without the fix would retrieve stale `e1` from `edgeSpatial` and throw `Error('Accepted Edge Geometry is missing.')` at `packages/renderer-canvas2d/src/hit-test.ts:174`; after both resets it returns `{ type: 'canvas', ... }`.
      - `{ x: 100, y: 120 }` is the interior center of `n1` (`(40, 80)`, `120x80`, ≥40px from all ports > `connectionAnchorHitTolerance` 10), returning `{ type: 'canvas', ... }` after smaller reset.
      - `{ x: 490, y: 290 }` is within the `500x360` target and centered on `n-reset` (50px from both node-level connection anchors > tolerance 10), returning `{ type: 'node', nodeId: 'n-reset' }` after smaller reset and `{ type: 'canvas', ... }` after empty reset.
- **AC 3** — *"Full `bun run check` passes."*
  - **Pending managed verification / CI** (expected gate at `agents:run verify` and CI; not executed during this read-only parallel review).
- **Missing/partial requirements:** None in code or tests (AC 3 remains gated by `agents:run verify` and CI).
- **Scope creep:** None. Every hunk maps directly to Issue #353.
- **Implementation defects:** None found.

### Observed Read-Only Verification & Limits
Verified on commit `3a3b8f498aeeb1acb209eab41bfbed7b9042f91a` (clean worktree, `git diff --check` clean):
- `bun test packages/renderer-canvas2d/tests/`: **passed** (5 pass, 0 fail, 47 `expect()` calls across `tests/types.test.ts` and `tests/projection-index.test.ts`).
- `bunx tsgo --noEmit -p packages/renderer-canvas2d/tsconfig.json`: **passed** (exit 0; covers `src/**/*.ts`, `tests/**/*.ts`, and `browser-tests/**/*.ts`).
- Exact Issue #353 reproduction script via `bun -e`: **passed** (`nodeSpatial: []`, `edgeSpatial: []`, `hitTest: {"type":"canvas","worldPoint":{"x":150,"y":25}}`).
- `bun run check:affected --base a2ee12a62ebc1f580f2f7801704de912a2c9e7a9 --plan`: confirmed affected packages `@nodebraid/renderer-canvas2d` and `@nodebraid/examples`.
- **Limits:** Real Chromium browser suites (`packages/renderer-canvas2d/browser-tests/renderer-contract.browser.ts`, `cross-backend-contract.browser.ts`, `@nodebraid/examples`) and full `bun run check` were not executed here and must pass in serialized `agents:run verify` and CI.

### Verdict
`passed`

### Verified Revision Identity
- `base`: `a2ee12a62ebc1f580f2f7801704de912a2c9e7a9` (matches merge-base with `HEAD`)
- `head`: `3a3b8f498aeeb1acb209eab41bfbed7b9042f91a`
- `tree`: `118e8c2958398f24a6decc0ca158a1a8b2150d80`
- `patch`: `f6e9ec46dedf6609ed2a741ef0200cf95ff93df128dc6455e2f72fa7679ca5a0`

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/renderer-canvas2d/src/projection-index.ts (medium path floor under pr-risk) to fix Canvas 2D Document reset spatial-index clearing and hitTest behavior; no public contract, permission, build, or workflow boundaries change.",
  "evidence": "Verified exact revision 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a (tree 118e8c2958398f24a6decc0ca158a1a8b2150d80, patch f6e9ec46dedf6609ed2a741ef0200cf95ff93df128dc6455e2f72fa7679ca5a0); inspected projection-index.ts, hit-test.ts, canvas2d-renderer.ts, and SVG parity in packages/renderer-svg/src/projection-index.ts; bun test packages/renderer-canvas2d/tests/ (5 pass, 0 fail), tsgo --noEmit (covering src, tests, browser-tests), and the Issue #353 reproduction script all passed; Chromium browser tests and full bun run check remain gated by serialized agents:run verify and CI.",
  "rollback": "Revert single commit 3a3b8f498aeeb1acb209eab41bfbed7b9042f91a cleanly with git revert; no persistent state, schema, or irreversible side effects exist (reverting only restores the prior stale-spatial-index behavior on Canvas 2D Document reset)."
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
