# @nodebraid/plugin-history

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/plugin-history) · [简体中文](https://zwkang.github.io/nodebraid/modules/plugin-history)

History Runtime Plugin for NodeBraid Canvas Runtime instances.

```ts
import { nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { historyPlugin, historyService, undoCommand, type HistoryService } from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

let commands: CommandService | undefined;
let history: HistoryService | undefined;
let kernel: KernelService | undefined;
const consumer = definePlugin({
  requires: { commands: commandService, history: historyService, kernel: kernelService },
  setup(context) {
    commands = context.services.commands;
    history = context.services.history;
    kernel = context.services.kernel;
    const unsubscribe = history.subscribe(() => {
      console.log(history?.getSnapshot());
    });
    context.own(unsubscribe);
  },
});

const host = createPluginHost();
const installations = [
  host.install(kernelPlugin),
  host.install(commandPlugin),
  host.install(historyPlugin),
  host.install(consumer),
];
await Promise.all(installations.map((installation) => installation.whenActive()));
if (!commands || !history || !kernel) throw new Error('Expected History to activate.');

kernel.transact((transaction) => {
  transaction.nodes.add({
    id: nodeId('task'),
    type: 'task',
    position: { x: 0, y: 0 },
    data: null,
  });
});
const undoCommit = await commands.execute(undoCommand, undefined);
console.log(undoCommit.changeSet.revision);
await host.dispose();
```

Each Plugin Activation starts an empty History at the current Kernel revision.
Every later ordinary Canvas Commit becomes one History Entry. Undo and Redo
replay its Change Set through the same synchronous Kernel Transaction seam and
return the new Canvas Commit through strongly typed Commands.

`HistoryService` exposes only a stable `{ canUndo, canRedo, undoCount, redoCount, isDirty }`
Snapshot and a subscription seam. It does not expose internal entry payloads or
duplicate imperative undo, redo, or savepoint write methods. New Recordable Commits
clear redo, while History's own Replay Commits and commits filtered out by
`shouldRecord` do not create additional entries.

Replay and baseline Commands are single-flight. A concurrent invocation fails with `HISTORY_BUSY`,
and an invocation made before History observes the current Kernel revision fails
with `HISTORY_NOT_CAUGHT_UP`. Requests are never queued against a later stack
top. Subscriber publication waits until History has caught up with Kernel.
Subscriber failures are isolated through the Host-scoped Fault Reporter with
the stable `nodebraid.plugin.history.subscriber.fault` event and never change the
History Snapshot or block later subscribers.

The Plugin requires both Kernel Service and Command Service. Losing either
dependency ends the current Activation, closes old Service handles, removes the
Commands and discards all entries. A later Activation establishes a fresh empty
History Baseline.

## Stack bounds, grouping, and coalescing

`historyPlugin` accepts an optional `HistoryConfig` while preserving zero-argument
`host.install(historyPlugin)` compatibility:

- `maxChanges?: number` sets a positive safe integer budget alongside `maxEntries`.
  Each net node or edge change costs one by default. After each recorded commit,
  including an open group or automatic fold, evict oldest entries until both limits
  hold. Always retain the newest entry intact, even if it alone exceeds the budget.
  A later fold can reduce its cost or remove it at net zero, but cannot restore
  evicted entries. Undo and redo transfer the original costs without re-estimation.
- `changeWeight?: (change: GraphChange) => number` runs only with `maxChanges`.
  Use a pure, synchronous positive safe integer estimate based on the before and
  after values. Folded entries can be rescanned up to the first excess. Exceptions
  and invalid results emit `historyDiagnosticEvents.changeWeightFault` and cost
  one for that change. History never inspects opaque data to estimate size.
- `maxEntries?: number`: positive finite safe integer (`>= 1`). When the undo
  stack exceeds `maxEntries`, the oldest entries are evicted FIFO. Invalid
  configuration fails activation with `HistoryError('INVALID_CONFIG')`.
- `shouldCoalesce?: (context: HistoryCoalesceContext) => boolean` and optional
  injectable clock `now?: () => number`: decides whether consecutive Recordable
  Commits outside an explicit group fold into the current top History Entry.
  Thrown errors or invalid return values report `nodebraid.plugin.history.coalesce.fault`
  and fall back to recording a separate History Entry without dropping steps.
- `shouldRecord?: (commit: CanvasCommit) => boolean`: filters non-Replay,
  non-Baseline Commits before they enter the undo stack. Returning `false`
  skips recording without clearing redo, seals the top entry to prevent
  non-adjacent auto-coalescing, and advances `observedRevision`. Thrown errors
  or non-boolean returns report `nodebraid.plugin.history.record-filter.fault`
  and safely default to recording (`true`).

Explicit grouping, coalescing barriers, and savepoint marking live on sibling
Activation-scoped services so `HistoryService` remains strictly read-only and
Session-free:

- `historyGroupService`:
  - `begin(options?: HistoryGroupOptions): HistoryGroup`: opens a nested, reference-counted group whose
    Recordable Commits fold into a single minimal per-entity `GraphChange[]` using
    Kernel equality (`canvasNodesEqual` / `canvasEdgesEqual`, `Object.is` for opaque
    `data`). When `options.mergeRevision` is supplied, the group attempts to fold its
    first Commit into the current top unsealed History Entry only if that entry last
    recorded that exact Kernel revision with no intervening Commit, leaving the entry
    open to further revision-matched continuation after `close()` (while explicit
    `seal()`, `markSaved()`, Undo/Redo, or any external Commit seals or supersedes it).
    Empty groups add no entry; net-zero folded entries are removed immediately so
    `canUndo`, `undoCount`, and `isDirty` stay accurate. Handle `close()` is
    idempotent and safe after Activation disposal.
  - `seal(): void`: seals the current top entry so later commits do not
    automatically coalesce into it.
  - While a group is open, `undoCommand`, `redoCommand`, and
    `establishHistoryBaselineCommand` reject with `HistoryError('HISTORY_GROUP_ACTIVE')`.
- `historySavepointService`:
  - `markSaved(): void`: marks the current observed state as the clean savepoint
    (`isDirty: false`) and seals the current top entry so later auto-coalescing
    does not mutate it. Undo/redo returning to the savepoint restores `isDirty: false`;
    diverging edits after undo, in-place group folding of the saved entry, or
    FIFO eviction past the saved state keep `isDirty: true` until a new
    `markSaved()` or successful `establishHistoryBaselineCommand`. Calling
    `markSaved()` after Activation disposal throws `HistoryError('SERVICE_DISPOSED')`.
- Replay and Baseline Commits never participate in filtering or coalescing.

## Establish a new baseline

`establishHistoryBaselineCommand` runs a synchronous Transaction callback and
establishes its result as a fresh History Baseline. It is suitable for replacing a
Document after the application has decoded a saved file:

```ts
import { establishHistoryBaselineCommand } from '@nodebraid/plugin-history';

await commands.execute(establishHistoryBaselineCommand, (transaction) => {
  for (const edge of kernel.read().snapshot.edges) transaction.edges.remove(edge.id);
  for (const node of kernel.read().snapshot.nodes) transaction.nodes.remove(node.id);
  for (const node of restoredDocument.nodes) transaction.nodes.add(node);
  for (const edge of restoredDocument.edges) transaction.edges.add(edge);
});
```

The Command returns the exact `CanvasCommit`, or `null` when the Document has no
net change. Both successful outcomes clear old Undo and Redo entries; the baseline
Commit itself is not recorded, while subsequent edits remain undoable. Callback
failure, invalid graphs and asynchronous callbacks preserve both the original
Document and History. An already aborted call is rejected before the callback runs.
The Command remains busy through Snapshot publication, including a net-zero update,
and ordinary reentrant Commits after its baseline are recorded normally.

Cancellation and dependency loss after a successful commit do not undo that commit
or turn it into a failed result. If the Activation ends before a queued baseline
Commit is observed, the Command still returns that exact commit without publishing
discarded History state. File formats, domain data codecs, Selection and Viewport
remain outside History's ownership.

## Development

Run package scripts from the monorepo root:

```bash
bun run --filter '@nodebraid/plugin-history' typecheck
bun run --filter '@nodebraid/plugin-history' test
bun run --filter '@nodebraid/plugin-history' build
bun run --filter '@nodebraid/plugin-history' build:dependencies
```

## License

[MIT](./LICENSE)
