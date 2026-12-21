## Standards Code Review R2 — Issue #417 (`@nodebraid/runtime-cordis`)

### Review Identity
- **Base**: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head**: `32c4282d78ed1b3aa781b0faca0463514f48c82f`
- **Tree**: `e2f3b454083686e27488c70f53816db61080ff24`
- **Binary Patch SHA-256**: `22ab922d873ec6306b69b3a378caa474ed803a4f87324350a216b72c37659875`
- **Changed Files**:
  - `packages/runtime-cordis/src/cordis-plugin-host.ts`
  - `packages/runtime-cordis/src/host-diagnostics.ts`
  - `packages/runtime-cordis/src/plugin-definition.ts`
  - `packages/runtime-cordis/src/plugin-installation.ts`
  - `packages/runtime-cordis/tests/lifecycle-hardening.test.ts`

### Verdict
**PASSED** (`ponytail-review`: **Verdict: Ship.**)

### What this change does
Hardens `@nodebraid/runtime-cordis` lifecycle and boundary contracts: `PluginInstallation.whenActive(signal)` validates signals upfront, reads `signal.aborted` once after waiter registration, and isolates `removeEventListener` cleanup; `PluginInstallation.subscribe()` tracks per-registration identity and linearizes reentrant snapshot transitions breadth-first; `createPluginHost`, `HostDiagnostics`, `definePlugin`, `emit`, and `reportFault` reject `null`/primitive/`Array` inputs and isolate poisoned `contractError` objects.

### R1 Findings Verification
All R1 Standards + Spec items are cleanly resolved at `32c4282d78ed1b3aa781b0faca0463514f48c82f`:
1. **`whenActive(signal)` single-read + reentrancy hardening** (`packages/runtime-cordis/src/plugin-installation.ts:91-238`):
   - Rejects non-object/`null`/`Array` signals upfront regardless of installation state (`:95-98` precedes `:130-136`).
   - Short-circuits `addEventListener` validation before reading `removeEventListener` (`:99-126`).
   - Adds `waiter` to `#waiters` (`:193`) before `Reflect.apply(addEventListener, ...)` (`:195`), reads `signal.aborted` strictly once afterwards (`:213`), and guards post-`addEventListener` (`:205-208`), `catch` (`:214-222`), and post-`aborted` (`:223-226`) paths with `settled` checks—preventing TOCTOU hangs, listener leaks, double detachments, and post-settlement `signal.reason` reads.
   - Isolates throwing `removeEventListener` in `detach()` (`:158-166`).
2. **Breadth-first `#setSnapshot()` guard + per-registration identity** (`packages/runtime-cordis/src/plugin-installation.ts:22-26, 77-89, 501-538`):
   - Sets `#notifying = true` (outer) or `#notifyPending = true` (inner) before `beforeNotify?.()` (`:512`) and `#emitStatusChanged(...)` (`:513`), preventing depth-first subscriber delivery from `removeEventListener` or `sink`-triggered reentrant transitions while preserving waiter-settlement ordering before diagnostics.
   - Drains `#notifyPending` breadth-first without duplicate snapshot delivery, matching the repository convention in `packages/plugin-history/src/history-plugin.ts` and `packages/plugin-validation/src/validation-runtime.ts`.
3. **Proxy-safe `readContractCode()` and deduplicated event input check** (`packages/runtime-cordis/src/host-diagnostics.ts:39-45, 106-135, 360-382`; `cordis-plugin-host.ts:68-70`; `plugin-definition.ts:19`):
   - `readContractCode()` wraps `instanceof DiagnosticsError` and `.code` access inside `try/catch` (`:374-382`).
   - `assertEventInputObject()` (`:366-372`) deduplicates the event input guard across `reportFault` (`:109`) and `#emit` (`:135`).
4. **Strengthened behavioral regression tests** (`packages/runtime-cordis/tests/lifecycle-hardening.test.ts:765-1288`):
   - Verifies short-circuit `removeReadsOnMissingAdd === 0`, malformed signals across active/failed/disposed states, sync `onAbort` fire vs silent `aborted` flip, single-read getter counts, reentrant dispose inside `signal.aborted` (`false` and `true`) with zero `reason` reads, exact `fnCalls === 4` / `5`, exact BFS `callLog`, sink-triggered reentrancy ordering, and `reportFault` `null`/primitive/`Array`/`Symbol` code/throwing getter/`Proxy` `getPrototypeOf` isolation.

### Blocking Findings
None. No documented standard violations (`AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`, ADR-0022, ADR-0028, ADR-0029), no correctness/reentrancy bugs, and no material Fowler smells.

### Non-Blocking Findings (Nice to have)
1. **Tighten `lastSinkExit` sentinel check in sink BFS test** (`packages/runtime-cordis/tests/lifecycle-hardening.test.ts:1139-1141`)
   - **What this is:** Checks that subscriber notifications run after `sink-exit:sink-bfs.C`.
   - **Problem:** `lastIndexOf('sink-exit:sink-bfs.C')` returns `-1` if that marker were ever missing, which would still satisfy `firstSub > -1`. In the current test the marker is present and breaking the BFS guard causes the test to fail, so this is only defensive hardening.
   - **Fix:** Add `expect(lastSinkExit).toBeGreaterThanOrEqual(0);` above `expect(firstSub).toBeGreaterThan(lastSinkExit);` (or assert the expected `sinkOrder` array directly).
   - **If we skip it:** No current regression; only slightly weaker protection against a future broken test setup that stopped emitting that event.

### Verification Observed (Read-Only at `32c4282d78ed1b3aa781b0faca0463514f48c82f`)
- Assumed load: single Canvas Runtime host with tens of plugins/subscribers and synchronous reentrant lifecycle transitions.
- `bun test packages/runtime-cordis/tests`: **331 pass, 0 fail** (2654 assertions).
- `bun run --filter '@nodebraid/runtime-cordis' typecheck:self`: **pass**.
- `prettier --check` on all 5 changed files: **pass**.
- `oxlint packages/runtime-cordis/`: **0 errors, 0 warnings** in all 5 changed files.
- `git diff --check`: **clean**.
- **Not checked:** Full monorepo `bun run check`, downstream workspace builds, browser suites, and docs checks (owned by `agents:run verify`).

### Risk Assessment (`pr-risk`)
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public runtime lifecycle, AbortSignal waiter settlement, reentrant subscriber notification, and input boundary validation in packages/runtime-cordis/src/ (medium path floor). Changes preserve compatible public contracts and isolate hostile/reentrant callers cleanly, with no breaking API, credential, build, or agent-policy impact.",
    "evidence": "Cumulative patch 655a38f45e10ef712a43b27cd86a4110e0d58aca..32c4282d78ed1b3aa781b0faca0463514f48c82f (tree e2f3b454083686e27488c70f53816db61080ff24, sha256 22ab922d873ec6306b69b3a378caa474ed803a4f87324350a216b72c37659875) audited across all 5 changed files and production callers; verified at HEAD with 331/331 @nodebraid/runtime-cordis tests passing, typecheck:self clean, prettier clean, and 0 oxlint issues in changed files. Route: quick-human.",
    "rollback": "Revert commits 32c4282d78ed1b3aa781b0faca0463514f48c82f and f5da32a5 (or revert the merge commit). Pure in-memory runtime code and unit tests with no persisted state, schema, or external migration side effects."
  }
}
```