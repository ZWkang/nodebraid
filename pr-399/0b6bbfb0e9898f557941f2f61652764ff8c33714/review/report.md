# Verification report

Run: issue-396-r1-20261221 · ZWkang/nodebraid · issue #396

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `0b6bbfb0e9898f557941f2f61652764ff8c33714`
- Reviewed local head: `0b6bbfb0e9898f557941f2f61652764ff8c33714`
- Tree: `2e89c824ccfcaab3294a5ac995947db0ab295e85`
- Complete binary patch SHA-256: `bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public runtime plugin implementation under packages/plugin-interaction/src/tool-host.ts (path floor: medium) and tightens runtime validation behavior for InteractionToolContext.diagnostics so attributes: null is rejected with DiagnosticsError('INVALID_DIAGNOSTIC_VALUE') instead of coerced to { toolId }, non-plain-record errors attach cause: DiagnosticValueError, and poisoned DiagnosticValueError.details fall back safely. Aligns with the existing PluginDiagnostics / HostDiagnostics contract without changing TypeScript signatures, exports, permissions, or persistence.
- spec: medium — Modifies public framework runtime validation in packages/plugin-interaction/src/tool-host.ts (packages/*/src/ enforces a minimum medium floor) to tighten toolContext.diagnostics attribute handling so attributes: null is rejected and poisoned DiagnosticValueError.details is safely wrapped to match HostDiagnostics (#326). No public TypeScript contract or sensitive security/build/workflow boundary changes, though runtime callers previously passing untyped null attributes will now receive DiagnosticsError('INVALID_DIAGNOSTIC_VALUE') or faultReportingFault instead of silent acceptance.
- packages/plugin-interaction/src/tool-host.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public runtime plugin implementation under packages/plugin-interaction/src/tool-host.ts (path floor: medium) and tightens runtime validation behavior for InteractionToolContext.diagnostics so attributes: null is rejected with DiagnosticsError('INVALID_DIAGNOSTIC_VALUE') instead of coerced to { toolId }, non-plain-record errors attach cause: DiagnosticValueError, and poisoned DiagnosticValueError.details fall back safely. Aligns with the existing PluginDiagnostics / HostDiagnostics contract without changing TypeScript signatures, exports, permissions, or persistence.

Evidence: Verified clean git identity (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 0b6bbfb0e9898f557941f2f61652764ff8c33714, tree 2e89c824ccfcaab3294a5ac995947db0ab295e85, patch sha256 bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01). Audited tool-host.ts against host-diagnostics.ts, diagnostic-value.ts, diagnostics-error.ts, and repo-wide callers (no production attributes: null callers found). Passed targeted read-only checks: bun test packages/plugin-interaction/tests (542 pass, 0 fail), bun test packages/runtime-cordis/tests/lifecycle-hardening.test.ts (10 pass, 0 fail), @nodebraid/plugin-interaction typecheck:self, oxlint, prettier --check, and git diff --check.

Rollback: Revert commit 0b6bbfb0e9898f557941f2f61652764ff8c33714 (2 files: packages/plugin-interaction/src/tool-host.ts and packages/plugin-interaction/tests/tools.test.ts); pure in-memory runtime validation logic with no persistent state, migration, or external side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework runtime validation in packages/plugin-interaction/src/tool-host.ts (packages/*/src/ enforces a minimum medium floor) to tighten toolContext.diagnostics attribute handling so attributes: null is rejected and poisoned DiagnosticValueError.details is safely wrapped to match HostDiagnostics (#326). No public TypeScript contract or sensitive security/build/workflow boundary changes, though runtime callers previously passing untyped null attributes will now receive DiagnosticsError('INVALID_DIAGNOSTIC_VALUE') or faultReportingFault instead of silent acceptance.

Evidence: Verified at head 0b6bbfb0e9898f557941f2f61652764ff8c33714 (tree 2e89c824ccfcaab3294a5ac995947db0ab295e85, patch SHA-256 bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01): tagToolAttributes mirrors packages/runtime-cordis/src/host-diagnostics.ts lines 151-172; bun test packages/plugin-interaction/tests/tools.test.ts (16/16 pass), bun test packages/plugin-interaction/tests (542/542 pass across 27 files), @nodebraid/plugin-interaction typecheck:self passed, and independent side-by-side parity probe against HostDiagnostics passed for all Issue #396 scenarios. Full bun run check remains to be verified by agents:run verify.

Rollback: Revert commit 0b6bbfb0e9898f557941f2f61652764ff8c33714 (git revert 0b6bbfb0e9898f557941f2f61652764ff8c33714). The change is confined to stateless synchronous validation in tagToolAttributes and unit tests with no persisted state, schema, or external side effects; rollback is clean and reversible.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #396: fix(plugin-interaction): align toolDiagnostics attribute validation with PluginDiagnostics for null and poisoned DiagnosticValueError

### fix-tag-tool-attributes

tagToolAttributes only treats undefined as omitted, delegates non-undefined inputs to normalizeDiagnosticAttributes preserving cause, and safely wraps non-JSON-safe DiagnosticValueError.details with fallback details matching HostDiagnostics.

Dependencies: none

### add-regression-tests

Regression tests in packages/plugin-interaction/tests/tools.test.ts cover attributes: null, poisoned DiagnosticValueError.details (Proxy vs direct input.attributes getter), and cause preservation for emit and reportFault.

Dependencies: fix-tag-tool-attributes

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards + Ponytail + PR Risk Review (Round 1) — Issue #396

**Status:** `PASSED`

### Verified Immutable Identity
- **Base (merge-base verified):** `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- **Head:** `0b6bbfb0e9898f557941f2f61652764ff8c33714`
- **Tree:** `2e89c824ccfcaab3294a5ac995947db0ab295e85`
- **Binary Patch SHA-256:** `bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01`
- **Working tree:** clean (`git status --porcelain=v1` empty before and after checks)
- **Changed files (2):**
  - `packages/plugin-interaction/src/tool-host.ts` (+18 / -13)
  - `packages/plugin-interaction/tests/tools.test.ts` (+92 / -3)

