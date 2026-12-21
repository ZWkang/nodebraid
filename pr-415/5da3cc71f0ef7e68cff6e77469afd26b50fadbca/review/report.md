# Verification report

Run: issue-412-r2-20261221 · ZWkang/nodebraid · issue #412

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `21c2d8a0bc60974be0d3709a19427b1580652ce0`
- Published head: `5da3cc71f0ef7e68cff6e77469afd26b50fadbca`
- Reviewed local head: `5da3cc71f0ef7e68cff6e77469afd26b50fadbca`
- Tree: `6752949b036a6c0bf193a5b6eee283ac6ce4f5c7`
- Complete binary patch SHA-256: `54280ff67511b93420424df415f8bd4a0f562106dda2765ae29a2433df024381`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies internal runtime synchronization, recovery queue draining, decoration revision deduplication, and activation initial-sync reentrancy handling in public framework source (`packages/plugin-renderer/src/renderer-plugin.ts`, carrying the `packages/*/src/` medium path floor). Preserves ADR-0028, ADR-0044, and ADR-0123 contracts with no public API, dependency, or policy changes.
- spec: medium — Changes runtime synchronization, recovery queue draining, decoration revision deduplication, and activation initial-sync reentrancy handling in public framework implementation (`packages/plugin-renderer/src/renderer-plugin.ts`), which both carries the `packages/*/src/` medium path floor and modifies runtime lifecycle/reentrancy behavior. No public API signatures, error codes, diagnostic catalogs, credentials, permissions, build/validation configs, or agent policies are modified, and no breaking contract change is introduced.
- packages/plugin-renderer/src/renderer-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies internal runtime synchronization, recovery queue draining, decoration revision deduplication, and activation initial-sync reentrancy handling in public framework source (`packages/plugin-renderer/src/renderer-plugin.ts`, carrying the `packages/*/src/` medium path floor). Preserves ADR-0028, ADR-0044, and ADR-0123 contracts with no public API, dependency, or policy changes.

Evidence: Cumulative diff across packages/plugin-renderer/src/renderer-plugin.ts (+23/-7) and packages/plugin-renderer/tests/index.test.ts (+291/-0) audited at head 5da3cc71f0ef7e68cff6e77469afd26b50fadbca (tree 6752949b036a6c0bf193a5b6eee283ac6ce4f5c7). Verified read-only checks on head: bun test packages/plugin-renderer/tests (37 pass, 0 fail, 288 expect() calls), tsgo --noEmit -p packages/plugin-renderer/tsconfig.json (exit 0), prettier --check, and git diff --check. Full bun run check is executed by managed agents:run verify.

Rollback: Revert commits 5da3cc71f0ef7e68cff6e77469afd26b50fadbca and 21c2d8a0bc60974be0d3709a19427b1580652ce0 (or revert the merge commit on main). Self-contained in-memory runtime plugin change with no schema, serialized document, dependency, or cross-package migration side effects.

### spec risk: medium

Impact and reasoning: Changes runtime synchronization, recovery queue draining, decoration revision deduplication, and activation initial-sync reentrancy handling in public framework implementation (`packages/plugin-renderer/src/renderer-plugin.ts`), which both carries the `packages/*/src/` medium path floor and modifies runtime lifecycle/reentrancy behavior. No public API signatures, error codes, diagnostic catalogs, credentials, permissions, build/validation configs, or agent policies are modified, and no breaking contract change is introduced.

Evidence: Verified exact revision identity (base 655a38f45e10ef712a43b27cd86a4110e0d58aca, head 5da3cc71f0ef7e68cff6e77469afd26b50fadbca, tree 6752949b036a6c0bf193a5b6eee283ac6ce4f5c7) against Issue #412, ADR-0044, and ADR-0123. Executed read-only checks on head: bun test packages/plugin-renderer/tests/ (37 pass, 0 fail, 288 expect() calls), package typecheck (pass), downstream consumer suites (660 pass, 0 fail), Issue #412 reproduction script, and an adversarial layer.dispose()-during-recovery probe. Full bun run check remains for agents:run verify / CI.

