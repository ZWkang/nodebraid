## Spec Review — Issue #396 (Round 1)

- **Status:** `PASSED`
- **Spec Source:** Issue #396 (`ZWkang/nodebraid#396`, archive digest `0208dc6e97c9b84b6cdec26890882530a57aa3b91e65cf19952d48f2cab50933`)
- **Reviewed Revision Identity (independently verified via git):**
  - Working tree: clean (`git status --porcelain=v1` empty)
  - Base / merge-base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
  - Head: `0b6bbfb0e9898f557941f2f61652764ff8c33714`
  - Tree: `2e89c824ccfcaab3294a5ac995947db0ab295e85`
  - Binary Patch SHA-256: `bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01`
  - Commits (`1`): `0b6bbfb0 fix(plugin-interaction): align toolDiagnostics attribute validation with PluginDiagnostics`
  - Changed files (`2`): `packages/plugin-interaction/src/tool-host.ts` (+18/-13), `packages/plugin-interaction/tests/tools.test.ts` (+92/-3)

### Acceptance-Criteria Verification

| # | Issue #396 Requirement | Implementation & Test Evidence | Verification Result |
| - | ---------------------- | ------------------------------ | ------------------- |
| AC 1 | "`tagToolAttributes` in `packages/plugin-interaction/src/tool-host.ts` only treats `attributes === undefined` as omitted (`Object.freeze({ toolId })`), delegating all other values (including `null`, arrays, primitives, functions, class instances, and Proxies) to `normalizeDiagnosticAttributes` so `DiagnosticsError('INVALID_DIAGNOSTIC_VALUE')` is thrown consistently with `{ cause: DiagnosticValueError }` and matching details." | `packages/plugin-interaction/src/tool-host.ts` lines 573–578 remove `attributes === null` from the omitted guard and remove the manual non-object/array branch, delegating every non-`undefined` input directly to `normalizeDiagnosticAttributes`. `packages/plugin-interaction/tests/tools.test.ts` lines 1385–1427 assert `DiagnosticsError('INVALID_DIAGNOSTIC_VALUE')` and `cause instanceof DiagnosticValueError` across `[null, ['arr'], 'str', 42, true, Symbol('sym'), () => {}, new Date()]` (plus exact `details` for `null`). | **PASS** (code audit, `tools.test.ts`, and side-by-side parity probe vs `HostDiagnostics` across `null`, arrays, primitives, `bigint`, functions, `Date`, and `undefined`/omitted) |
| AC 2 | "Wrapping `DiagnosticValueError` in `tagToolAttributes` catches non-JSON-safe `error.details` and falls back to `{ path: 'attributes', issue: 'INVALID_DIAGNOSTIC_VALUE' }` while preserving `{ cause: error }`, matching `packages/runtime-cordis/src/host-diagnostics.ts` (and keeping `DiagnosticValueError` thrown directly by an `input.attributes` getter propagating verbatim)." | `packages/plugin-interaction/src/tool-host.ts` lines 579–598 mirror `packages/runtime-cordis/src/host-diagnostics.ts` lines 153–172 verbatim: catch construction failure when forwarding `error.details` into `new DiagnosticsError(...)` and fall back to `{ path: 'attributes', issue: 'INVALID_DIAGNOSTIC_VALUE' }` with `{ cause: error }`. Because `toolDiagnostics` lines 197 and 215 evaluate `Reflect.get(input, 'attributes')` before calling `tagToolAttributes`, a `DiagnosticValueError` thrown directly by `input.attributes` bypasses `tagToolAttributes` and propagates verbatim (matching `HostDiagnostics`). | **PASS** (code audit, `tools.test.ts` lines 1429–1508, and parity probe covering Proxy trap with Symbol `details`, throwing `details` getter, non-`DiagnosticValueError` Proxy trap, and direct `input.attributes` getter) |
| AC 3 | "Both `toolContext.diagnostics.emit` and `toolContext.diagnostics.reportFault` reject `attributes: null` and safely wrap poisoned `DiagnosticValueError.details` with `contractCode: 'INVALID_DIAGNOSTIC_VALUE'`." | Both `toolDiagnostics.emit` (line 197) and `toolDiagnostics.reportFault` (line 215) route through `tagToolAttributes`. In `emit`, `DiagnosticsError('INVALID_DIAGNOSTIC_VALUE')` is thrown without emitting an event; in `reportFault`, `HostDiagnostics.reportFault` catches the `DiagnosticsError`, records `nodebraid.diagnostics.fault-reporting.fault` with `contractCode: 'INVALID_DIAGNOSTIC_VALUE'`, and preserves `AggregateError([originalError, DiagnosticsError])`. | **PASS** (verified in `tools.test.ts` lines 1385–1477 and side-by-side parity probe) |
| AC 4 | "Regression tests in `packages/plugin-interaction/tests/tools.test.ts` cover `attributes: null`, poisoned `DiagnosticValueError.details` (Proxy trap vs direct `input.attributes` getter), and `cause` preservation on non-record attributes, and `bun run check` passes." | `packages/plugin-interaction/tests/tools.test.ts` lines 1385–1508 add all specified regression coverage for both `emit` and `reportFault`. Targeted checks passed at head `0b6bbfb0e9898f557941f2f61652764ff8c33714`; full `bun run check` remains gated on managed `agents:run verify`. | **PASS (code & tests)** / **PENDING `agents:run verify` for full `bun run check`** |

