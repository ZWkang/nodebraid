## Standards Code Review R2 (`ponytail-review` + Repo Standards) — Issue #420

- **Base:** `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head:** `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`
- **Tree:** `f181dd0be3f9a4640174d1f45a06f6acd576f03e`
- **Commits:** `f463765d`, `7818c82b`
- **Changed files:**
  - `packages/plugin-history/src/history-plugin.ts`
  - `packages/plugin-history/tests/reentrancy-and-disposal.test.ts`
- **Verdict:** `PASSED`

### What this change does
Adds an explicit `'abandoned'` terminal phase to `PendingCommitState` so that when `replay` or `establishHistoryBaselineCommand` fails synchronously after `observeCommits` already queued its completion microtask, the microtask exits without rejecting an unawaited `pending.completion` promise. It also rejects a contract-violating `null` return on `establishHistoryBaselineCommand` after synchronous observation instead of falling into the net-zero baseline reset path, and adds regression tests covering all four synchronous-observe failure modes.

### R1 Findings Verification
1. **Case 4 regression strength** (`packages/plugin-history/tests/reentrancy-and-disposal.test.ts:L307-L340`): Resolved. The test injects a reentrant post-baseline commit inside `history.subscribe` when synchronous observation clears `undoCount` to `0`, then returns `null` from `transact`. Without the `pending.state.phase !== 'transacting'` guard (`packages/plugin-history/src/history-plugin.ts:L621-L627`), both `details: { commandId, phase: 'observed-before-return' }` (`L332-L335`) and `expect(history.getSnapshot().undoCount).toBe(1)` (`L338`) genuinely fail (the net-zero branch wipes `undoEntries` to `0` and the queued microtask fails with `{ commandId }` only).
2. **`unhandledRejection` listener cleanup** (`packages/plugin-history/tests/reentrancy-and-disposal.test.ts:L267-L344`): Resolved. `activateHistoryWithKernel(stubKernel)` runs before `process.on('unhandledRejection', onUnhandled)`, which is immediately guarded by `try / finally` calling `process.off('unhandledRejection', onUnhandled)` and `await host.dispose()`.
3. **Hoisted `pendingOperation` cleanup** (`packages/plugin-history/src/history-plugin.ts:L483-L500`): Resolved. `if (pendingOperation === operation) pendingOperation = undefined;` is hoisted once at the start of the `queueMicrotask` callback before the `'abandoned'` early return, removing duplication while preserving reference-identity protection against clearing a newer operation.
4. **Extracted `activateHistoryWithKernel` helper** (`packages/plugin-history/tests/reentrancy-and-disposal.test.ts:L211`, `L267`, `L347-L370`): Resolved. Shared cleanly by both custom-kernel contract tests.

### Findings
None. Looks good. Ship.

### Checks Performed
- Audited full `PendingCommitState` and `pendingOperation` lifecycle across `packages/plugin-history/src/history-plugin.ts` (including `close`, `releaseState`, `completeCommittedOperationAfterClose`, `acceptCommittedOperation`, `replay`, `establishHistoryBaselineCommand`, and `observeCommits`), plus caller execution handling in `packages/plugin-command/src/command-plugin.ts`.
- Verified `principle-fix-root-causes`, `principle-type-system-discipline`, `principle-model-the-domain`, `principle-test-behavior-not-implementation`, `CONTEXT.md` terminology, and Fowler smell baseline: no violations or unresolved smells.
- Read-only checks on `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`: `git diff --check`, `oxlint`, `prettier --check`, `tsgo --noEmit -p packages/plugin-history/tsconfig.json`, and `bun test packages/plugin-history/tests/` (106 pass, 0 fail across 10 files) all passed; confirmed Bun delivers microtask rejections to `process.on('unhandledRejection', ...)`.
- Not checked: full repository `bun run check` / browser suites (delegated to `agents:run verify`).

### Risk (`pr-risk`)
- **level:** `medium`
- **rationale:** Modifies the single-flight `PendingCommitState` lifecycle and contract-violation handling in public framework implementation (`packages/plugin-history/src/history-plugin.ts`), which carries the `packages/*/src/` `medium` path floor. Public API shapes remain compatible and the change is narrowly scoped to synchronous-observe failure paths.
- **evidence:** Audited cumulative diff `655a38f4..7818c82b` (`packages/plugin-history/src/history-plugin.ts`, `packages/plugin-history/tests/reentrancy-and-disposal.test.ts`) and connected callers (`packages/plugin-command/src/command-plugin.ts`); verified `oxlint`, `prettier --check`, `tsgo --noEmit -p packages/plugin-history/tsconfig.json`, and all 106 tests in `packages/plugin-history/tests/` pass at `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`.
- **rollback:** Revert commits `7818c82b` and `f463765d` (or revert the merge commit); pure in-memory runtime logic with no persisted state or schema impact.