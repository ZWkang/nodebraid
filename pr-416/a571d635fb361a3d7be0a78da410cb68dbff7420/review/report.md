# Verification report

Run: issue-411-r2-20261221 · ZWkang/nodebraid · issue #411

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `bbecc15f8c7b9fddfda45c6419c9fb40e2685379`
- Published head: `a571d635fb361a3d7be0a78da410cb68dbff7420`
- Reviewed local head: `a571d635fb361a3d7be0a78da410cb68dbff7420`
- Tree: `6605ac401d01e0fee6376d90a148df506c874691`
- Complete binary patch SHA-256: `c99cbe6a9fb972d7669d2789740aca763c99cc7e6693185419b4ee537fb97388`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework Runtime implementation under packages/plugin-session/src/ (minimum medium path floor per pr-risk) affecting Session viewport transition lifecycle, reentrant supersession ordering, AbortSignal and frame-cancel resource ownership, array-input boundary validation, and extreme-coordinate interpolation. Public API signatures, SessionSnapshot shape, SessionError codes, and diagnostic events remain backward compatible; no high-risk paths, permissions, credentials, destructive state, or policy/build files are touched.
- spec: medium — Modifies public framework implementation under packages/plugin-session/src/ (minimum medium path floor) and changes async Viewport transition lifecycle, reentrant supersession tracking (viewportMutationSeq, deferredCancelDepth), breadth-first queue error isolation, interpolation scaling, and input boundary validation consumed by downstream Canvas packages. Changes are backward-compatible defect fixes restoring ADR-0017, ADR-0022, and ADR-0112 guarantees without changing exported TypeScript contracts, permissions, persistence, or build/workflow policy.
- packages/plugin-session/src/session-config.ts: minimum medium risk.
- packages/plugin-session/src/session-plugin.ts: minimum medium risk.
- packages/plugin-session/src/viewport-transition.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework Runtime implementation under packages/plugin-session/src/ (minimum medium path floor per pr-risk) affecting Session viewport transition lifecycle, reentrant supersession ordering, AbortSignal and frame-cancel resource ownership, array-input boundary validation, and extreme-coordinate interpolation. Public API signatures, SessionSnapshot shape, SessionError codes, and diagnostic events remain backward compatible; no high-risk paths, permissions, credentials, destructive state, or policy/build files are touched.

Evidence: Verified clean working tree, exact HEAD (a571d635fb361a3d7be0a78da410cb68dbff7420), tree (6605ac401d01e0fee6376d90a148df506c874691), and git diff --check across all 3 commits (a91e77b8, bbecc15f, a571d635) and all 5 changed files plus connected contracts and tests. Confirmed both Round 2 Must-Fix findings are completely resolved with dedicated regression tests and single-read checks. Full bun run check is executed by managed agents:run verify.

Rollback: Revert the PR merge commit (or commits a571d635, bbecc15f, a91e77b8) cleanly with git revert. All changes are self-contained in @nodebraid/plugin-session internal implementation and tests with no persistent data format, schema, dependency, or external side-effect migrations.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/plugin-session/src/ (minimum medium path floor) and changes async Viewport transition lifecycle, reentrant supersession tracking (viewportMutationSeq, deferredCancelDepth), breadth-first queue error isolation, interpolation scaling, and input boundary validation consumed by downstream Canvas packages. Changes are backward-compatible defect fixes restoring ADR-0017, ADR-0022, and ADR-0112 guarantees without changing exported TypeScript contracts, permissions, persistence, or build/workflow policy.

Evidence: Verified cumulative diff at head a571d635fb361a3d7be0a78da410cb68dbff7420 (tree 6605ac401d01e0fee6376d90a148df506c874691, clean worktree, git diff --check exit 0). Executed all 6 Issue #411 reproduction scenarios (1A, 1B, 1C, 2, 3A, 3B) against the built head package. Read-only tests passed: 134/134 in plugin-session + boundary-reads, 972/972 across 72 consumer files, plus tsgo --noEmit. Full bun run check remains executed by managed agents:run verify.

Rollback: Pure in-memory TypeScript logic and test changes confined to @nodebraid/plugin-session and tests/boundary-reads.test.ts with no schema, persisted format, dependency, or public type changes. Reverting commits a91e77b8..a571d635 cleanly restores prior behavior with zero destructive side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #411: fix(plugin-session): harden transition queue/cancel reentrancy, overshoot interpolation overflow, and array/signal boundary validation

### harden-transition-reentrancy-and-interpolation

Guard scheduleNextFrame cancel() throws and durationMs:0 queued signal.aborted checks so enqueueTransition never drops Kernel reconciliations or hangs queued promises; prevent final-frame cleanup reentrant setViewport/transitionViewport snap-back; quarter-scale interpolateNumber to avoid spurious overshoot/anticipation overflow.

