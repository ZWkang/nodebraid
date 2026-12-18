# Verification report

Run: issue-320-r2-20261218 · ZWkang/nodebraid · issue #320

## Reviewed and published source

- Review base: `192c5c85979d10d313048ac7d7791d838c16ba49`
- Independently prepared append parent: `192c5c85979d10d313048ac7d7791d838c16ba49`
- Published head: `78bb6a40e256c5752ef6829b9f3302767914d1c1`
- Reviewed local head: `78bb6a40e256c5752ef6829b9f3302767914d1c1`
- Tree: `44b244e24c89c650fe006e4736cfb28c4836601e`
- Complete binary patch SHA-256: `8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework Runtime plugin lifecycle and resource-ownership code in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (which carries a minimum medium path floor under pr-risk). Changes affect context.signal abort closing, subscriber dispatch termination, queued reentrant viewport transition settlement, final-frame cleanup error isolation, and large-coordinate interpolation, without breaking public types/contracts, altering permissions/credentials, or touching build/validation/agent policy files.
- spec: medium — Modifies public framework Runtime lifecycle, context.signal abort closing, subscriber notification reentrancy, viewport transition cleanup error isolation, and coordinate interpolation in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (matching both the packages/*/src/ medium floor and medium behavioral scope for Runtime lifecycle and resource ownership). No public contract breaks, destructive state changes, or workflow/build/policy changes are present, and all existing tests remain untouched.
- packages/plugin-session/src/session-plugin.ts: minimum medium risk.
- packages/plugin-session/src/viewport-transition.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework Runtime plugin lifecycle and resource-ownership code in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (which carries a minimum medium path floor under pr-risk). Changes affect context.signal abort closing, subscriber dispatch termination, queued reentrant viewport transition settlement, final-frame cleanup error isolation, and large-coordinate interpolation, without breaking public types/contracts, altering permissions/credentials, or touching build/validation/agent policy files.

Evidence: Verified base 192c5c85979d10d313048ac7d7791d838c16ba49, head 78bb6a40e256c5752ef6829b9f3302767914d1c1, tree 44b244e24c89c650fe006e4736cfb28c4836601e, and canonical binary patch SHA-256 8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95 across packages/plugin-session/src/session-plugin.ts, packages/plugin-session/src/viewport-transition.ts, and packages/plugin-session/tests/lifecycle-hardening.test.ts. Inspected connected callers in packages/plugin-renderer/src/renderer-plugin.ts (post-PR #336), packages/plugin-interaction/src/, packages/plugin-clipboard/src/, packages/plugin-duplicate-selection/src/, and packages/adapter-react/src/. Observed passing read-only checks at head: bun test across packages/plugin-session/tests/ (64 pass), packages/plugin-interaction/tests/ (496 pass), and packages/plugin-renderer/tests/ (29 pass) totaling 589 pass / 0 fail; oxlint (0 warnings, 0 errors); prettier --check (pass); @nodebraid/plugin-session typecheck:self (pass); git diff --check (pass). Full bun run check and browser suites were not run in this read-only review.

Rollback: Straightforward single-commit git revert of 78bb6a40e256c5752ef6829b9f3302767914d1c1 onto 192c5c85979d10d313048ac7d7791d838c16ba49 cleanly restores packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts and removes packages/plugin-session/tests/lifecycle-hardening.test.ts, with no persisted state, schema, or cross-package breaking migration effects.

### spec risk: medium

Impact and reasoning: Modifies public framework Runtime lifecycle, context.signal abort closing, subscriber notification reentrancy, viewport transition cleanup error isolation, and coordinate interpolation in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (matching both the packages/*/src/ medium floor and medium behavioral scope for Runtime lifecycle and resource ownership). No public contract breaks, destructive state changes, or workflow/build/policy changes are present, and all existing tests remain untouched.

Evidence: Verified commit 78bb6a40e256c5752ef6829b9f3302767914d1c1 (tree 44b244e24c89c650fe006e4736cfb28c4836601e, canonical binary patch SHA-256 8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95) against base 192c5c85979d10d313048ac7d7791d838c16ba49 across packages/plugin-session/src/session-plugin.ts, packages/plugin-session/src/viewport-transition.ts, and packages/plugin-session/tests/lifecycle-hardening.test.ts, plus connected callers in plugin-interaction, plugin-renderer, and adapter-react. Executed read-only bun test packages/plugin-session/tests/ packages/plugin-interaction/tests/ at HEAD: 560 pass, 0 fail (5154 expect() calls across 31 files, 1.67s). Full bun run check remains to be verified by managed agents:run verify.

Rollback: Revert commit 78bb6a40e256c5752ef6829b9f3302767914d1c1 (standard git revert on the two packages/plugin-session/src/ files and deletion of the added regression test file packages/plugin-session/tests/lifecycle-hardening.test.ts). Rollback is self-contained with no persistent data, schema, or irreversible side effects; reverting restores the prior plugin-session behavior and re-exposes Issue #320 defects S-1 through S-4.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #320: harden plugin-session subscriber/abort disposal reentrancy, transition completion cleanup, and extreme-coordinate interpolation (rebased onto main after PR #336)

### harden-plugin-session-lifecycle-and-interpolation

Harden subscribe identity/BFS notification and context.signal abort disposal in plugin-session, clean up transition state on final-frame completion, prevent extreme-coordinate float overflow in viewport interpolation, and pass full plugin-session + plugin-interaction + bun run check verification.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

# Standards Code Review — Issue #320 (`@nodebraid/plugin-session`, R4)

- **Axis**: Standards (`ponytail-review` + repo standards + `pr-risk`)
- **Verdict**: `passed`

## Verified Revision Identity

- **Base (`HEAD^` / `merge-base` / `origin/main` post-PR #336)**: `192c5c85979d10d313048ac7d7791d838c16ba49`
- **Head**: `78bb6a40e256c5752ef6829b9f3302767914d1c1`
- **Tree**: `44b244e24c89c650fe006e4736cfb28c4836601e`
- **Canonical Binary Patch SHA-256**: `8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95`
- **Working Tree**: clean (`git status --porcelain=v1` empty; `git diff --check` clean)
- **Changed Files**:
  - `packages/plugin-session/src/session-plugin.ts`
  - `packages/plugin-session/src/viewport-transition.ts`
  - `packages/plugin-session/tests/lifecycle-hardening.test.ts`

## Ponytail Review & Repo Standards Summary

**What this change does:** Hardens `@nodebraid/plugin-session` activation disposal, subscriber iteration, viewport transition final-frame/mid-frame cleanup, and large-coordinate viewport interpolation. On `context.signal` abort, the Session immediately closes (`isClosed()` / `close()`), stops notifying unsubscribed or post-disposal downstream subscribers during `enqueueTransition`, discards queued reentrant `transitionViewport` calls cleanly (`pendingDiscards`), routes mid-frame/pre-start disposal through `cancelForDispose()`, isolates final-frame `cleanup()` throws/disposal from frame callbacks, and avoids intermediate `(target - start)` floating-point overflow via `interpolateNumber`.

**Looks good. Ship.**

### Findings by Severity

- **Must fix**: None.
- **Should fix**: None.
- **Nice to have**: None.

### Key Standards & Connected-Caller Checks Verified

- **Expected load & scale**: Single-process in-memory Canvas Runtime (high-frequency pointer/wheel/animation frames and concurrent plugin teardown). No per-frame unbounded growth: `pendingDiscards` entries delete on dequeue and clear on `close()`; `context.signal` abort listener uses `{ once: true }` and is removed in `context.own`.
- **Rebased interaction with post-PR #336 (`192c5c85`) & connected callers**:
  - `packages/plugin-renderer/src/renderer-plugin.ts` (PR #336) guards inbound sync/dispatch with `isClosing()` (`disposed || context.signal.aborted`) and only calls its idempotent `stopSession()` closure during `context.own`, never calling `session.getSnapshot()` or mutators during teardown.
  - `packages/plugin-interaction/src/` (`interaction-runtime.ts`, `select-mode.ts`, `tool-host.ts`), `packages/plugin-clipboard/src/`, `packages/plugin-duplicate-selection/src/`, and `packages/adapter-react/src/` do not call `SessionService` read/write methods during teardown—only idempotent `unsubscribe()` closures, which remain safe no-ops after `close()`.
  - Keeping `cancelActiveTransition()` inside `context.own` (rather than inside the `context.signal` abort listener) preserves ADR-0004 reverse teardown order and ensures throwing `cancelFrame` callbacks continue to aggregate into `host.dispose()` `AggregateError` (preserving `packages/plugin-session/tests/viewport-transition.test.ts`).
- **ADR & principle compliance**:
  - **ADR-0022 (BFS transition queue)**: `Array.from(subscriptions)` preserves per-round subscriber isolation while checking `isClosed()` and `registration.active` (matching `plugin-kernel` and `runtime-cordis`). Reentrant `durationMs === 0` transitions preserve FIFO BFS order and resolve `true` only when applied (`false` when discarded by disposal).
  - **ADR-0028 & ADR-0029 (diagnostics & error identity)**: External errors (`detachError`, `cancelFailure`) keep their exact identity; dual error + cleanup failures in `fail()` wrap in `AggregateError`; skipping post-disposal subscribers avoids spurious `nodebraid.plugin.session.subscriber.fault` diagnostics.
  - **Boundary discipline & laziness (`principle-boundary-discipline`, `principle-laziness-protocol`, `principle-fix-root-causes`)**: Public `SessionService` / `SessionSnapshot` / `ViewportTransitionOptions` contracts are unchanged; `interpolateNumber` is a 4-line fallback preserving exact direct arithmetic for normal coordinates and still rejecting genuine overflow / non-positive zoom with `SessionError('INVALID_TRANSITION')`.
  - **Behavior-focused tests (`principle-test-behavior-not-implementation`)**: `packages/plugin-session/tests/lifecycle-hardening.test.ts` drives only the public Plugin Host + `SessionService` seam and uses a dependent async cleanup gate (`activateSessionWithDisposeGate`) to prove immediate `cancelForDispose` settlement before `context.own` runs.

## Observed Checks & Verification Boundaries

All read-only checks ran against head `78bb6a40e256c5752ef6829b9f3302767914d1c1` (confirmed `packages/plugin-session/dist/session-plugin.js` matches current `src/session-plugin.ts`, containing 7 `pendingDiscards` occurrences):

- `bun test packages/plugin-session/tests/`: **64 pass, 0 fail** (446 `expect()` calls, 7 files)
- `bun test packages/plugin-interaction/tests/`: **496 pass, 0 fail** (4,708 `expect()` calls, 24 files)
- `bun test packages/plugin-renderer/tests/`: **29 pass, 0 fail** (180 `expect()` calls, 2 files)
- Combined run (`bun test packages/plugin-session/tests/ packages/plugin-interaction/tests/ packages/plugin-renderer/tests/`): **589 pass, 0 fail** (5,334 `expect()` calls, 33 files)
- `bunx oxlint packages/plugin-session/src/session-plugin.ts packages/plugin-session/src/viewport-transition.ts packages/plugin-session/tests/lifecycle-hardening.test.ts`: **0 warnings, 0 errors**
- `bunx prettier --check packages/plugin-session/src/session-plugin.ts packages/plugin-session/src/viewport-transition.ts packages/plugin-session/tests/lifecycle-hardening.test.ts`: **passed**
- `bun run --filter '@nodebraid/plugin-session' typecheck:self`: **passed** (`tsgo --noEmit -p tsconfig.json`, 210 ms)
- `git diff --check 192c5c85979d10d313048ac7d7791d838c16ba49..78bb6a40e256c5752ef6829b9f3302767914d1c1`: **passed** (0 issues)

**Not checked (read-only review scope):** Full `bun run check`, fresh workspace rebuild (`scripts/build-workspaces.ts`), real Chromium browser suites (`test:browser` / `example:check`), and `docs:check`. Managed `agents:run verify` / CI covers the full suite.

## `pr-risk`

```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime plugin lifecycle and resource-ownership code in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (which carries a minimum medium path floor under pr-risk). Changes affect context.signal abort closing, subscriber dispatch termination, queued reentrant viewport transition settlement, final-frame cleanup error isolation, and large-coordinate interpolation, without breaking public types/contracts, altering permissions/credentials, or touching build/validation/agent policy files.",
  "evidence": "Verified base 192c5c85979d10d313048ac7d7791d838c16ba49, head 78bb6a40e256c5752ef6829b9f3302767914d1c1, tree 44b244e24c89c650fe006e4736cfb28c4836601e, and canonical binary patch SHA-256 8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95 across packages/plugin-session/src/session-plugin.ts, packages/plugin-session/src/viewport-transition.ts, and packages/plugin-session/tests/lifecycle-hardening.test.ts. Inspected connected callers in packages/plugin-renderer/src/renderer-plugin.ts (post-PR #336), packages/plugin-interaction/src/, packages/plugin-clipboard/src/, packages/plugin-duplicate-selection/src/, and packages/adapter-react/src/. Observed passing read-only checks at head: bun test across packages/plugin-session/tests/ (64 pass), packages/plugin-interaction/tests/ (496 pass), and packages/plugin-renderer/tests/ (29 pass) totaling 589 pass / 0 fail; oxlint (0 warnings, 0 errors); prettier --check (pass); @nodebraid/plugin-session typecheck:self (pass); git diff --check (pass). Full bun run check and browser suites were not run in this read-only review.",
  "rollback": "Straightforward single-commit git revert of 78bb6a40e256c5752ef6829b9f3302767914d1c1 onto 192c5c85979d10d313048ac7d7791d838c16ba49 cleanly restores packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts and removes packages/plugin-session/tests/lifecycle-hardening.test.ts, with no persisted state, schema, or cross-package breaking migration effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Code Review — Issue #320 (`@nodebraid/plugin-session`, R4)

