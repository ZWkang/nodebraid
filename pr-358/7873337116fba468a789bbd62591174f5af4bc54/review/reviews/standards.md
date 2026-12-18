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