Dependencies: none

### harden-session-boundary-validation-and-tests

Reject Array inputs in Viewport/Selection mutators and isAbortSignalLike, capture signal addEventListener/removeEventListener once at the transitionViewport boundary, cover boundary-reads.test.ts and plugin-session unit tests, and pass affected + full checks.

Dependencies: harden-transition-reentrancy-and-interpolation

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Round 3 Independent Standards + Ponytail + PR-Risk Review (Issue #411)

- **Reviewed revision:** `655a38f45e10ef712a43b27cd86a4110e0d58aca..a571d635fb361a3d7be0a78da410cb68dbff7420`
- **Verdict:** `PASSED`
- **Risk:** `medium` (route: `quick-human`)

### Summary
Zero Must-Fix and zero Should-Fix findings (2 minor non-blocking Nice-to-Have test hygiene notes). Both Round 2 Must-Fix defects are fully resolved with no remaining reentrancy, listener/timer leak, promise settlement, boundary-read, or standards issues.

### Round 2 Must-Fix Verification
1. **Reentrant supersession during `cancelActiveTransition()` and post-cancel `signal.aborted` reads (`packages/plugin-session/src/session-plugin.ts:L206-L230`)** — Resolved: both `setViewport` and `transitionViewport` capture `const mutationSeq = ++viewportMutationSeq` before `cancelActiveTransition()` and guard subsequent publishing/assignment with `viewportMutationSeq === mutationSeq`. Covered by regression tests 5a, 5b, 5c.
2. **Post-`addEventListener` `signal.aborted` supersession/disposal guard before `options.now()` (`packages/plugin-session/src/viewport-transition.ts:L408-L421`)** — Resolved: checks `!active` and `isDisposed()` before `readClock(options.now)`. Covered by regression test 6.

### Verified Checks
- Promise settlement & resource ownership (`deferredCancelDepth`/`deferredCancel`, `settleResolve`/`settleReject`), final-frame `seqBeforeCleanup`, BFS queue isolation in `enqueueTransition`, exact `0.25`/`4` quarter-scaled `interpolateNumber`, shared internal `isPlainRecord`, and single-read `captureAbortSignal` + `tests/boundary-reads.test.ts` all conform to `AGENTS.md`, `CONTEXT.md`, and ADRs 0017, 0022, 0112, and 0115.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Round 3 Independent Spec + PR-Risk Review (Issue #411)

- **Reviewed revision:** `655a38f45e10ef712a43b27cd86a4110e0d58aca..a571d635fb361a3d7be0a78da410cb68dbff7420`
- **Verdict:** `PASSED`
- **Risk:** `medium` (route: `quick-human`)

### Acceptance Criteria Checklist
- **AC 1 (Guard `scheduleNextFrame` `cancel()` and isolate `enqueueTransition` errors):** MET. `scheduleNextFrame` and `addEventListener` use `deferredCancelDepth`/`deferredCancel` + `try/catch`; `enqueueTransition` isolates queued transition errors while draining all remaining items including Kernel reconciliations and `pendingDiscards` cleanup. Repro `1A` verified.
- **AC 2 (Re-check `signal.aborted` inside queued `durationMs === 0` closure):** MET. Re-reads `signal.target.aborted` inside `try/catch` at drain time and resolves `false` without mutating viewport if aborted or closed. Repro `1B` verified.
- **AC 3 (Track supersession across final-frame `cleanup()` without snap-back):** MET. Monotonic `viewportMutationSeq` guards final-frame `cleanup()`, `cancelActiveTransition()`, and post-cancel `signal.aborted` reads; post-`addEventListener` check guards `!active`/`isDisposed()` before `options.now()`. Repro `1C` verified.
- **AC 4 (Scale-guard `interpolateNumber` for finite overshoot/anticipation):** MET. Exact power-of-two `0.25`/`4` scaling fallback prevents spurious intermediate overflow while preserving `INVALID_TRANSITION` rejection on genuine overflow. Repro `2` verified.
- **AC 5 (Reject `Array` instances and single-read capture of `AbortSignal` listeners):** MET. Shared internal `isPlainRecord` rejects arrays across Viewport/Selection/signal boundaries with `EXPECTED_OBJECT` (`receivedType: 'array'`); `captureAbortSignal` reads `addEventListener`/`removeEventListener` once and invokes via `Reflect.apply`; covered in `tests/boundary-reads.test.ts`. Repros `3A` & `3B` verified.
- **AC 6 (Deterministic unit tests and verification):** MET (within read-only review scope; full `bun run check` gated on managed `agents:run verify`). 134/134 (`plugin-session` + `boundary-reads`), 972/972 across 72 consumer test files, and `tsgo --noEmit` pass.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