- **Axis**: Spec (`code-review` Spec axis + independent `pr-risk`)
- **Verdict**: `passed`
- **Issue Spec**: `ZWkang/nodebraid#320` (archived `current.md`, digest `0722bfdd1480ce653d52fb61d46f4beb14583d861310eabe544a27560ae4f3ce`; no issue comments recorded at archive time)

### Revision Identity (Verified)
- **Base / Merge-base**: `192c5c85979d10d313048ac7d7791d838c16ba49`
- **Head**: `78bb6a40e256c5752ef6829b9f3302767914d1c1` (`fix(plugin-session): harden subscriber/abort disposal, final-frame cleanup, and interpolation`)
- **Tree**: `44b244e24c89c650fe006e4736cfb28c4836601e`
- **Canonical Binary Patch SHA-256**: `8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95` (exact match via canonical `patchDiffArgs` git flags)
- **Working Tree**: clean (`git status --short --untracked-files=all` empty; `git diff --check` clean)
- **Changed Files**:
  - `M packages/plugin-session/src/session-plugin.ts`
  - `M packages/plugin-session/src/viewport-transition.ts`
  - `A packages/plugin-session/tests/lifecycle-hardening.test.ts`
- **Existing Tests Integrity**: Zero existing test files were modified or weakened.

### Acceptance Criteria Verification
- **AC 1** (`enqueueTransition` checks active flag & disposal/abort state before invoking each listener): **Passed**
  - `session-plugin.ts:64-91` guards `enqueueTransition` entry (`if (isClosed()) return;`), loop iteration (`if (isClosed()) break;`), post-transition snapshot assignment (`if (!nextSnapshot || isClosed()) continue;`), and per-listener dispatch over `Array.from(subscriptions)` with `if (isClosed()) break;` and `if (!registration.active) continue;`.
  - Covered by `lifecycle-hardening.test.ts:25-58` (exact S-1 repro for mid-notification unsubscribe + mid-notification `host.dispose()` with zero downstream calls and zero diagnostic faults).
