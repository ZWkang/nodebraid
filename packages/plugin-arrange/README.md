# @nodebraid/plugin-arrange

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/plugin-arrange) · [简体中文](https://zwkang.github.io/nodebraid/modules/plugin-arrange)

Node alignment, equal-gap distribution, and arrow-key nudge Runtime Plugins for NodeBraid.

`planNodeArrangement(view, nodeIds, operation)` computes deterministic, canonical-order `MoveNodeInput[]` for 6-way alignment (`'align-left' | 'align-center-x' | 'align-right' | 'align-top' | 'align-center-y' | 'align-bottom'`) and 2-way equal-gap distribution (`'distribute-horizontal' | 'distribute-vertical'`). Descendants of any already-selected ancestor are excluded from independent target calculation and translated atomically with their top-most selected ancestor to prevent double-offsetting.

`arrangePlugin` registers `arrangeNodesCommand` (`'arrange.nodes'`), defaults omitted `nodeIds` to the active `SessionService` selection when available, commits all resulting moves via a single `moveNodesCommand` for one-step Undo/Redo (returning `null` on zero-change without polluting History), and honors optional `interactionModeService` read-only gating (`ArrangeError('READ_ONLY')`).

`createArrowNudgePlugin(config?)` registers focused `ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight` and `Shift+Arrow*` shortcuts (`allowRepeat: true`, `allowInReadOnly: false`), propagating movement to nested descendants without double-offsetting. It supports configurable `step` (default `8`), `shiftStep` (default `16`), optional `followGridSnap` (reading live `gridSnapService` step), and optional `mergeWindowMs` (folding consecutive nudges on the same selection within the time window into a single History Entry via revision-matched `historyGroupService.begin({ mergeRevision })` without holding an open group across idle time, so immediate Undo/Redo stays unblocked and external commits, `seal()`, `markSaved()`, selection changes, read-only switches, expiry, disposal, or abort cleanly start a new entry).

## Development

```bash
bun run --filter '@nodebraid/plugin-arrange' build:dependencies
bun run --filter '@nodebraid/plugin-arrange' build:test-dependencies
bun run --filter '@nodebraid/plugin-arrange' typecheck
bun run --filter '@nodebraid/plugin-arrange' test
bun run --filter '@nodebraid/plugin-arrange' build
```

## License

[MIT](./LICENSE)
