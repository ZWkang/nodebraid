# Verification report

Run: issue-398-r1-20261221 · ZWkang/nodebraid · issue #398

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `69bb32ee05770dbeb00adc509aeb9bab90dae9a1`
- Reviewed local head: `45b60802d2127f54cd1e0611815789376ea5d02c`
- Tree: `ccebbd3e2b46ef49014f1d700fce5355cd3f3a03`
- Complete binary patch SHA-256: `c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies Runtime lifecycle cancellation behavior inside public framework source packages/preset-basic/src/preset-basic-plugin.ts (which carries a mandatory medium path floor under pr-risk). Although the production change is a single argument forwarding context.signal to child installation.whenActive(context.signal) with no public API signature change, it governs activation cancellation, reverse child teardown, and async renderer ownership across Composition and Host disposal.
- spec: medium — Modifies public framework Runtime lifecycle cancellation behavior in packages/preset-basic/src/preset-basic-plugin.ts (re-exported by @nodebraid/core), which also carries a mandatory medium path floor under packages/*/src/. The 1-line change alters asynchronous setup unwinding and child teardown timing during composition/host disposal, though impact is localized to cooperative cancellation of pending child readiness waits with no public API breaking change, permission/security boundary change, or destructive state effect.
- packages/preset-basic/src/preset-basic-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies Runtime lifecycle cancellation behavior inside public framework source packages/preset-basic/src/preset-basic-plugin.ts (which carries a mandatory medium path floor under pr-risk). Although the production change is a single argument forwarding context.signal to child installation.whenActive(context.signal) with no public API signature change, it governs activation cancellation, reverse child teardown, and async renderer ownership across Composition and Host disposal.

Evidence: Verified clean diff from 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b to 45b60802d2127f54cd1e0611815789376ea5d02c (tree ccebbd3e2b46ef49014f1d700fce5355cd3f3a03, patch SHA-256 c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f) and connected runtime-cordis/plugin-renderer cancellation code. Executed targeted read-only checks at head: bun test packages/preset-basic/tests (121 pass, 0 fail across 11 files, including 3 new cancellation regression tests), bun run --filter '@nodebraid/preset-basic' typecheck:self (pass), oxlint (0 warnings, 0 errors), prettier --check (pass), and git diff --check (clean). Full monorepo bun run check and browser suites were not run in this read-only review.

Rollback: Revert commits 45b60802d2127f54cd1e0611815789376ea5d02c and fb3350cfcbe2461b136b001052eb891581d1bd45 (or revert the merge commit) to restore installation.whenActive() without context.signal and remove the added cancellation tests. The change has no schema, storage, build, or irreversible state side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework Runtime lifecycle cancellation behavior in packages/preset-basic/src/preset-basic-plugin.ts (re-exported by @nodebraid/core), which also carries a mandatory medium path floor under packages/*/src/. The 1-line change alters asynchronous setup unwinding and child teardown timing during composition/host disposal, though impact is localized to cooperative cancellation of pending child readiness waits with no public API breaking change, permission/security boundary change, or destructive state effect.

Evidence: Verified exact diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..45b60802d2127f54cd1e0611815789376ea5d02c (tree ccebbd3e2b46ef49014f1d700fce5355cd3f3a03, patch sha256 c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f) across packages/preset-basic/src/preset-basic-plugin.ts and packages/preset-basic/tests/lifecycle.test.ts, plus connected Runtime/Renderer lifecycle implementation in packages/runtime-cordis/src/plugin-installation.ts, packages/runtime-cordis/src/plugin-activation.ts, packages/runtime-cordis/src/cordis-plugin-host.ts, and packages/plugin-renderer/src/renderer-plugin.ts. Executed read-only checks at head 45b60802d2127f54cd1e0611815789376ea5d02c: `bun test packages/preset-basic/tests` (121 pass, 0 fail, 792 expect() calls across 11 files) and `bun run --filter '@nodebraid/preset-basic' typecheck:self` (exit 0). Full `bun run check` remains to be executed by `agents:run verify` and CI.

Rollback: Revert commits 45b60802d2127f54cd1e0611815789376ea5d02c and fb3350cfcbe2461b136b001052eb891581d1bd45 (restoring `installation.whenActive()` in packages/preset-basic/src/preset-basic-plugin.ts and removing the 3 cancellation regression tests in packages/preset-basic/tests/lifecycle.test.ts). Purely stateless code revert with no schema, persistence, or migration side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #398: fix(preset-basic): pass context.signal to child whenActive() so composition disposal cancels pending async setup cooperatively

### forward-signal-in-preset-basic

packages/preset-basic/src/preset-basic-plugin.ts passes context.signal to installation.whenActive(context.signal) so composition/host disposal during pending async RendererFactory cancels cooperatively without mounting late renderers or transitioning @nodebraid/preset-basic through failed, while preserving all non-disposal failure paths.

Dependencies: none

### add-preset-basic-cancellation-tests

packages/preset-basic/tests/lifecycle.test.ts adds regression tests covering composition.dispose() and host.dispose() during pending async RendererFactory (late resolve and late reject) and passes targeted and full checks.

Dependencies: forward-signal-in-preset-basic

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Verdict: PASSED

### Reviewed Identity (Verified Clean)
- **Base**: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- **Head**: `45b60802d2127f54cd1e0611815789376ea5d02c` (commits `fb3350cf`, `45b60802`)
- **Tree**: `ccebbd3e2b46ef49014f1d700fce5355cd3f3a03`
- **Patch SHA-256**: `c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f`
- **Changed files**: `packages/preset-basic/src/preset-basic-plugin.ts`, `packages/preset-basic/tests/lifecycle.test.ts`
- **Working tree**: Clean before and after all read-only checks.

---

### Standards + Ponytail Review (Round 2)

**What this change does:** `createBasicCanvasPlugin` in `packages/preset-basic/src/preset-basic-plugin.ts` now forwards `context.signal` to every child `installation.whenActive(context.signal)` call during `setup()`. When a Basic Canvas Composition or its Host is disposed while an asynchronous `RendererFactory` is still pending, the aborted activation signal immediately cancels the child readiness wait and tears down child installations in reverse order so the late-resolving Renderer is disposed without mounting (and late factory rejection transitions the Composition directly to `disposed` without entering `failed`). Three lifecycle regression tests in `packages/preset-basic/tests/lifecycle.test.ts` cover Composition disposal, Host disposal, and late factory rejection.

**Round 1 follow-ups verified in `45b60802`:**
1. **Cleanup deadlock prevention**: All three cancellation tests in `packages/preset-basic/tests/lifecycle.test.ts` (`L233-L240`, `L278-L284`, `L329-L335`) now wrap assertions in `try ... finally` that unblock `renderer?.finishDisposal()` and settle any unsettled `resolveFactory`/`rejectFactory` before `await host.dispose()`, ensuring assertion failures surface directly instead of hanging.
2. **Timer leak prevention**: `waitForInteractionDisposed()` (`packages/preset-basic/tests/lifecycle.test.ts:L363-L377`) now stores the `setTimeout` handle and unconditionally runs `clearTimeout(timer)` in `finally`.

**Findings:**
- **Blocking findings**: None.
- **Non-blocking findings**: None.

**Standards, Principles & Connected-Code Check:**
- **Root cause (`principle-fix-root-causes`)**: Connected-code inspection confirms `packages/runtime-cordis/src/plugin-installation.ts` (`whenActive(signal)` + `activate()` cancellation handling per ADR-0007) and `packages/plugin-renderer/src/renderer-plugin.ts` (`context.own(() => renderer.dispose())` + `context.signal.throwIfAborted()`) already implement the cancellation contract; `packages/preset-basic/src/preset-basic-plugin.ts` is the sole production caller of `context.install()` and was the only missing `context.signal` link.
- **Minimalism (`principle-laziness-protocol`)**: Single-argument production fix with no new abstractions, options, or API changes; all child `whenActive(context.signal)` promises are observed by `Promise.all` (no unhandled rejections on multi-child abort) and listeners are cleaned up by `CordisPluginInstallation` on resolve/reject/abort.
- **Behavioral tests (`principle-test-behavior-not-implementation`)**: Tests drive the public `PluginHost` / `createBasicCanvasPlugin` / diagnostic sink seam and assert observable cancellation, non-mounting (`['factory:start', 'dispose']`), deferred disposal completion, clean `disposed` state, and absence of Composition error diagnostics.
- **Documented standards & Fowler smell baseline**: No violations of `AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`, or ADR-0007/ADR-0066; Conventional Commits are focused and well-scoped; no actionable code smells.

**Looks good. Ship.**

**Read-only verification executed at `45b60802d2127f54cd1e0611815789376ea5d02c`:**
- `bun test packages/preset-basic/tests`: 121 pass, 0 fail (792 expect() calls across 11 files, including all 9 tests in `packages/preset-basic/tests/lifecycle.test.ts`).
- `bun run --filter '@nodebraid/preset-basic' typecheck:self`: passed (`tsgo --noEmit -p tsconfig.json`).
- `bunx oxlint packages/preset-basic/src/preset-basic-plugin.ts packages/preset-basic/tests/lifecycle.test.ts`: 0 warnings, 0 errors.
- `bunx prettier --check packages/preset-basic/src/preset-basic-plugin.ts packages/preset-basic/tests/lifecycle.test.ts`: passed.
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`: passed.
- **Not checked**: Full repository `bun run check` (workspace rebuilds, browser suites, and docs checks), which remains owned by `agents:run verify` / CI.

