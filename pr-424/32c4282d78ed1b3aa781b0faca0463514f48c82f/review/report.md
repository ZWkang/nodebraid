# Verification report

Run: issue-417-r2-20261221 · ZWkang/nodebraid · issue #417

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `f5da32a5838c7b6a9e8b63c8687d4de568e5d5b1`
- Published head: `32c4282d78ed1b3aa781b0faca0463514f48c82f`
- Reviewed local head: `32c4282d78ed1b3aa781b0faca0463514f48c82f`
- Tree: `e2f3b454083686e27488c70f53816db61080ff24`
- Complete binary patch SHA-256: `c387a41279fe5bfeedc35a117d128cdcaee1c9f3f82abc46db8f71f25140e2b4`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public runtime lifecycle, AbortSignal waiter settlement, reentrant subscriber notification, and input boundary validation in packages/runtime-cordis/src/ (medium path floor). Changes preserve compatible public contracts and isolate hostile/reentrant callers cleanly, with no breaking API, credential, build, or agent-policy impact.
- spec: medium — Hardens core runtime lifecycle, waiter settlement, subscriber reentrancy, and boundary validation inside packages/runtime-cordis/src/. Impact is well-bounded and contract-compatible with no sensitive permission, credential, workflow/policy, or destructive state changes, warranting focused human review (medium / quick-human).
- packages/runtime-cordis/src/cordis-plugin-host.ts: minimum medium risk.
- packages/runtime-cordis/src/host-diagnostics.ts: minimum medium risk.
- packages/runtime-cordis/src/plugin-definition.ts: minimum medium risk.
- packages/runtime-cordis/src/plugin-installation.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public runtime lifecycle, AbortSignal waiter settlement, reentrant subscriber notification, and input boundary validation in packages/runtime-cordis/src/ (medium path floor). Changes preserve compatible public contracts and isolate hostile/reentrant callers cleanly, with no breaking API, credential, build, or agent-policy impact.

Evidence: Cumulative patch 655a38f45e10ef712a43b27cd86a4110e0d58aca..32c4282d78ed1b3aa781b0faca0463514f48c82f (tree e2f3b454083686e27488c70f53816db61080ff24, sha256 22ab922d873ec6306b69b3a378caa474ed803a4f87324350a216b72c37659875) audited across all 5 changed files and production callers; verified at HEAD with 331/331 @nodebraid/runtime-cordis tests passing, typecheck:self clean, prettier clean, and 0 oxlint issues in changed files. Route: quick-human.

Rollback: Revert commits 32c4282d78ed1b3aa781b0faca0463514f48c82f and f5da32a5838c7b6a9e8b63c8687d4de568e5d5b1 (or revert the merge commit). Pure in-memory runtime code and unit tests with no persisted state, schema, or external migration side effects.

### spec risk: medium

Impact and reasoning: Hardens core runtime lifecycle, waiter settlement, subscriber reentrancy, and boundary validation inside packages/runtime-cordis/src/. Impact is well-bounded and contract-compatible with no sensitive permission, credential, workflow/policy, or destructive state changes, warranting focused human review (medium / quick-human).

