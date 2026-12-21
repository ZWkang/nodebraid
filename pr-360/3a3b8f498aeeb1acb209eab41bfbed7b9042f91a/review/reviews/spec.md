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