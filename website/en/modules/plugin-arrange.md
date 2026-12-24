---
title: '@nodebraid/plugin-arrange'
description: Official 6-way Node alignment, 2-way equal-gap distribution, and configurable arrow-key nudge Plugins.
---

# `@nodebraid/plugin-arrange`

::: warning Package is not publicly released
This name identifies the current source module boundary; it is not an npm availability claim.
:::

## The problem it solves

Applications should not re-implement alignment/distribution math, nested parent-descendant movement propagation, or arrow-key nudge shortcuts in every editor, nor should `@nodebraid/plugin-node-editing` couple to Session, Interaction, or History. `@nodebraid/plugin-arrange` provides a pure arrangement planner, an atomic Arrange Command, and an optional arrow-key nudge Plugin with nested descendant propagation, read-only gating, and single-step Undo/Redo.

## Public Interface

- `planNodeArrangement(view, nodeIds, operation)`: pure planner covering 6 alignments (`'align-left' | 'align-center-x' | 'align-right' | 'align-top' | 'align-center-y' | 'align-bottom'`) and 2 equal-gap distributions (`'distribute-horizontal' | 'distribute-vertical'`), returning `readonly MoveNodeInput[]` ready for `moveNodesCommand`;
- `arrangeNodesCommand` (`'arrange.nodes'`) and `arrangePlugin`: defaults to the optional `sessionService` Node selection when `nodeIds` is omitted, honors optional `interactionModeService` read-only gating, returns `null` on no-op without polluting History, and commits via a single `moveNodesCommand`;
- `createArrowNudgePlugin(config?)`: registers `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight` and `Shift+Arrow*` (`allowRepeat: true`, `allowInReadOnly: false` by default) through `interactionShortcutService` in [`@nodebraid/plugin-interaction`](/en/modules/plugin-interaction), supporting `step` (default `8`), `shiftStep` (default `16`), `followGridSnap` (reading optional `gridSnapService` step), and `mergeWindowMs` (collapsing consecutive nudges within a time window into one Undo/Redo entry via optional `historyGroupService`);
- `ArrangeError`: `domain: 'plugin.arrange'`, codes `'INVALID_CONFIG' | 'INVALID_INPUT' | 'READ_ONLY'`.

## Nested descendant propagation and transaction semantics

When the target set includes both an ancestor and any of its transitive descendants, descendants are excluded as independent alignment or distribution targets and instead move atomically by their top-most selected ancestor's delta (deduplicated in canonical `NodeId` order) with zero double-offsetting. Arrow-key nudging applies the same ancestor-closure expansion.

All position changes commit through a single `moveNodesCommand` transaction, naturally producing at most one History Entry. When `mergeWindowMs` is configured, consecutive nudges on the same selection within the window fold into one History Entry via revision-matched `historyGroupService.begin({ mergeRevision })` without holding an open group across idle time, keeping immediate Undo/Redo unblocked and cleanly starting a fresh entry on window expiry, selection change, external commits, `seal()`, `markSaved()`, read-only switch, abort, or Plugin disposal.

## Non-goals

Automatic graph layout (see [`@nodebraid/plugin-layout`](/en/modules/plugin-layout)), object alignment-guide snapping, toolbar UI components, and Node resizing remain out of scope.