Rollback: Revert commits 5da3cc71f0ef7e68cff6e77469afd26b50fadbca and 21c2d8a0bc60974be0d3709a19427b1580652ce0 (or revert the merge commit on main) cleanly restores packages/plugin-renderer/src/renderer-plugin.ts and packages/plugin-renderer/tests/index.test.ts with no schema, data, or persistent-state side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #412: fix(plugin-renderer): drain reentrant updates from recovery/initial reset and subsume faultReporter mutations before reset

### harden-renderer-reset-recovery-and-drain

Clear pendingUpdates after reportSyncFault before resetToCurrentState(true), keep draining reentrant updates after recovery reset before flushing decoration notifications, avoid duplicate decoration revision delivery, and drain reentrant updates emitted during setup() initial resetToCurrentState().

Dependencies: none

### add-renderer-recovery-reentrancy-tests

Add regression tests in packages/plugin-renderer/tests/ covering recovery stranding, premature decoration notification, faultReporter backwards replay, and setup() initial reset stranding, and pass affected + full checks.

Dependencies: harden-renderer-reset-recovery-and-drain

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Round 2 Independent Standards + Ponytail + PR-Risk Review (Issue #412)

- **Reviewed revision:** `655a38f45e10ef712a43b27cd86a4110e0d58aca..5da3cc71f0ef7e68cff6e77469afd26b50fadbca`
- **Verdict:** `PASSED`
- **Risk:** `medium` (route: `quick-human`)

### Summary
Standards, Ponytail, and PR-Risk Round 2 review PASSED with 0 findings. All three Round 1 review items were cleanly resolved in commit `5da3cc71` without regressions or weakened assertions.

### Round 1 Resolution Verification
1. **`deliveredDecorationRevision` branch coverage without `ports.invalidate()`** — Resolved: Subcase 2 (`packages/plugin-renderer/tests/index.test.ts:L2016-L2028`) triggers reentrant `layer.update(...)` inside recovery `updateDocument(reset)` and asserts rev 3 is delivered exactly once before a single subscriber notification; Subcase 3 (`L2030-L2042`) triggers reentrant `layer.update(...)` inside recovery `updateDecorations` and asserts rev 3 then rev 4 deliver in order before subscriber notification.
2. **Dead `flushDecorationNotifications()` in `setup()`** — Resolved: Removed in commit `5da3cc71` (`packages/plugin-renderer/src/renderer-plugin.ts:L495-L503`).
3. **Unchanged decoration non-notification assertion in Test 2 subtest 2** — Resolved: `expect(notifiedRevisions).toEqual([])` added at `L2142`.

### Standards & ADR Compliance
Conforms to `AGENTS.md`, `CONTEXT.md` terminology, ADR-0028, ADR-0044, ADR-0123, and Fowler smell baseline. All changes are O(1) with bounded queue cleanup.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Round 2 Independent Spec + PR-Risk Review (Issue #412)

- **Reviewed revision:** `655a38f45e10ef712a43b27cd86a4110e0d58aca..5da3cc71f0ef7e68cff6e77469afd26b50fadbca`
- **Verdict:** `PASSED`
- **Risk:** `medium` (route: `quick-human`)

### Acceptance Criteria Checklist
- **AC1 (Drain reentrant recovery updates & order decoration notifications):** SATISFIED. `drainUpdates` catches `deliverNextUpdate()` faults inside `while (!isClosing() && !syncFailure)` so reentrant Kernel, Session, Port, and Decoration updates drain before `draining = false` and `flushDecorationNotifications()`. `deliveredDecorationRevision` prevents duplicate delivery while still delivering updates emitted inside `updateDecorations`. Terminal `SYNC_FAILED` clears `pendingUpdates` and suppresses subscriber notifications.
- **AC2 (Subsume `faultReporter` mutations before reset):** SATISFIED. `recoverFromSyncError` clears `pendingUpdates.length = 0` after `reportSyncFault(error)` immediately before `resetToCurrentState(true)`, subsuming synchronous `faultReporter` mutations without backwards replay.
- **AC3 (Drain `setup()` initial reset reentrant updates):** SATISFIED. `setup()` wraps initial `resetToCurrentState()` with `draining = true` / `finally { draining = false }` and drains queued updates via `drainUpdates()` before returning `service`.
- **AC4 (Regression tests & verification):** SATISFIED (pending managed full `bun run check`). Three regression tests cover all scenarios without weakening existing assertions; 37/37 package tests, package typecheck, 660/660 downstream consumer tests, and exact Issue #412 reproduction scripts pass.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
