# Verification report

Run: issue-192-m2 · ZWkang/nodebraid · issue #192

## Reviewed and published source

- Review base: `7294e32e6ebabba39e9feefee10999f197f9ee9e`
- Independently prepared append parent: `7294e32e6ebabba39e9feefee10999f197f9ee9e`
- Published head: `39dcc3b2503454a8255bb3593615b2551e3c670b`
- Reviewed local head: `39dcc3b2503454a8255bb3593615b2551e3c670b`
- Tree: `1e9c593cd72772a1d6f147e0c3c3c61163dbe118`
- Complete binary patch SHA-256: `bd86c7f886ba2a8db7be084e0d30848e12ef90bbbdb48ac805cdd789ff37cdb3`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework rendering, hit-testing, and interaction behavior under packages/renderer-svg/src and packages/plugin-interaction/src (minimum path floor medium): adds an optional .nodebraid-renderer-svg__containers SVG layer and depth/parent attributes for nested graphs, changes selection deletion from rejecting parents with children to atomically cascade-deleting transitive descendant subtrees guarded by strict entity/children/incident-edge identity checks, expands interactive node drag to transitive descendants while keeping programmatic moveNodesCommand explicit, and updates standalone SVG export in examples/app. Flat-graph DOM order, hit-testing, and Document schema remain backward-compatible; focused human review of layering/culling rollback and cascade-delete guards is appropriate.
- spec: medium — Modifies public framework runtime behavior in packages/renderer-svg/src and packages/plugin-interaction/src (path floor: medium), updates standalone SVG export layer handling in examples/app/src/example-runtime/svg-export.ts, and amends ADR-0050, ADR-0053, and ADR-0072 for nested parentId graphs (conditional containers layer, depth-aware hit testing, linked descendant drag expansion/stale cancellation, and atomic cascade deletion of selected parent subtrees). Flat graphs remain 100% backwards-compatible, public TypeScript signatures are unchanged, cascade deletion is protected by full source-identity guards and single-step History undo/redo, and no permissions, credentials, build, dependency, or agent-policy files are modified. Focused human review of the amended nested-graph DOM, hit-test, and cascade-delete boundaries is appropriate (route: quick-human).
- packages/plugin-interaction/src/delete-selection-command.ts: minimum medium risk.
- packages/plugin-interaction/src/select-mode.ts: minimum medium risk.
- packages/renderer-svg/src/hit-test.ts: minimum medium risk.
- packages/renderer-svg/src/node-hierarchy.ts: minimum medium risk.
- packages/renderer-svg/src/projection-index.ts: minimum medium risk.
- packages/renderer-svg/src/svg-projection.ts: minimum medium risk.
- packages/renderer-svg/src/svg-renderer.ts: minimum medium risk.
- packages/renderer-svg/src/viewport-culling.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework rendering, hit-testing, and interaction behavior under packages/renderer-svg/src and packages/plugin-interaction/src (minimum path floor medium): adds an optional .nodebraid-renderer-svg__containers SVG layer and depth/parent attributes for nested graphs, changes selection deletion from rejecting parents with children to atomically cascade-deleting transitive descendant subtrees guarded by strict entity/children/incident-edge identity checks, expands interactive node drag to transitive descendants while keeping programmatic moveNodesCommand explicit, and updates standalone SVG export in examples/app. Flat-graph DOM order, hit-testing, and Document schema remain backward-compatible; focused human review of layering/culling rollback and cascade-delete guards is appropriate.

Evidence: Verified exact pinned revision 39dcc3b2503454a8255bb3593615b2551e3c670b (base 7294e32e6ebabba39e9feefee10999f197f9ee9e, tree 1e9c593cd72772a1d6f147e0c3c3c61163dbe118, binary patch digest bd86c7f886ba2a8db7be084e0d30848e12ef90bbbdb48ac805cdd789ff37cdb3) across all 25 changed files plus connected callers in packages/renderer-svg/src, packages/plugin-interaction/src, packages/kernel/src, packages/spatial-index/src, packages/plugin-command/src, and examples/app/src/example-runtime/svg-export.ts. Confirmed 0 whitespace/conflict issues via git diff --check, 0 privacy redline hits via scripts/evidence-privacy.ts, and complete resolution of all prior blocking and non-blocking findings including post-reconcile DomMutationJournal rollback, Kernel rejection and Delete key fault-reporting regressions, and nested SVG export.