- **AC 2** (`sessionPlugin` closes synchronously on `context.signal` abort incl. already-aborted signals; `setViewport()`/`transitionViewport()` guard disposal during `cancelActiveTransition()`; `ActiveViewportTransition.start()` settles `completion` cleanly on disposal before start): **Passed**
  - `session-plugin.ts:44-53, 263-285` introduces `isClosed = () => disposed || context.signal.aborted` and `close()` (marking `disposed = true`, deactivating/clearing `subscriptions`, clearing `transitions`, and draining `pendingDiscards`), handles already-aborted `context.signal`, binds `{ once: true }` `'abort'` listener, and detaches it in `context.own` while retaining `cancelActiveTransition()` error aggregation during disposal.
  - `setViewport()` (`session-plugin.ts:191-201`) gates fallback publication in `catch` with `if (!isClosed())` and calls `assertActive()` after `cancelActiveTransition()`.
  - `transitionViewport()` (`session-plugin.ts:202-261`) re-checks `assertActive()` after `captureTransitionOptions()`, `cancelActiveTransition()`, and `resolvedOptions.signal?.aborted`, and tracks reentrant `durationMs === 0` and `durationMs > 0` transitions in `pendingDiscards` so disposal mid-queue settles cleanly to `false` without publishing or hanging.
  - `viewport-transition.ts:179-188, 191-207, 235-239, 255-259, 289-294, 324-328` routes disposal checks in `start()` and `runFrame()` through `cancelForDispose()`, guaranteeing `completion` always settles cleanly without hanging or scheduling further frames.
  - Covered by `lifecycle-hardening.test.ts:60-448` (exact S-2 repro, `setViewport`/`transitionViewport` animated & immediate guards, reentrant BFS & mid-queue disposal, post-validation `signal.aborted` getter disposal, and gated-disposal `cancelForDispose` before `context.own` runs).