---

### Standards Review

- **Documented standards (`AGENTS.md`, `CONTEXT.md`, ADR-0028, ADR-0030, ADR-0097, `docs/agents/principles.md`):** No hard violations.
  - Commit message uses Conventional Commits with `Refs #396`.
  - Formatting (`prettier --check`), linting (`oxlint`), diff hygiene (`git diff --check`), and TypeScript typechecking (`@nodebraid/plugin-interaction typecheck:self`) all pass.
  - `principle-boundary-discipline` & `principle-fix-root-causes`: `tagToolAttributes` (`packages/plugin-interaction/src/tool-host.ts:573-600`) removes its divergent `attributes === null` coercion and manual `typeof`/`Array.isArray` pre-check so every non-`undefined` value flows through `normalizeDiagnosticAttributes`, matching `HostDiagnostics.#emit` (`packages/runtime-cordis/src/host-diagnostics.ts:148-173`) and ADR-0028 error propagation.
  - `principle-test-behavior-not-implementation`: Tests in `packages/plugin-interaction/tests/tools.test.ts:1385-1508` exercise the public `InteractionToolContext.diagnostics` (`emit` and `reportFault`) seam and assert observable `DiagnosticsError` fields (`code`, `message`, `details`, `cause`), emitted event counts, and `faultReportingFault` / `AggregateError` envelopes.
- **Blocking findings:** None.
- **Non-blocking findings (judgement calls):**
  1. **Possible Duplicated Code** (`packages/plugin-interaction/src/tool-host.ts:579-597` vs. `packages/runtime-cordis/src/host-diagnostics.ts:153-171`): Both sites wrap `DiagnosticValueError` into `DiagnosticsError('INVALID_DIAGNOSTIC_VALUE', 'Diagnostic Event attributes must be JSON-safe.', error.details, { cause: error })` with an identical fallback to `{ path: 'attributes', issue: 'INVALID_DIAGNOSTIC_VALUE' }` when `error.details` is not JSON-safe. Keeping this 16-line wrap local is a reasonable tradeoff here because `@nodebraid/core` re-exports `*` from `@nodebraid/diagnostics` (`packages/core/src/index.ts:2`), so adding a shared helper to `@nodebraid/diagnostics` would widen the public API surface (ADR-0030, `principle-laziness-protocol`). Future edits to the fallback message or details must update both sites.

---

### Ponytail Review