---

### Independent PR Risk Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies Runtime lifecycle cancellation behavior inside public framework source packages/preset-basic/src/preset-basic-plugin.ts (which carries a mandatory medium path floor under pr-risk). Although the production change is a single argument forwarding context.signal to child installation.whenActive(context.signal) with no public API signature change, it governs activation cancellation, reverse child teardown, and async renderer ownership across Composition and Host disposal.",
  "evidence": "Verified clean diff from 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b to 45b60802d2127f54cd1e0611815789376ea5d02c (tree ccebbd3e2b46ef49014f1d700fce5355cd3f3a03, patch SHA-256 c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f) and connected runtime-cordis/plugin-renderer cancellation code. Executed targeted read-only checks at head: bun test packages/preset-basic/tests (121 pass, 0 fail across 11 files, including 3 new cancellation regression tests), bun run --filter '@nodebraid/preset-basic' typecheck:self (pass), oxlint (0 warnings, 0 errors), prettier --check (pass), and git diff --check (clean). Full monorepo bun run check and browser suites were not run in this read-only review.",
  "rollback": "Revert commits 45b60802d2127f54cd1e0611815789376ea5d02c and fb3350cfcbe2461b136b001052eb891581d1bd45 (or revert the merge commit) to restore installation.whenActive() without context.signal and remove the added cancellation tests. The change has no schema, storage, build, or irreversible state side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Independent Spec + PR Risk Review (Round 2) — Issue #398