Rollback: A standard git revert of commit 39dcc3b2503454a8255bb3593615b2551e3c670b cleanly restores the prior 3-layer SVG DOM, non-cascading selection deletion, explicit single-node interactive drag, and prior SVG export behavior with no Document schema change, migration, or irreversible state impact.

### spec risk: medium

Impact and reasoning: Modifies public framework runtime behavior in packages/renderer-svg/src and packages/plugin-interaction/src (path floor: medium), updates standalone SVG export layer handling in examples/app/src/example-runtime/svg-export.ts, and amends ADR-0050, ADR-0053, and ADR-0072 for nested parentId graphs (conditional containers layer, depth-aware hit testing, linked descendant drag expansion/stale cancellation, and atomic cascade deletion of selected parent subtrees). Flat graphs remain 100% backwards-compatible, public TypeScript signatures are unchanged, cascade deletion is protected by full source-identity guards and single-step History undo/redo, and no permissions, credentials, build, dependency, or agent-policy files are modified. Focused human review of the amended nested-graph DOM, hit-test, and cascade-delete boundaries is appropriate (route: quick-human).

Evidence: Independent spec compliance audit of pinned commit 39dcc3b2503454a8255bb3593615b2551e3c670b (tree 1e9c593cd72772a1d6f147e0c3c3c61163dbe118, patch bd86c7f886ba2a8db7be084e0d30848e12ef90bbbdb48ac805cdd789ff37cdb3) against Issue #192 and ADRs 0050/0053/0072/0086/0093/0114/0117/0119/0121 across all 25 changed files plus connected callers (move-nodes-command.ts, spatial-index.ts, overlay-geometry.ts, renderer-state.ts, interaction-projection.ts). Automated regression coverage includes packages/renderer-svg/tests/node-hierarchy.test.ts, packages/plugin-interaction/tests/nested-drag-and-delete.test.ts, delete-selection-command.test.ts, delete-selection-input.test.ts, examples/app/tests/svg-export.test.ts, and Chromium scenarios in packages/renderer-svg/browser-tests/nested-hierarchy.entry.ts + renderer-contract.browser.ts (covering layering, same-depth container-vs-leaf anchor ties, resolveOverlayGeometry, post-reconciliation DOM rollback + retry, viewport culling, and live nested drag/delete/undo). This read-only spec review audited source, docs, and tests statically without running builds or tests; full execution evidence belongs to managed verify/CI.

Rollback: Revert commit 39dcc3b2503454a8255bb3593615b2551e3c670b via git revert. No persisted document format changes, schema migrations, dependency updates, or irreversible external state changes exist; reverting cleanly restores prior 3-layer SVG rendering, non-cascading selection deletion, explicit-only drag behavior, and 2-layer SVG export.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Implement GitHub Issue #192: SVG layered rendering and depth-aware hit testing for parentId nesting, nested linked drag with stale cancellation, parent cascade delete with same-origin evidence guards, ADR-0121, and unit/browser verification.

### adr-0121-and-docs

Create docs/adr/0121-support-nested-svg-layering-linked-drag-and-cascade-delete.md amending ADR-0050, ADR-0053, and ADR-0072, and align CONTEXT.md / package READMEs / website docs.

Dependencies: none

### svg-layered-rendering-and-hit-test

In @nodebraid/renderer-svg, render container nodes below edgesLayer and leaf nodes above edgesLayer sorted by (ancestryDepth asc, canonical id asc), emit data-nodebraid-parent-id and data-nodebraid-depth, implement depth-aware hit testing across reset/commit/culling/drag/rollback, and preserve 100% flat-graph DOM order and behavior.

