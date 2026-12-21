## Spec Compliance Review R2 — Issue #420

### Review Identity
- **Base (merge-base):** `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head:** `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`
- **Tree:** `f181dd0be3f9a4640174d1f45a06f6acd576f03e`
- **Patch digest (SHA-256, `git diff --binary`):** `7adccb799f8cca00bc257a3f6666cb86cd565526109aa466da1e7963c0743fde`
- **Commits:**
  - `f463765da96b619eb51bc2e560d1b858cb141d01` — `fix(plugin-history): avoid unhandled rejection on abandoned pending commits`
  - `7818c82b9f667c65bd3d1ca8d19c978b19a74b33` — `test(plugin-history): strengthen null-after-observe regression and clean microtask`
- **Changed files:**
  - `packages/plugin-history/src/history-plugin.ts`
  - `packages/plugin-history/tests/reentrancy-and-disposal.test.ts`

### Verdict
**PASSED**

### Spec Findings (per `code-review` Spec axis)
- **(a) Missing or partial requirements:** None.
- **(b) Scope creep:** None. Extracting `activateHistoryWithKernel` in `packages/plugin-history/tests/reentrancy-and-disposal.test.ts` and hoisting `if (pendingOperation === operation) pendingOperation = undefined;` above the three exit paths in the `observeCommits` microtask are behavior-preserving cleanups strictly within the touched paths.
- **(c) Incorrect implementations:** None. All `PendingCommitState` transitions (`transacting` -> `observed-before-return` -> `abandoned`, normal `observed`, disposal via `completeCommittedOperationAfterClose`, and concurrent replacement of `pendingOperation`) preserve single-flight isolation (ADR-0015), structured error propagation (ADR-0028), and atomic baseline semantics (ADR-0085).

### Acceptance-Criteria Checklist
- [x] **AC 1** — *"When `replay()` or `establishHistoryBaselineCommand` throws synchronously after `kernel.transact()` invoked `observeCommits` synchronously, the caller receives the single error/rejection and zero `unhandledRejection` events are emitted."*
  - Verified in `packages/plugin-history/src/history-plugin.ts`: `PendingCommitState` adds `'abandoned'` (L60); both `replay()` (L589-593, shared by `undoCommand` and `redoCommand`) and `establishHistoryBaselineCommand` (L641-645) set `pending.state = { phase: 'abandoned' }` and clear `pendingOperation` in `catch` before rethrowing; the `observeCommits` microtask (L483-485) clears `pendingOperation` if matching and exits early when `operation.state.phase === 'abandoned'`, preventing rejection of the orphaned `pending.completion` Promise.
  - Covered by Cases 1, 2, and 3 in `packages/plugin-history/tests/reentrancy-and-disposal.test.ts` (L277-305).
- [x] **AC 2** — *"When `establishHistoryBaselineCommand` observes a synchronous commit from `kernel.transact()` that subsequently returns `null`, it rejects cleanly with `HistoryError('CONTRACT_VIOLATION')` without leaking unhandled rejections"* (and without silently overwriting history entries before rejecting).
  - Verified in `packages/plugin-history/src/history-plugin.ts` (L620-627): before mutating `undoEntries`, `redoEntries`, `cleanDepth`, `pendingSavepointRevision`, `groupSpans`, or `pending.state`, the null-return branch checks `if (pending.state.phase !== 'transacting')` and synchronously throws `HistoryError('CONTRACT_VIOLATION', ..., Object.freeze({ commandId: execution.commandId, phase: pending.state.phase }))`. The enclosing `catch` marks `pending.state = { phase: 'abandoned' }` and rethrows, suppressing the queued microtask rejection.
  - **Case 4 regression verification (`packages/plugin-history/tests/reentrancy-and-disposal.test.ts`, L307-340):** Case 4 starts with `undoCount === 1` (`n5`) and subscribes to `history` so that when `observeCommits` handles the baseline commit (`n6`) and publishes `undoCount === 0`, the listener synchronously commits a reentrant non-history edit (`n-reentrant`), restoring `undoCount` to `1`. When `stubKernel.transact` then returns `null` for the baseline transaction, Case 4 asserts: (1) `nullBaselineError` matches `HistoryError` with `code: 'CONTRACT_VIOLATION'` and `details: { commandId: establishHistoryBaselineCommand.id, phase: 'observed-before-return' }`; (2) `injectedReentrantCommit === true` and `history.getSnapshot().undoCount === 1`; and (3) `unhandled` is `[]` after a timer tick. Removing the L621-627 guard would enter the net-zero `else` branch, wiping `undoEntries` (`undoCount` drops to `0`) and overwriting `pending.state` to `'unchanged'` so the delayed microtask rejects without `phase: 'observed-before-return'`—failing both assertions. Case 4 genuinely regresses the overwrite guard.
- [x] **AC 3 (regression tests & verification scope)** — *"Regression tests cover these paths and `bun run check` passes."*
  - All 4 paths are covered in `packages/plugin-history/tests/reentrancy-and-disposal.test.ts` (L245-345).
  - Observed checks at `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`: `bun test` on `packages/plugin-history/tests` passed (106 pass, 0 fail, 557 assertions across 10 files); `bun run typecheck:self` in `packages/plugin-history` exited 0; `git diff --check` clean.
  - Verification limit: full `bun run check` was not executed during this read-only review and must still pass in `agents:run verify` at this head before delivery.

### PR Risk Classification (`pr-risk`)
- **Level:** `medium`
- **Route:** `quick-human` (focused human review of affected runtime behavior and boundaries, then human merge; `autoMergeCandidate: false`)
- **Factors:**
  - **Changed-path floor:** `packages/plugin-history/src/history-plugin.ts` is public framework implementation under `packages/*/src/` (minimum `medium`); `packages/plugin-history/tests/reentrancy-and-disposal.test.ts` has no path floor and adds assertions without weakening existing coverage.
  - **Behavioral / lifecycle impact:** Modifies `@nodebraid/plugin-history` single-flight state machine (`PendingCommitState`), microtask settlement, and `establishHistoryBaselineCommand` contract-violation handling.
  - **Contract compatibility:** Fully compatible; preserves public exports, `HistoryError('CONTRACT_VIOLATION')` contract, and ADR-0015 / ADR-0028 / ADR-0085 invariants; no high-risk permissions, credentials, build/policy, or breaking-contract changes.
  - **Rollback:** Straightforward Git revert with no persistent state or irreversible side effects.
- **Justification:** Touches public framework runtime lifecycle and microtask settlement code in `packages/plugin-history/src/history-plugin.ts`, triggering both the `packages/*/src/` `medium` path floor and the `medium` behavioral/runtime-lifecycle criterion, while remaining locally scoped, backwards-compatible, well-tested, and cleanly reversible (not `high`).

#### Canonical `risk` Record (Spec Axis)
```json
{
  "level": "medium",
  "rationale": "Modifies @nodebraid/plugin-history single-flight PendingCommitState transitions, observeCommits microtask settlement, and the establishHistoryBaselineCommand null-return guard under packages/plugin-history/src/ (minimum medium path floor) without breaking public contracts or touching high-risk policy/configuration boundaries.",
  "evidence": "Reviewed cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..7818c82b9f667c65bd3d1ca8d19c978b19a74b33 across packages/plugin-history/src/history-plugin.ts and packages/plugin-history/tests/reentrancy-and-disposal.test.ts; verified packages/plugin-history unit tests (106 pass, 0 fail, including Case 4 overwrite-guard regression), package typecheck:self (exit 0), and git diff --check (clean); full bun run check remains gated on agents:run verify.",
  "rollback": "Revert commits 7818c82b9f667c65bd3d1ca8d19c978b19a74b33 and f463765da96b619eb51bc2e560d1b858cb141d01 (or the merge commit); changes are confined to in-memory history runtime control flow and unit tests with no persisted state or irreversible effects."
}
```