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