**What this change does:** `tagToolAttributes` in `packages/plugin-interaction/src/tool-host.ts` now routes all non-`undefined` tool diagnostic attributes (including `null`, arrays, and primitives) through `normalizeDiagnosticAttributes`, and adds a fallback guard when a Proxy throws a `DiagnosticValueError` with non-JSON-safe `details`. This brings `toolDiagnostics` (`InteractionToolContext.diagnostics`) in line with `HostDiagnostics` (`PluginDiagnostics`) for both `emit` and `reportFault`, and adds regression coverage in `packages/plugin-interaction/tests/tools.test.ts`.

**Must fix:** None.

**Should fix:** None.

**Nice to have:**
1. **Shared wrapping logic exists in two packages** (`packages/plugin-interaction/src/tool-host.ts:579-597` and `packages/runtime-cordis/src/host-diagnostics.ts:153-171`)
   - **What this is:** The `try/catch` that converts `DiagnosticValueError` into `DiagnosticsError` (falling back to safe `details` if `error.details` itself is poisoned) is duplicated verbatim across `tool-host.ts` and `host-diagnostics.ts`.
   - **Problem:** If the message or fallback `details` contract changes later, one site could drift out of sync.
   - **Fix:** Leave as-is for this PR to avoid widening `@nodebraid/diagnostics` / `@nodebraid/core` public exports; only consolidate if a third `PluginDiagnostics` wrapper is ever added.
   - **If we skip it:** Minor maintenance tax of keeping two 16-line blocks aligned, already guarded by parallel tests in `tools.test.ts` and `lifecycle-hardening.test.ts`.

**Verdict:** Ship.
**Assumed load & verification:** Interactive browser canvas with custom tools emitting occasional diagnostic events/faults; no retained state, single-pass caller attribute inspection preserved, no `attributes: null` production callers in repo.
**Checks run at `0b6bbfb0e9898f557941f2f61652764ff8c33714`:**
- `bun test packages/plugin-interaction/tests` — 542 pass, 0 fail (27 files)
- `bun test packages/runtime-cordis/tests/lifecycle-hardening.test.ts` — 10 pass, 0 fail (1 file)
- `bun run --filter '@nodebraid/plugin-interaction' typecheck:self` — passed
- `bunx oxlint packages/plugin-interaction/src/tool-host.ts packages/plugin-interaction/tests/tools.test.ts` — 0 warnings, 0 errors
- `bunx prettier --check packages/plugin-interaction/src/tool-host.ts packages/plugin-interaction/tests/tools.test.ts` — clean
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD` — clean
**Not checked:** Full monorepo `bun run check`, workspace declaration build (`test:artifacts`), and browser suites (reserved for managed `agents:run verify`).

---

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public runtime plugin implementation under packages/plugin-interaction/src/tool-host.ts (path floor: medium) and tightens runtime validation behavior for InteractionToolContext.diagnostics so attributes: null is rejected with DiagnosticsError('INVALID_DIAGNOSTIC_VALUE') instead of coerced to { toolId }, non-plain-record errors attach cause: DiagnosticValueError, and poisoned DiagnosticValueError.details fall back safely. Aligns with the existing PluginDiagnostics / HostDiagnostics contract without changing TypeScript signatures, exports, permissions, or persistence.",
  "evidence": "Verified clean git identity (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 0b6bbfb0e9898f557941f2f61652764ff8c33714, tree 2e89c824ccfcaab3294a5ac995947db0ab295e85, patch sha256 bdcf014e6d22bb07eb8af804a542194c5582723dbf778894cc184cc043e30c01). Audited tool-host.ts against host-diagnostics.ts, diagnostic-value.ts, diagnostics-error.ts, and repo-wide callers (no production attributes: null callers found). Passed targeted read-only checks: bun test packages/plugin-interaction/tests (542 pass, 0 fail), bun test packages/runtime-cordis/tests/lifecycle-hardening.test.ts (10 pass, 0 fail), @nodebraid/plugin-interaction typecheck:self, oxlint, prettier --check, and git diff --check.",
  "rollback": "Revert commit 0b6bbfb0e9898f557941f2f61652764ff8c33714 (2 files: packages/plugin-interaction/src/tool-host.ts and packages/plugin-interaction/tests/tools.test.ts); pure in-memory runtime validation logic with no persistent state, migration, or external side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
