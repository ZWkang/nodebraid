# Verification report

Run: issue-428-r1 · ZWkang/nodebraid · issue #428

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Published head: `ce614d777221cc4c2a56246fc0da811a5de91563`
- Reviewed local head: `ce614d777221cc4c2a56246fc0da811a5de91563`
- Tree: `fdbba58c485bee40778055a998788816e0293b2b`
- Complete binary patch SHA-256: `b1c6984f27aaea31dfbf27fe78616f6780d28e2c19509615f11bce93e57e110f`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public runtime implementation in packages/plugin-kernel/src/ (medium path floor) affecting commit-dispatch filtering and runtime observer validation used by history, session, renderer, interaction, and validation plugins. Public TypeScript contracts and valid caller behavior remain compatible.
- spec: medium — Modifies public framework runtime code in packages/plugin-kernel/src/kernel-plugin.ts (medium path floor) affecting commit-observer dispatch semantics during reentrant transactions and adding eager TypeError boundary validation for non-function observers. All connected workspace callers pass function callbacks and expect only future commits.
- packages/plugin-kernel/src/kernel-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public runtime implementation in packages/plugin-kernel/src/ (medium path floor) affecting commit-dispatch filtering and runtime observer validation used by history, session, renderer, interaction, and validation plugins. Public TypeScript contracts and valid caller behavior remain compatible.

Evidence: Read-only inspection of commit ce614d7 (tree fdbba58c), kernel-plugin.ts, contracts.ts, kernel-plugin-error.ts, packages/kernel/src/canvas-kernel.ts monotonic revision guarantees, all five observeCommits callers in packages/*/src/, and two new public-seam tests in packages/plugin-kernel/tests/index.test.ts.

Rollback: Revert commit ce614d777221cc4c2a56246fc0da811a5de91563. The change is purely in-memory runtime logic with no persisted state, schema, or external migration impact.

### spec risk: medium

Impact and reasoning: Modifies public framework runtime code in packages/plugin-kernel/src/kernel-plugin.ts (medium path floor) affecting commit-observer dispatch semantics during reentrant transactions and adding eager TypeError boundary validation for non-function observers. All connected workspace callers pass function callbacks and expect only future commits.

Evidence: Inspected full diff 655a38f45e10ef712a43b27cd86a4110e0d58aca...ce614d777221cc4c2a56246fc0da811a5de91563 (tree fdbba58c485bee40778055a998788816e0293b2b), full kernel-plugin.ts, contracts.ts, tests/index.test.ts, and all observeCommits callers; executed `bun test packages/plugin-kernel/tests/index.test.ts` (11 pass, 0 fail).

Rollback: Revert single commit ce614d777221cc4c2a56246fc0da811a5de91563 cleanly with git revert; no persisted data, migrations, or destructive side effects are involved.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #428: prevent observeCommits() from delivering historical commits after reentrant transact and validate observer in @nodebraid/plugin-kernel.

### fix-observe-commits-and-validation

Red/green tests prove ObserverSubscription records sinceRevision to skip historical queued commits after reentrant transact while delivering subsequent commits in the same wave, and observeCommits throws TypeError for non-function observers after assertActive().

Dependencies: none

### review-and-verify

Targeted checks pass, independent Standards+Ponytail and Spec+pr-risk reviews both pass on the committed patch, and agents:run verify completes with exitCode 0.

Dependencies: fix-observe-commits-and-validation

### publish-pr-and-evidence

Branch pushed and recorded via agents:run publication, non-draft [local-agent] PR opened against main with Refs #428, preview + review report published to pr-evidence, and publication-receipt.json verified by readback.

Dependencies: review-and-verify

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

**What this change does:** `observeCommits` in `@nodebraid/plugin-kernel` now records the kernel's current revision (`sinceRevision`) on each subscription and skips queued commits with `revision <= sinceRevision` during `dispatch`. It also rejects non-function observers synchronously with a `TypeError` after the `SERVICE_DISPOSED` check, and adds two behavioral tests covering both guards.

**Hard violations / bugs / caller breakage:** None.
- Root cause & monotonicity: Verified `packages/kernel/src/canvas-kernel.ts` (`incrementRevision`): every net-changing `transact` strictly increments `revision` by 1 within a fresh revision-zero activation, and `view` updates only after the transaction callback succeeds. Capturing `sinceRevision: kernel.read().snapshot.revision` prevents replaying already-committed queued commits while still delivering later commits in the same dispatch wave.
- Connected callers: Inspected all five `observeCommits` consumers in `packages/*/src/` (`plugin-history`, `plugin-session`, `plugin-renderer`, `plugin-interaction`, `plugin-validation`). All pass functions and treat `read()` + `observeCommits()` as a forward-only pair.
- Boundary & error discipline: Eager `typeof observer !== 'function'` validation sits at the public entry point after `assertActive()`, keeping `SERVICE_DISPOSED` precedence and avoiding deferred diagnostic faults (ADR-0028).
- Tests & lean check: Both new tests exercise the public `KernelService` seam with ~9 net lines in `src`.

**Baseline smells (judgement calls):** None.
**Looks good. Ship.**

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

**Spec Review Report (Issue #428, Head `ce614d777221cc4c2a56246fc0da811a5de91563`, Tree `fdbba58c485bee40778055a998788816e0293b2b`)**

- **(a) Missing or partial requirements:** None in implementation or tests.
  - AC 1 (`ObserverSubscription` records `sinceRevision = kernel.read().snapshot.revision` and `dispatch()` skips `queuedCommit.changeSet.revision <= subscription.sinceRevision` while delivering commits created after `observeCommits()` during the same wave): Implemented in `kernel-plugin.ts` lines 15, 45, and 83.
  - AC 2 (After `assertActive()`, `observeCommits(observer)` throws `TypeError` when `typeof observer !== 'function'`): Implemented in `kernel-plugin.ts` lines 77-80.
  - AC 3 (Regression tests cover reentrant commit-then-subscribe, subscribe-then-reentrant-commit, and invalid observer inputs): Covered in `tests/index.test.ts` lines 403-498; 11/11 tests pass locally, full `bun run check` runs in `agents:run verify`.
- **(b) Scope creep:** None.
- **(c) Wrongly implemented requirements:** None.

## Behavior evidence

### plugin-kernel-observe-commits-red

red — passed; exit 1; expected exit 1.

Before fixing, lateObserver registered after a reentrant transact received historical revision 2 ([2, 3] instead of [3]), and observeCommits(null) did not throw TypeError.

Command: `bun test packages/plugin-kernel/tests/index.test.ts`

[Original command output](logs/behavior-1.log)

### plugin-kernel-observe-commits-green

green — passed; exit 0; expected exit 0.

After fixing, all 11 @nodebraid/plugin-kernel tests pass: reentrant commit-then-subscribe skips historical rev 2 while receiving rev 3/4, subscribe-then-reentrant-commit receives rev 2/3/4, and non-function observers throw TypeError after SERVICE_DISPOSED.

Command: `bun test packages/plugin-kernel/tests/index.test.ts`

[Original command output](logs/behavior-2.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