- **AC 3** (Final-frame `rawProgress >= 1` cleanup failures do not falsely resolve `true` without publishing `target` or leak uncaught errors out of frame callback): **Passed**
  - `viewport-transition.ts:209-226` catches `cleanup()` errors into `rejectCompletion(error)` and returns before `publishViewport(target)`, checks `if (isDisposed()) { resolveCompletion(false); return; }` when cleanup disposes the activation, and only publishes `target` + resolves `true` when cleanup succeeds while active.
  - `fail()` (`viewport-transition.ts:168-177`) and `start()`'s equal-viewport early completion (`viewport-transition.ts:300-309`) consistently isolate `cleanup()` failures (using `AggregateError([error, cleanupError], ...)` in `fail()`, aligned with ADR-0029).
  - Covered by `lifecycle-hardening.test.ts:450-527` (exact S-3 repro for throwing `removeEventListener` at `rawProgress >= 1`, plus cleanup-triggered disposal resolving `false` with zero notifications).
- **AC 4** (Viewport interpolation avoids spurious `(target - start)` overflow on large finite endpoints when mathematically finite): **Passed**
  - `viewport-transition.ts:245-247, 344-348` adds `interpolateNumber(start, target, eased)`: uses `start + (target - start) * eased` when finite (preserving existing behavior bit-for-bit) and falls back to `start * (1 - eased) + target * eased` on non-finite intermediate overflow. Verified mathematically and via probe across `[-1e308, 1e308]` and `[-Number.MAX_VALUE, Number.MAX_VALUE]` for all `eased ∈ [0, 1]` (yielding exact endpoints at `0`/`1` and `0` at `0.5`) while genuine overflow (`eased = 2`) still yields `±Infinity` and rejects with `SessionError('INVALID_TRANSITION')`.
  - Covered by `lifecycle-hardening.test.ts:529-574` (exact S-4 repro + genuine overshoot overflow rejection).