### Verdict
**`PASSED`**

### Verified Immutable Review Identity
- **Base**: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches merge-base with `HEAD`)
- **Head**: `45b60802d2127f54cd1e0611815789376ea5d02c` (clean working tree)
- **Tree**: `ccebbd3e2b46ef49014f1d700fce5355cd3f3a03`
- **Binary Patch SHA-256** (`git diff --no-ext-diff --binary --full-index 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`): `c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f`
- **Commits**: `fb3350cfcbe2461b136b001052eb891581d1bd45`, `45b60802d2127f54cd1e0611815789376ea5d02c`
- **Changed Files**: `packages/preset-basic/src/preset-basic-plugin.ts`, `packages/preset-basic/tests/lifecycle.test.ts`

### Spec Assessment Summary
- **Missing or partial requirements**: None in code or regression tests. Note: AC 5's repository-wide `bun run check` gate was not executed by this read-only reviewer and remains to be verified by `agents:run verify` / CI at head `45b60802d2127f54cd1e0611815789376ea5d02c`.
- **Scope creep**: None. Production change is strictly the 1-line `context.signal` forwarding in `packages/preset-basic/src/preset-basic-plugin.ts:57`; test changes in `packages/preset-basic/tests/lifecycle.test.ts` add only the 3 requested cancellation regression tests and their minimal local helpers (`createCancellationTrackerHost`, `RecordingDeferredDisposalRenderer`). Round 2 (`45b60802d2127f54cd1e0611815789376ea5d02c`) properly hardened test `finally` blocks against early-assertion deadlocks and cleared the race timer in `waitForInteractionDisposed()`.
- **Implementation correctness issues**: None. Verified end-to-end across `packages/preset-basic/src/preset-basic-plugin.ts`, `packages/runtime-cordis/src/plugin-installation.ts`, `packages/runtime-cordis/src/plugin-activation.ts`, `packages/runtime-cordis/src/cordis-plugin-host.ts`, and `packages/plugin-renderer/src/renderer-plugin.ts`.