Dependencies: adr-0121-and-docs

### nested-linked-drag-and-cascade-delete

In @nodebraid/plugin-interaction, expand pointer.down node-drag targets to deduplicated canonically sorted transitive descendants with stale cancellation on descendant position or parentId membership changes while keeping moveNodesCommand explicit; cascade-delete transitive descendants and incident edges in deleteSelectionCommand with full same-origin guards and single-step Undo/Redo.

Dependencies: adr-0121-and-docs

### tests-and-affected-checks

Update legacy MISSING_PARENT delete tests to the cascade-delete contract, add comprehensive unit tests in @nodebraid/plugin-interaction and Chromium browser tests in @nodebraid/renderer-svg, and pass affected checks.

Dependencies: svg-layered-rendering-and-hit-test, nested-linked-drag-and-cascade-delete

### dual-review-verify-and-pr

Pass independent Standards and Spec reviews with pr-risk classification on pinned head/tree/patch, pass managed agents:run verify, push feat/issue-192, record publication, collect preview and report evidence, and open a non-draft PR with Refs #192.

Dependencies: tests-and-affected-checks

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

### Standards Review — Passed

**What this change does:** Adds `parentId`-aware four-layer SVG projection (`.nodebraid-renderer-svg__containers` below edges, leaves above, `data-nodebraid-depth` and optional `data-nodebraid-parent-id`), depth-aware semantic hit testing, and nested viewport culling in `@nodebraid/renderer-svg` while preserving 100% unchanged 3-layer flat-graph DOM; adds transitive descendant expansion for interactive node drag and atomic cascade selection deletion with entity/children/incident-edge identity guards in `@nodebraid/plugin-interaction`; updates standalone SVG export in `examples/app` and updates `CONTEXT.md`, `docs/adr/0121-support-nested-svg-layering-linked-drag-and-cascade-delete.md`, READMEs, and docs.

**Verification of previous findings:**
1. **SVG export caller (`examples/app/src/example-runtime/svg-export.ts`, `examples/app/tests/svg-export.test.ts`):** `buildStandaloneSvg` and `measureWorldLayerBounds` now optionally clone, sanitize, strip transient attributes from, prepend, and measure `.nodebraid-renderer-svg__containers` before `edgesLayer` while keeping flat exports unchanged, backed by a regression test.
2. **Post-reconcile rollback & tie-breaking (`packages/renderer-svg/browser-tests/nested-hierarchy.entry.ts`):** Dead `failKernel` code was removed; Commit 4b injects a failure in `interactionLayer.insertBefore` *after* asserting `reconcileMountedNodeLayers` and `syncContainersLayerMount` detached `containersLayer` and migrated `child-a`, verifying `DomMutationJournal.rollback()` restores layer mount, DOM identity, and hierarchy attributes and that retrying the commit succeeds cleanly. Same-depth container-vs-leaf anchor tie (`tie-container-z` vs `child-a`) and `resolveOverlayGeometry` assertions (including culled offscreen descendants) are covered.
3. **Delete rejection & fault regressions (`packages/plugin-interaction/tests/delete-selection-command.test.ts`, `delete-selection-input.test.ts`):** Both new cascade-delete tests remain alongside restored regression tests exercising Kernel `TRANSACTION_REENTRANT` rejection state preservation and `executeDeleteSelection` diagnostic fault reporting (`nodebraid.plugin.interaction.command.fault`, `commandId: 'interaction.selection.delete'`) once with original error identity.
4. **Reset deduplication (`packages/renderer-svg/src/node-hierarchy.ts`, `svg-projection.ts`, `viewport-culling.ts`):** Shared `partitionNodeElementsByHierarchy` removes the duplicate reset partition-and-sort logic while preserving canonical insertion order on flat graphs.

