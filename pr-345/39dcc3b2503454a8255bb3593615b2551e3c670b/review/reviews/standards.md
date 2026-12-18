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