### Requirement-by-Requirement Verification (Issue #398 AC 1–5)

| AC | Spec Requirement | Status | Verification Evidence |
| --- | --- | --- | --- |
| **AC 1** | "`packages/preset-basic/src/preset-basic-plugin.ts` forwards `context.signal` to every child readiness wait: `installation.whenActive(context.signal)`." | **PASS** | `packages/preset-basic/src/preset-basic-plugin.ts:57` updates `Promise.all(installations.map((installation) => installation.whenActive(context.signal)))`, covering all 8 mandatory children plus optional `historyShortcutPlugin`. Repo-wide grep confirms no other `whenActive` calls exist in `packages/*/src/` or `src/`. |
| **AC 2** | "Disposing the composition (`composition.dispose()`) or host (`host.dispose()`) while an asynchronous `RendererFactory` is pending cooperatively cancels `@nodebraid/preset-basic`'s `setup()`, initiates child teardown promptly so `@nodebraid/plugin-renderer` aborts before mounting a late-resolving renderer (`['factory:start', 'dispose']`), and still awaits `renderer.dispose()` before disposal completes." | **PASS** | Aborting `context.signal` in `CordisPluginInstallation.dispose()` synchronously rejects pending child `whenActive(context.signal)` waiters with the abort reason, allowing `@nodebraid/preset-basic` to enter `abortBeforePublish()` and run reverse child teardown immediately (`historyShortcut` -> `history` -> `interaction` -> `renderer`). `@nodebraid/plugin-renderer`'s `context.signal` aborts before the late factory resolves, so `renderer-plugin.ts:62-63` registers `renderer.dispose()` via `context.own(...)` and throws at `context.signal.throwIfAborted()`, skipping all mount/sync calls while disposal awaits `renderer.dispose()`. Verified by `packages/preset-basic/tests/lifecycle.test.ts:185-285` (both `composition.dispose()` with `{ historyShortcuts: true }` + deferred `renderer.dispose()` gate, and `host.dispose()`). |
| **AC 3** | "On late factory rejection after disposal has started, `@nodebraid/preset-basic` transitions cleanly to `'disposed'` without transitioning through `'failed'` or emitting an error-level `nodebraid.runtime.installation.status.changed` diagnostic for `@nodebraid/preset-basic`." | **PASS** | Because `@nodebraid/preset-basic`'s `setup()` has already unwound via cooperative abort (`isCancellationError(error, activation.controller.signal)` in `packages/runtime-cordis/src/plugin-installation.ts:187-193`) into `abortBeforePublish()`, a subsequent factory rejection never reaches `@nodebraid/preset-basic`'s `#fail()` path; status transitions directly to `['disposed']` with zero error-level `nodebraid.runtime.installation.status.changed` diagnostics for `@nodebraid/preset-basic`. Verified by `packages/preset-basic/tests/lifecycle.test.ts:287-336`. |
| **AC 4** | "Non-disposal failure paths (sync/async `RendererFactory` failure before disposal, invalid `interaction` / `session` / `history` config, `PROVIDER_CONFLICT`, and conflicting `historyShortcuts`) preserve their original error identity and `'failed'` status unchanged." | **PASS** | When disposal has not been requested, `context.signal.aborted` is `false`, so child rejections propagate unchanged through `Promise.all` to `@nodebraid/preset-basic`'s `#fail(error, 'setup')` without triggering cancellation; subsequent `activation.dispose('setup-failed')` abort rejections on sibling `whenActive` promises are already attached to `Promise.all` (no unhandled rejections). Verified by existing passing tests in `packages/preset-basic/tests/readiness.test.ts`, `session-config.test.ts`, `history-config.test.ts`, `lifecycle.test.ts`, and `history-shortcuts.test.ts`. |
| **AC 5** | "Regression tests in `packages/preset-basic/tests/lifecycle.test.ts` cover disposal during pending async `RendererFactory` (late resolution under both `composition.dispose()` and `host.dispose()`, and late rejection), and `bun run check` passes." | **PASS (targeted checks verified; full `bun run check` delegated to `agents:run verify` / CI)** | All 3 required regression scenarios are present and passing in `packages/preset-basic/tests/lifecycle.test.ts:185-336` with deadlock-safe `finally` blocks and clean timer teardown. Targeted read-only verification at head `45b60802d2127f54cd1e0611815789376ea5d02c`: `bun test packages/preset-basic/tests` (`121 pass, 0 fail, 792 expect() calls` across 11 files) and `bun run --filter '@nodebraid/preset-basic' typecheck:self` (`tsgo --noEmit`, exit 0). Full `bun run check` was not executed in read-only mode. |

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime lifecycle cancellation behavior in packages/preset-basic/src/preset-basic-plugin.ts (re-exported by @nodebraid/core), which also carries a mandatory medium path floor under packages/*/src/. The 1-line change alters asynchronous setup unwinding and child teardown timing during composition/host disposal, though impact is localized to cooperative cancellation of pending child readiness waits with no public API breaking change, permission/security boundary change, or destructive state effect.",
  "evidence": "Verified exact diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..45b60802d2127f54cd1e0611815789376ea5d02c (tree ccebbd3e2b46ef49014f1d700fce5355cd3f3a03, patch sha256 c3d446e2b08cd4aea87060c3f772085db5daa0ea579c1d42e8e503c22141058f) across packages/preset-basic/src/preset-basic-plugin.ts and packages/preset-basic/tests/lifecycle.test.ts, plus connected Runtime/Renderer lifecycle implementation in packages/runtime-cordis/src/plugin-installation.ts, packages/runtime-cordis/src/plugin-activation.ts, packages/runtime-cordis/src/cordis-plugin-host.ts, and packages/plugin-renderer/src/renderer-plugin.ts. Executed read-only checks at head 45b60802d2127f54cd1e0611815789376ea5d02c: `bun test packages/preset-basic/tests` (121 pass, 0 fail, 792 expect() calls across 11 files) and `bun run --filter '@nodebraid/preset-basic' typecheck:self` (exit 0). Full `bun run check` remains to be executed by `agents:run verify` and CI.",
  "rollback": "Revert commits 45b60802d2127f54cd1e0611815789376ea5d02c and fb3350cfcbe2461b136b001052eb891581d1bd45 (restoring `installation.whenActive()` in packages/preset-basic/src/preset-basic-plugin.ts and removing the 3 cancellation regression tests in packages/preset-basic/tests/lifecycle.test.ts). Purely stateless code revert with no schema, persistence, or migration side effects."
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