**Checks performed:** Verified exact pinned `head`, `tree`, and binary `patch` SHA-256, `git diff --check`, connected callers across `@nodebraid/renderer-svg`, `@nodebraid/plugin-interaction`, `@nodebraid/kernel`, `@nodebraid/spatial-index`, `@nodebraid/plugin-command`, and `examples/app`, plus `scripts/evidence-privacy.ts` redline scan across all added lines and the commit message (0 violations).

**Findings:** None.

**Verdict:** Looks good. Ship.

**Not checked:** Read-only review; did not execute test suites directly (relies on coordinator and `agents:run verify` full check execution).

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

### Spec Review — Passed

Reviewed commit `39dcc3b2503454a8255bb3593615b2551e3c670b` (`7294e32e6ebabba39e9feefee10999f197f9ee9e..39dcc3b2503454a8255bb3593615b2551e3c670b`, 25 files) against Issue #192 and ADRs 0050, 0053, 0072, 0086, 0093, 0114, 0117, 0119, and 0121.

- **Missing or partial requirements**: None.
  - **SVG layered rendering & depth-aware hit testing** (`packages/renderer-svg/src/node-hierarchy.ts`, `projection-index.ts`, `svg-projection.ts`, `svg-renderer.ts`, `viewport-culling.ts`, `hit-test.ts`): computes iterative O(V) `ancestryDepth` and full-document container topology, emits `data-nodebraid-depth` and optional `data-nodebraid-parent-id`, mounts `.nodebraid-renderer-svg__containers` below `.nodebraid-renderer-svg__edges` only when nesting exists, partitions and orders container/leaf layers by `(ancestryDepth asc, canonical id asc)` via shared `partitionNodeElementsByHierarchy`, aligns semantic `hitTest` to paint order (handles/anchors with leaf/depth/id tie-break → leaves → edges → containers → canvas), preserves DOM/custom-content identity and `DomMutationJournal` rollback across incremental transitions, `viewportCulling`, `node-drag`, and `resolveOverlayGeometry`, and keeps flat graphs 100% unchanged in 3-layer DOM order and behavior.
  - **Nested linked drag** (`packages/plugin-interaction/src/select-mode.ts`): expands selected/hit nodes on `pointer.down` via `@nodebraid/kernel` `getNodeDescendants` into a deduplicated, canonically ordered closure (zero double-offset), previews via `NodeDragInteractionProjection` (with grid snap and internal edge waypoint translation), commits in a single `moveNodesCommand` (keeping programmatic `moveNodesCommand` explicit), and cancels as `stale` on concurrent position, `parentId`, deletion, or child-membership changes.
  - **Parent cascade delete** (`packages/plugin-interaction/src/delete-selection-command.ts`): cascade-deletes transitive descendants and all incident edges in one atomic undoable transaction guarded by node identity, direct-children, and incident-edge closures (`STALE_SELECTION` on drift/ABA), preserving `ungroupNodeCommand` and PR #333 keyboard behavior (`Backspace`/`Delete`, `Space` `preventDefault`, `allowRepeat`). Both legacy `MISSING_PARENT` tests are updated to cascade-delete while restoring Kernel-rejection (`TRANSACTION_REENTRANT`) state-preservation and `command.fault` diagnostic regression tests.
  - **ADR, docs, consumer compatibility & tests**: `docs/adr/0121-support-nested-svg-layering-linked-drag-and-cascade-delete.md`, `CONTEXT.md`, package READMEs, bilingual module docs, `examples/app/src/example-runtime/svg-export.ts` (optional `.nodebraid-renderer-svg__containers` export support), unit tests (`node-hierarchy.test.ts`, `nested-drag-and-delete.test.ts`, `delete-selection-*.test.ts`, `svg-export.test.ts`), and Chromium browser tests (`nested-hierarchy.entry.ts`, `renderer-contract.browser.ts`) align cleanly.
- **Scope creep**: None. The small `examples/app/src/example-runtime/svg-export.ts` compatibility update directly follows the revised ADR-0050 container layer seam while keeping flat exports unchanged.
- **Incorrect implementations**: None found.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
