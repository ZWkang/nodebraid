# Verification report

Run: issue-420-r2-20261221 · ZWkang/nodebraid · issue #420

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `f463765da96b619eb51bc2e560d1b858cb141d01`
- Published head: `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`
- Reviewed local head: `7818c82b9f667c65bd3d1ca8d19c978b19a74b33`
- Tree: `f181dd0be3f9a4640174d1f45a06f6acd576f03e`
- Complete binary patch SHA-256: `8e811f50990c4ad971ce75133a0c34c17a6072ff703a9f5798555303c27193c3`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies the single-flight PendingCommitState lifecycle and contract-violation handling in packages/plugin-history/src/history-plugin.ts (packages/*/src/ medium path floor); narrowly scoped to synchronous-observe failure paths.
- spec: medium — Modifies @nodebraid/plugin-history PendingCommitState transitions, observeCommits microtask settlement, and establishHistoryBaselineCommand null-return guard under packages/plugin-history/src/ (medium path floor).
- packages/plugin-history/src/history-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies the single-flight PendingCommitState lifecycle and contract-violation handling in packages/plugin-history/src/history-plugin.ts (packages/*/src/ medium path floor); narrowly scoped to synchronous-observe failure paths.

Evidence: Audited cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..7818c82b9f667c65bd3d1ca8d19c978b19a74b33 (tree f181dd0be3f9a4640174d1f45a06f6acd576f03e, patch 8e811f50990c4ad971ce75133a0c34c17a6072ff703a9f5798555303c27193c3); verified oxlint, prettier, tsgo, and 106/106 plugin-history tests pass.

Rollback: Revert commits 7818c82b9f667c65bd3d1ca8d19c978b19a74b33 and f463765da96b619eb51bc2e560d1b858cb141d01; pure in-memory runtime logic with no persisted state.

### spec risk: medium

Impact and reasoning: Modifies @nodebraid/plugin-history PendingCommitState transitions, observeCommits microtask settlement, and establishHistoryBaselineCommand null-return guard under packages/plugin-history/src/ (medium path floor).

Evidence: Reviewed cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..7818c82b9f667c65bd3d1ca8d19c978b19a74b33 (tree f181dd0be3f9a4640174d1f45a06f6acd576f03e, patch 8e811f50990c4ad971ce75133a0c34c17a6072ff703a9f5798555303c27193c3) against Issue #420 and ADR-0015/0028/0085; 106/106 tests passed including Case 4 overwrite-guard regression.

Rollback: Revert commits 7818c82b9f667c65bd3d1ca8d19c978b19a74b33 and f463765da96b619eb51bc2e560d1b858cb141d01 (or the merge commit); pure in-memory runtime control flow.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

fix(plugin-history): prevent unhandled rejection on pending.completion when kernel.transact observes synchronously before returning null or throwing

### abandon-pending

replay and baseline synchronous failures mark pending abandoned so observeCommits microtask never rejects orphaned completion

Dependencies: none

### guard-null-baseline

establishHistoryBaselineCommand throws CONTRACT_VIOLATION when null follows synchronous observation

Dependencies: abandon-pending

### regression-tests

All four synchronous-observe failure modes pass with zero unhandledRejection

Dependencies: guard-null-baseline

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
