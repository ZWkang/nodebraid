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