Evidence: Cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..32c4282d78ed1b3aa781b0faca0463514f48c82f across all 5 files, connected callers checked across packages/*/src/ and examples/, ADR-0003/0004/0005/0007/0028/0029 verification, bun test packages/runtime-cordis/tests/ (331 pass, 0 fail), and typecheck:self (exit 0) at head=32c4282d78ed1b3aa781b0faca0463514f48c82f / tree=e2f3b454083686e27488c70f53816db61080ff24.

Rollback: Straightforward git revert of commits 32c4282d78ed1b3aa781b0faca0463514f48c82f and f5da32a5838c7b6a9e8b63c8687d4de568e5d5b1; pure in-memory runtime code and unit tests with no persistent data, schema, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

fix(runtime-cordis): harden whenActive(signal), subscribe() BFS reentrancy, reportFault() isolation, and boundary validation

### when-active-and-subscribe

whenActive validates signals upfront, reads signal.aborted once after waiter registration, isolates removeEventListener errors; subscribe tracks per-registration identity and delivers reentrant transitions breadth-first

Dependencies: none

### diagnostics-and-boundaries

reportFault isolates poisoned/Proxy contractError objects; createPluginHost, HostDiagnostics, definePlugin, emit, and reportFault reject null, primitives, and Array inputs

Dependencies: none

### regression-tests

All runtime-cordis unit tests and managed full check pass

Dependencies: when-active-and-subscribe, diagnostics-and-boundaries

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review R2 — Issue #417

### Review Identity
- **Base:** `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head:** `32c4282d78ed1b3aa781b0faca0463514f48c82f`
- **Tree:** `e2f3b454083686e27488c70f53816db61080ff24`
- **Binary Patch SHA-256:** `22ab922d873ec6306b69b3a378caa474ed803a4f87324350a216b72c37659875`
- **Commits Reviewed:**
  - `f5da32a5` `fix(runtime-cordis): harden whenActive, subscribe, reportFault, and boundary validation`
  - `32c4282d` `fix(runtime-cordis): single-read signal.aborted, BFS snapshot guard, and proxy-safe reportFault`
- **Changed Files (5):**
  - `packages/runtime-cordis/src/cordis-plugin-host.ts`
  - `packages/runtime-cordis/src/host-diagnostics.ts`
  - `packages/runtime-cordis/src/plugin-definition.ts`
  - `packages/runtime-cordis/src/plugin-installation.ts`
  - `packages/runtime-cordis/tests/lifecycle-hardening.test.ts`

### Verdict
**PASSED**

### Spec Findings
- **(a) Missing or partial requirements:** None. All four defect fixes, all R1 follow-up fixes, and regression test coverage match Issue #417 and ADRs 0003/0004/0005/0007/0028/0029.
- **(b) Scope creep:** None. Every hunk in the 5 changed files maps directly to Acceptance Criteria 1–5.
- **(c) Incorrect implementations:** None.

### Acceptance-Criteria Checklist & ADR Verification
1. **AC1 — `whenActive(signal)` validation, single-read capture, safe registration, and isolated waiter drain (`packages/runtime-cordis/src/plugin-installation.ts`, ADR-0004, ADR-0005, ADR-0007, ADR-0029): PASS**
   - Rejects non-object, `null`, `Array`, or non-function `addEventListener`/`removeEventListener` upfront (including on active/failed/disposed installations) with `PluginHostError('CONTRACT_VIOLATION')`, failing fast on missing `addEventListener` before reading `removeEventListener` and propagating external getter throws verbatim.
   - Registers the waiter before attaching `'abort'`, captures `addEventListener`, `removeEventListener`, `aborted`, and `reason` at most once each (R1 fix verified: removed duplicate pre-registration `signal.aborted` read and handled reentrant disposal/settlement inside `addEventListener` and `signal.aborted` without reading `signal.reason` or leaking listeners).
   - `#resolveWaiters()` and `#rejectWaiters()` snapshot and clear `#waiters` upfront and wrap `removeEventListener` in `try/catch` via `detach()`, preventing activation-to-failed corruption, hung sibling waiters, unhandled rejections, or `installation.dispose()` / `host.dispose()` deadlocks.
2. **AC2 — Per-registration `subscribe()` identity & BFS non-duplicate `#setSnapshot()` (`packages/runtime-cordis/src/plugin-installation.ts`, ADR-0003, ADR-0007): PASS**
   - Stores `{ listener, active, notifiedSnapshot }` registration objects in `#listeners` so duplicate listener functions remain independent and unsubscribe handles are idempotent per registration.
   - Guards `#notifying` / `#notifyPending` BEFORE `beforeNotify?.()` and `#emitStatusChanged(...)` (R1 fix verified: diagnostics `sink` or `beforeNotify` reentrancy cannot dispatch subscribers depth-first) and drains breadth-first while skipping registrations whose `notifiedSnapshot === deliveredSnapshot`, matching `plugin-history`, `plugin-port`, and `plugin-validation`.
3. **AC3 — Poisoned `DiagnosticsError.code` & proxy-safe `PluginDiagnostics.reportFault()` (`packages/runtime-cordis/src/host-diagnostics.ts`, ADR-0028, ADR-0029): PASS**
   - `readContractCode()` wraps both `contractError instanceof DiagnosticsError` (R1 fix verified: protects against Proxies with throwing `getPrototypeOf` traps) and `.code` access inside `try/catch`, returning `'UNKNOWN_CONTRACT_FAILURE'` on throw or non-string code so `reportFault()` always emits `nodebraid.diagnostics.fault-reporting.fault` without throwing synchronously.
4. **AC4 — Boundary validation for `null`, primitives, and `Array` inputs (`cordis-plugin-host.ts`, `host-diagnostics.ts`, `plugin-definition.ts`, ADR-0007, ADR-0028, ADR-0029): PASS**
   - `createPluginHost(options)` rejects `null`, primitives, and `Array` with `PluginHostError('INVALID_DEFINITION')`.
   - `HostDiagnostics(options)` rejects `null`, primitives, and `Array` with `DiagnosticsError('INVALID_DIAGNOSTIC_VALUE', ..., { field: 'diagnostics', receivedType })`.
   - `definePlugin(definition)` rejects `Array` (in addition to `null`/primitives) with `PluginHostError('INVALID_DEFINITION')`.
   - `PluginDiagnostics.emit(input)` and `PluginDiagnostics.reportFault(error, input)` enforce `assertEventInputObject(input)`, yielding `DiagnosticsError('INVALID_EVENT', ..., { receivedType })` on `emit()` and `faultReportingFault` with `contractCode: 'INVALID_EVENT'` on `reportFault()`.
5. **AC5 — Regression tests & verification (`packages/runtime-cordis/tests/lifecycle-hardening.test.ts`): PASS (unit + package typecheck verified; full `bun run check` owned by managed `verify`)**
   - New regression tests cover every defect path in AC1–AC4 and all three R1 follow-up edge cases (fail-fast missing `addEventListener`, single-read `signal.aborted` + reentrant disposal inside `aborted` getter, sink-triggered reentrant BFS order, and throwing-`getPrototypeOf` Proxy in `reportFault`).
   - Observed at `32c4282d`: `bun test packages/runtime-cordis/tests/` passed (`331 pass, 0 fail`, 2654 assertions across 11 files) and `bun run --filter '@nodebraid/runtime-cordis' typecheck:self` passed. Full repository `bun run check` remains for the managed `agents:run verify` gate.

### PR Risk Classification (`pr-risk`)
- **Level:** `medium`
- **Route:** `quick-human`
- **Factors:**
  - Changed-path floor: `packages/runtime-cordis/src/*` is public framework implementation (`medium` floor); no `high`-floor paths (workflows, skills, docs/agents, scripts, build/dependency/validation/publication config) were touched.
  - Behavioral scope: Core runtime lifecycle hardening (`whenActive` signal handling, waiter drain, subscriber identity/BFS reentrancy, diagnostics fault isolation, and boundary input rejection) in `@nodebraid/runtime-cordis`, which is re-exported by `@nodebraid/core` and underpins all `@nodebraid/plugin-*` packages.
  - Contract compatibility: Strict boundary checks enforce documented typed contracts (ADR-0003, ADR-0004, ADR-0005, ADR-0007, ADR-0028, ADR-0029) without breaking valid callers; connected callers across `packages/` and `examples/` use valid options, definitions, and standard `AbortSignal`s.
- **Justification / Rationale:** Hardens core runtime lifecycle, waiter settlement, subscriber reentrancy, and boundary validation inside `@nodebraid/runtime-cordis/src/`. Impact is well-bounded and contract-compatible with no sensitive permission, credential, workflow/policy, or destructive state changes, warranting focused human review of the affected runtime lifecycle boundaries (`medium` / `quick-human`).
- **Evidence:** Cumulative diff `655a38f4..32c4282d` across all 5 files, connected callers checked across `packages/*/src/` and `examples/`, ADR-0003/0004/0005/0007/0028/0029 verification, `bun test packages/runtime-cordis/tests/` (`331 pass, 0 fail`), and `bun run --filter '@nodebraid/runtime-cordis' typecheck:self` (exit 0) at `head=32c4282d` / `tree=e2f3b454`. Full repo `bun run check` pending managed `verify`.
- **Rollback:** Straightforward `git revert` of commits `32c4282d` and `f5da32a5`; pure in-memory runtime code and unit tests with no persistent data, schema, or irreversible side effects.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