- **AC 5** (Regression tests in `packages/plugin-session/tests/` cover all four defects, and full `bun run check` passes): **Passed (with verification boundary noted)**
  - All four defects and reproductions S-1 through S-4 have dedicated regression tests in `packages/plugin-session/tests/lifecycle-hardening.test.ts`.
  - Read-only test check executed at HEAD (`78bb6a40e256c5752ef6829b9f3302767914d1c1`, with `packages/plugin-session/dist/` matching HEAD): `bun test packages/plugin-session/tests/ packages/plugin-interaction/tests/` -> **560 pass, 0 fail, 5154 expect() calls across 31 files (1.67s)**.
  - Full `bun run check` was not run inside this read-only subagent and remains for managed `agents:run verify`.

### Findings
- **(a) Missing or partial spec requirements**: None.
- **(b) Unrequested behavior / scope creep**: None. Minor supporting hardening in `fail()` (`AggregateError` on simultaneous failure + cleanup error) and reentrant `durationMs === 0` `pendingDiscards` settlement directly uphold ACs 2–3 and ADR-0022/ADR-0029 without expanding public surface area.
- **(c) Apparently wrong implementations**: None.

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime lifecycle, context.signal abort closing, subscriber notification reentrancy, viewport transition cleanup error isolation, and coordinate interpolation in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (matching both the packages/*/src/ medium floor and medium behavioral scope for Runtime lifecycle and resource ownership). No public contract breaks, destructive state changes, or workflow/build/policy changes are present, and all existing tests remain untouched.",
  "evidence": "Verified commit 78bb6a40e256c5752ef6829b9f3302767914d1c1 (tree 44b244e24c89c650fe006e4736cfb28c4836601e, canonical binary patch SHA-256 8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95) against base 192c5c85979d10d313048ac7d7791d838c16ba49 across packages/plugin-session/src/session-plugin.ts, packages/plugin-session/src/viewport-transition.ts, and packages/plugin-session/tests/lifecycle-hardening.test.ts, plus connected callers in plugin-interaction, plugin-renderer, and adapter-react. Executed read-only bun test packages/plugin-session/tests/ packages/plugin-interaction/tests/ at HEAD: 560 pass, 0 fail (5154 expect() calls across 31 files, 1.67s). Full bun run check remains to be verified by managed agents:run verify.",
  "rollback": "Revert commit 78bb6a40e256c5752ef6829b9f3302767914d1c1 (standard git revert on the two packages/plugin-session/src/ files and deletion of the added regression test file packages/plugin-session/tests/lifecycle-hardening.test.ts). Rollback is self-contained with no persistent data, schema, or irreversible side effects; reverting restores the prior plugin-session behavior and re-exposes Issue #320 defects S-1 through S-4."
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