### Findings Summary

- **Missing / Partial Requirements:** None in the patch. (Note: full repository `bun run check` is outside this read-only review pass and must pass under `agents:run verify` before delivery.)
- **Scope Creep:** None. Diff is strictly scoped to `tagToolAttributes` in `packages/plugin-interaction/src/tool-host.ts` and the corresponding diagnostics boundary test in `packages/plugin-interaction/tests/tools.test.ts`.
- **Blocking Findings:** None.
- **Non-Blocking Observations:**
  1. In `packages/plugin-interaction/tests/tools.test.ts` lines 1400–1406, `error.details` is explicitly asserted only for `invalidAttributes === null` within the `nonRecordValues` loop; the remaining non-record types assert `code`, `message`, and `cause instanceof DiagnosticValueError` (the independent parity probe confirmed exact `details` equality with `HostDiagnostics` across all non-record types).
  2. Full `bun run check` (referenced in AC 4) was not executed during this read-only pass; targeted verification executed at `0b6bbfb0e9898f557941f2f61652764ff8c33714` passed:
     - `bun test packages/plugin-interaction/tests/tools.test.ts` — 16 pass, 0 fail (411 expects)
     - `bun test packages/plugin-interaction/tests` — 542 pass, 0 fail across 27 files (5122 expects)
     - `bun run --filter '@nodebraid/plugin-interaction' typecheck:self` — passed (`tsgo --noEmit`, 0 errors)
     - Independent side-by-side parity probe comparing `toolContext.diagnostics` vs `HostDiagnostics` for omitted/`undefined`, `null`, arrays, primitives, `bigint`, functions, `Date`, poisoned Proxy `DiagnosticValueError.details`, throwing `details` getter, non-`DiagnosticValueError` Proxy trap, and direct `input.attributes` getter — all assertions passed.

### Independent PR Risk Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime validation in packages/plugin-interaction/src/tool-host.ts (packages/*/src/ enforces a minimum medium floor) to tighten toolContext.diagnostics attribute handling so attributes: null is rejected and poisoned DiagnosticValueError.details is safely wrapped to match HostDiagnostics (#326). No public TypeScript contract or sensitive security/build/workflow boundary changes, though runtime callers previously passing untyped null attributes will now receive DiagnosticsError('INVALID_DIAGNOSTIC_VALUE') or faultReportingFault instead of silent acceptance.",
  "evidence": "Verified at head 0b6bbfb0e9898f557941f2f61652764ff8c33714 (tree 2e89c824ccfcaab3294a5ac995947db0ab295e85, patch SHA-256 bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01): tagToolAttributes mirrors packages/runtime-cordis/src/host-diagnostics.ts lines 151-172; bun test packages/plugin-interaction/tests/tools.test.ts (16/16 pass), bun test packages/plugin-interaction/tests (542/542 pass across 27 files), @nodebraid/plugin-interaction typecheck:self passed, and independent side-by-side parity probe against HostDiagnostics passed for all Issue #396 scenarios. Full bun run check remains to be verified by agents:run verify.",
  "rollback": "Revert commit 0b6bbfb0e9898f557941f2f61652764ff8c33714 (git revert 0b6bbfb0e9898f557941f2f61652764ff8c33714). The change is confined to stateless synchronous validation in tagToolAttributes and unit tests with no persisted state, schema, or external side effects; rollback is clean and reversible."
}
```