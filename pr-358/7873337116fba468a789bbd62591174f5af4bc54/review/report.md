# Verification report

Run: issue-350-r1-20261218 · ZWkang/nodebraid · issue #350

## Reviewed and published source

- Review base: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- Independently prepared append parent: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- Published head: `7873337116fba468a789bbd62591174f5af4bc54`
- Reviewed local head: `7873337116fba468a789bbd62591174f5af4bc54`
- Tree: `849c5a667370837904c962005aaec3a04c67e937`
- Complete binary patch SHA-256: `13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework plugin lifecycle, async disposal awaiting, and concurrency abort ordering in packages/plugin-layout/src/layout-plugin.ts (which carries a mandatory medium path floor for packages/*/src/). In cancel-previous mode, calling registration.dispose() before aborting inFlightController changes disposal abort ordering so re-entrant commands are rejected immediately at CommandService and aligns the disposal AbortError reason with first-commit-wins without breaking documented public contracts.
- spec: medium — Modifies public framework implementation in packages/plugin-layout/src/layout-plugin.ts (mandatory medium path floor) and alters Runtime Plugin Activation disposal timing and abort ordering in createLayoutPlugin() so disposal awaits CommandService execution drain before resolving. Impact is localized to @nodebraid/plugin-layout teardown, preserves compatible public contracts (AbortError), and fixes premature COMMAND_ALREADY_REGISTERED races on immediate reinstallation.
- packages/plugin-layout/src/layout-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework plugin lifecycle, async disposal awaiting, and concurrency abort ordering in packages/plugin-layout/src/layout-plugin.ts (which carries a mandatory medium path floor for packages/*/src/). In cancel-previous mode, calling registration.dispose() before aborting inFlightController changes disposal abort ordering so re-entrant commands are rejected immediately at CommandService and aligns the disposal AbortError reason with first-commit-wins without breaking documented public contracts.

Evidence: Reviewed full diff (2 files, +100/-2) and connected callers in packages/plugin-layout/src/layout-plugin.ts, packages/plugin-command/src/command-plugin.ts, packages/runtime-cordis/src/plugin-activation.ts, and packages/runtime-cordis/src/plugin-installation.ts at head 7873337116fba468a789bbd62591174f5af4bc54 (tree 849c5a667370837904c962005aaec3a04c67e937, patch 13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e). Verified bun test packages/plugin-layout/tests/ (37 pass, 0 fail), bunx tsgo --noEmit -p packages/plugin-layout/tsconfig.json, bunx oxlint, bunx prettier --check, and git diff --check; full workspace bun run check remains for agents:run verify.

Rollback: Revert commit 7873337116fba468a789bbd62591174f5af4bc54 cleanly in git; the change is self-contained in two files within packages/plugin-layout with no persisted state, schema, dependency, or irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation in packages/plugin-layout/src/layout-plugin.ts (mandatory medium path floor) and alters Runtime Plugin Activation disposal timing and abort ordering in createLayoutPlugin() so disposal awaits CommandService execution drain before resolving. Impact is localized to @nodebraid/plugin-layout teardown, preserves compatible public contracts (AbortError), and fixes premature COMMAND_ALREADY_REGISTERED races on immediate reinstallation.

Evidence: Reviewed full diff (base d98ec1a132973b51b1973faab1df89d13780d8f8..head 7873337116fba468a789bbd62591174f5af4bc54, tree 849c5a667370837904c962005aaec3a04c67e937, patch 13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e) plus connected CommandService and PluginActivation/PluginInstallation teardown code. Read-only verification passed: bun test packages/plugin-layout/tests/ (37 pass, 0 fail, 242 assertions) and bunx tsgo --noEmit -p packages/plugin-layout/tsconfig.json (exit 0). Full bun run check remains to be verified via agents:run verify.

Rollback: Revert commit 7873337116fba468a789bbd62591174f5af4bc54 with git revert; changes are isolated to packages/plugin-layout/src/layout-plugin.ts and packages/plugin-layout/tests/extended-layout-plugin.test.ts with no persisted state, schema, or destructive side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #350: return command registration.dispose() promise from createLayoutPlugin context.own cleanup

### return-layout-registration-dispose

Return registration.dispose() from createLayoutPlugin context.own cleanup so disposal awaits in-flight async layout executions and unregisters the command before resolving, with regression tests for first-commit-wins and cancel-previous modes.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

# Round 2 Standards Code Review — Issue #350

## What this change does
When a layout plugin activation is disposed, `createLayoutPlugin` now calls `registration.dispose()` first (closing command admission and aborting active executions through `CommandService`), clears and defensively aborts any remaining `inFlightController`, and returns the `registration.dispose()` Promise from `context.own(...)` so plugin deactivation waits for in-flight async layouts to settle before releasing the command token and ID. It also adds parameterized regression tests covering both `first-commit-wins` and `cancel-previous` concurrency modes, verifying delayed disposal settlement, synchronous re-entrant command rejection during abort handling, and clean replacement installation.

## Findings
None. Looks good. Ship.

### Connected-Code & Edge-Case Audit Summary
- **Ordering (`registration.dispose()` before `inFlightController.abort(...)`)**: Verified against `packages/plugin-command/src/command-plugin.ts` (`disposeRegistration` / `getActiveRegistration`) and `packages/runtime-cordis/src/plugin-activation.ts` + `plugin-installation.ts`. `CommandService` publishes `registration.disposePromise` before iterating and aborting active executions, so any synchronous re-entrant `commands.execute(command, ...)` fired inside an engine `abort` listener is rejected immediately with `CommandError('COMMAND_NOT_FOUND')` in both `first-commit-wins` and `cancel-previous` modes rather than entering layout validation.
- **Abort reason & fallback guard (`cancel-previous`)**: Because `onExecutionAbort` synchronously forwards `execution.signal.reason` (`AbortError`) to `runController.abort(...)` when `registration.dispose()` aborts each active execution, `cancel-previous` now aligns with `first-commit-wins` on disposal `AbortError` semantics; no contract or test relies on the previous custom message string. Clearing `inFlightController = undefined` eagerly drops the reference immediately, and the `if (!controller.signal.aborted)` guard remains a minimal defensive fallback if an alternate `CommandService` implementation does not synchronously abort `execution.signal`.
- **Re-entrant disposal, `cancel-previous` races & idempotence**: Both `CordisPluginInstallation.dispose()` and `CommandService`'s `disposeRegistration()` cache their terminal Promise before dispatching abort events, so synchronous re-entrant disposal from an abort listener (including during `previousController.abort()`) returns the same Promise without double cleanup. The handler's `finally` block safely removes the abort listener and leaves `inFlightController` cleared.
- **Sibling plugin consistency**: Audited all other `commands.register(...)` callers across `packages/` (`plugin-clipboard`, `plugin-duplicate-selection`, `plugin-grouping`, `plugin-history`, `plugin-interaction`, `plugin-node-editing`); all already return or await `registration.dispose()`. `plugin-layout` was the sole remaining caller dropping the Promise.
- **Regression test quality (`packages/plugin-layout/tests/extended-layout-plugin.test.ts`)**: Exercises both concurrency strategies through the public runtime seam, yields a macrotask (`setTimeout(resolve, 0)`) before asserting `disposeSettled === false` (deterministically catches omitted `return disposal`), asserts `COMMAND_NOT_FOUND` on synchronous re-entrant `commands.execute` (deterministically catches inverted abort-before-dispose ordering in `cancel-previous`), installs/activates the replacement plugin before awaiting the aborted execution (proving the command token/ID is already freed upon `dispose()` settlement), and resolves `releaseCompute` in `finally` before `await host.dispose()` so early failures cannot deadlock.
- **Assumed load**: Interactive canvas runtime with concurrent/repeated async layout runs and plugin hot-swap/deactivation (e.g., engine switching, dependency replacement, React remount/Strict Mode); zero extra runtime overhead or memory growth.

## Observed Read-Only Verification
All commands ran against the clean worktree at head `7873337116fba468a789bbd62591174f5af4bc54`:
- `bun test packages/plugin-layout/tests/` — **PASS** (`37 pass, 0 fail, 242 expect() calls` across 8 test files, including both new `first-commit-wins` and `cancel-previous` disposal-drain tests).
- `bunx tsgo --noEmit -p packages/plugin-layout/tsconfig.json` — **PASS** (exit 0, 0 errors).
- `bunx oxlint packages/plugin-layout/src/layout-plugin.ts packages/plugin-layout/tests/extended-layout-plugin.test.ts` — **PASS** (0 warnings, 0 errors).
- `bunx prettier --check packages/plugin-layout/src/layout-plugin.ts packages/plugin-layout/tests/extended-layout-plugin.test.ts` — **PASS** (both files match Prettier formatting).
- `git diff --check d98ec1a132973b51b1973faab1df89d13780d8f8...HEAD` — **PASS** (no whitespace/conflict issues).
- `git status --short` — clean (empty output).

**Not checked (verification limits):** Full monorepo `bun run check`, cross-package consumer test suites, and browser/docs checks were not executed in this read-only review; those remain covered by `agents:run verify` / CI.

## Verified Revision Identity
- `base`: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- `head`: `7873337116fba468a789bbd62591174f5af4bc54`
- `tree`: `849c5a667370837904c962005aaec3a04c67e937`
- `patch`: `13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e` (verified via `patchDigest` in `scripts/local-agent-run.ts`)

## Verdict
- **Standards Review Verdict**: `passed` (`Verdict: Ship.`)

## Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework plugin lifecycle, async disposal awaiting, and concurrency abort ordering in packages/plugin-layout/src/layout-plugin.ts (which carries a mandatory medium path floor for packages/*/src/). In cancel-previous mode, calling registration.dispose() before aborting inFlightController changes disposal abort ordering so re-entrant commands are rejected immediately at CommandService and aligns the disposal AbortError reason with first-commit-wins without breaking documented public contracts.",
  "evidence": "Reviewed full diff (2 files, +100/-2) and connected callers in packages/plugin-layout/src/layout-plugin.ts, packages/plugin-command/src/command-plugin.ts, packages/runtime-cordis/src/plugin-activation.ts, and packages/runtime-cordis/src/plugin-installation.ts at head 7873337116fba468a789bbd62591174f5af4bc54 (tree 849c5a667370837904c962005aaec3a04c67e937, patch 13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e). Verified bun test packages/plugin-layout/tests/ (37 pass, 0 fail), bunx tsgo --noEmit -p packages/plugin-layout/tsconfig.json, bunx oxlint, bunx prettier --check, and git diff --check; full workspace bun run check remains for agents:run verify.",
  "rollback": "Revert commit 7873337116fba468a789bbd62591174f5af4bc54 cleanly in git; the change is self-contained in two files within packages/plugin-layout with no persisted state, schema, dependency, or irreversible side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review — Issue #350 (Round 2)

**Verdict:** `passed`

### Verified Revision Identity
- **Base:** `d98ec1a132973b51b1973faab1df89d13780d8f8` (merge-base matches base)
- **Head:** `7873337116fba468a789bbd62591174f5af4bc54`
- **Tree:** `849c5a667370837904c962005aaec3a04c67e937`
- **Patch (canonical binary SHA-256):** `13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e`
- **Worktree state:** Clean (`git status --short` empty, `git diff --check` clean)
- **Changed files:**
  - `packages/plugin-layout/src/layout-plugin.ts`
  - `packages/plugin-layout/tests/extended-layout-plugin.test.ts`
- **Discussion status:** Archived Issue #350 snapshot read (`comments: []`; no open review threads or unresolved requirements).

---

### Findings per Acceptance Criterion

1. **AC 1 — Return `registration.dispose()` from `context.own(...)` and clean `cancel-previous` abort:** **Met (0 defects)**
   - Spec quote: *"`createLayoutPlugin()`'s `context.own(...)` cleanup returns `registration.dispose()` (and still triggers `inFlightController.abort(...)` cleanly when `concurrency === 'cancel-previous'`), so awaiting `layoutInstallation.dispose()` or dependency deactivation waits until all in-flight layout executions have settled and the command is unregistered."*
   - `packages/plugin-layout/src/layout-plugin.ts` (`context.own`, lines 289–300) now sets `disposed = true`, captures `const disposal = registration.dispose()`, clears `inFlightController` (aborting it with a fallback `AbortError` if not already aborted), and returns `disposal`.
   - Connected-code trace confirms:
     - `PluginActivation.dispose()` (`packages/runtime-cordis/src/plugin-activation.ts:68`) awaits each `context.own` disposer on both direct `layoutInstallation.dispose()` and `'dependency-lost'` deactivation (`packages/runtime-cordis/src/plugin-installation.ts:255`).
     - `commandPlugin`'s `disposeRegistration()` (`packages/plugin-command/src/command-plugin.ts:60-82`) publishes `registration.disposePromise` *before* aborting all `registration.executions`, waits for `Promise.all(executions.map(e => e.settled))`, deletes the command from `registrations` and `commandsById`, and then resolves.
     - Calling `registration.dispose()` before checking `inFlightController` ensures `registration.disposePromise` is already published before any abort listener runs; in `cancel-previous` mode, `execution.controller.abort()` synchronously triggers `onExecutionAbort` (`layout-plugin.ts:180`), aborting `runController` (`inFlightController`) cleanly while closing the re-entrant `commands.execute()` admission window.
   - **Non-blocking note:** In `cancel-previous` mode, disposal-triggered abort now propagates `execution.signal.reason` (standard `DOMException` with `name: 'AbortError'`) rather than the custom message `'Layout plugin activation disposed.'`. This aligns `cancel-previous` with `first-commit-wins` and `CommandService`; no spec, ADR (`docs/adr/0118-*`), or test requires that specific message string.

2. **AC 2 — Regression tests & non-deadlocking re-entrant disposal:** **Met (0 defects)**
   - Spec quote: *"`layoutInstallation.dispose()` does not resolve until an in-flight async layout execution settles, and immediately reinstalling a layout plugin for the same command after `await layoutInstallation.dispose()` succeeds cleanly (for both `first-commit-wins` and `cancel-previous` modes). Existing reentrant disposal behavior (`extended-layout-plugin.test.ts`) continues to pass without deadlocking."*
   - `packages/plugin-layout/tests/extended-layout-plugin.test.ts` (lines 993–1086) adds parameterized coverage for both `'first-commit-wins'` and `'cancel-previous'` that genuinely discriminates the bug:
     - Waits a macrotask (`setTimeout(resolve, 0)`) after invoking `layoutInstallation.dispose()` before asserting `observedSignal?.aborted === true` and `disposeSettled === false`.
     - Asserts a synchronous re-entrant `commands.execute(command, ...)` inside the `abort` listener rejects with `{ domain: 'plugin.command', code: 'COMMAND_NOT_FOUND' }` and does not re-enter `compute` (`firstComputeCalls === 1`).
     - Releases `compute`, awaits `disposal`, installs and activates `replacement` for the same `command` **before** awaiting `execution`, verifies `execution` rejected with `AbortError`, and executes `replacement` to commit `{ x: 42, y: 24 }`.
     - Releases `releaseCompute` in `finally` before `await host.dispose()` so test failures cannot hang teardown.
   - Existing re-entrant disposal and `cancel-previous` disposal tests (`extended-layout-plugin.test.ts:491-578, 755-918`) are untouched and pass without deadlock.

3. **AC 3 — Full `bun run check` passes:** **Pending full verification (outside read-only review scope)**
   - Managed full `bun run check` is owned by `agents:run verify`; not run during this read-only review.

### Scope Creep & Correctness
- **Missing / partial requirements:** None in code/tests (AC 3 full check deferred to `agents:run verify`).
- **Scope creep:** None. Changes are strictly confined to `context.own` cleanup in `packages/plugin-layout/src/layout-plugin.ts` and the corresponding regression tests in `packages/plugin-layout/tests/extended-layout-plugin.test.ts`.
- **Implementation correctness issues:** None found.

---

### Observed Read-Only Verification & Limits
- Executed at head `7873337116fba468a789bbd62591174f5af4bc54`:
  - `bun test packages/plugin-layout/tests/` — **37 pass, 0 fail** (242 `expect()` calls across 8 files, including both new disposal-drain tests and all existing `cancel-previous` / re-entrant disposal tests; tests import `../src` directly).
  - `bunx tsgo --noEmit -p packages/plugin-layout/tsconfig.json` — **passed** (exit code 0, no diagnostics).
- **Limits:**
  - Read-only review did not execute full workspace build, lint, format check, browser tests, docs check, or `bun run check` (deferred to `agents:run verify`).
  - Dependency-driven deactivation (`kernelPlugin` disposal/replacement) was verified via code trace through `PluginInstallation` and `PluginActivation` rather than a separate runtime test case.

---

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/plugin-layout/src/layout-plugin.ts (mandatory medium path floor) and alters Runtime Plugin Activation disposal timing and abort ordering in createLayoutPlugin() so disposal awaits CommandService execution drain before resolving. Impact is localized to @nodebraid/plugin-layout teardown, preserves compatible public contracts (AbortError), and fixes premature COMMAND_ALREADY_REGISTERED races on immediate reinstallation.",
  "evidence": "Reviewed full diff (base d98ec1a132973b51b1973faab1df89d13780d8f8..head 7873337116fba468a789bbd62591174f5af4bc54, tree 849c5a667370837904c962005aaec3a04c67e937, patch 13d7806274499f241d826de710b7d346d96289238c79bc84273a98191035918e) plus connected CommandService and PluginActivation/PluginInstallation teardown code. Read-only verification passed: bun test packages/plugin-layout/tests/ (37 pass, 0 fail, 242 assertions) and bunx tsgo --noEmit -p packages/plugin-layout/tsconfig.json (exit 0). Full bun run check remains to be verified via agents:run verify.",
  "rollback": "Revert commit 7873337116fba468a789bbd62591174f5af4bc54 with git revert; changes are isolated to packages/plugin-layout/src/layout-plugin.ts and packages/plugin-layout/tests/extended-layout-plugin.test.ts with no persisted state, schema, or destructive side effects."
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
