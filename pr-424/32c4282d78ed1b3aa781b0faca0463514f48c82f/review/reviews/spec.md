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