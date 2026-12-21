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