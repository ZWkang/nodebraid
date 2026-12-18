# Spec Code Review Report — Issue #335 (`@nodebraid/diagnostics`)

- **Axis:** Spec (`code-review` Spec axis + `pr-risk`)
- **Verdict:** `passed`
- **Issue Spec:** `<LOCAL_STATE>` (`ZWkang/nodebraid#335`, open, no discussion comments)

## Verified Revision Identity

- **Worktree:** `<WORKSPACE>`
- **Base / Merge-Base:** `3cd3234b604ce51bd162fbfcdc1c156254332fa8` (verified match)
- **Head:** `f29efb00787e762cc4e5a0d752c7ef4af79aa229` (verified match; single commit `fix(diagnostics): guard empty own symbol list against Array.prototype[0]`)
- **Tree:** `a5cc3d2684be45b6a3a91d410f3d8b1b0aea21ff` (verified match)
- **Canonical Binary Patch SHA-256:** `982b3024c89e4a9fc4ba55373912d69c347b33591d28cb3069cfe7991479ae29` (verified match via `patchDigest('3cd3234b604ce51bd162fbfcdc1c156254332fa8', 'HEAD')`)
- **Working Tree:** Clean (`git status --porcelain=v1` empty; `git diff --check` clean)
- **Changed Files (`git diff --name-status`):**
  - `M packages/diagnostics/src/diagnostic-value.ts` (+3 / -2)
  - `M packages/diagnostics/tests/index.test.ts` (+67 / -0)

## AC-by-AC Verification

1. **AC 1 — Success without own symbol keys under `Array.prototype[0]` pollution:** **Pass**
   - *Spec:* "`normalizeDiagnosticAttributes()`, `copyAndFreezeDiagnosticDetails()`, and `NodeBraidError` subclasses succeed on objects and arrays without own symbol keys even when `Array.prototype[0]` is defined (with a truthy non-symbol or symbol value)."
   - *Code:* `packages/diagnostics/src/diagnostic-value.ts:65-72` checks `const ownSymbols = Object.getOwnPropertySymbols(value); if (ownSymbols.length > 0)` before reading `ownSymbols[0]!`. All three entry points (`normalizeDiagnosticAttributes`, internal `copyAndFreezeDiagnosticDetails`, and `NodeBraidError` constructor) route through `normalizeDiagnosticRecord()` -> `copyAndFreezeDiagnosticValue()`.
   - *Runtime check:* Executed the Issue #335 reproduction command and an extended verification script at HEAD with `Array.prototype[0]` set to `'polluted'` and `Symbol('polluted')` across `normalizeDiagnosticAttributes`, `copyAndFreezeDiagnosticDetails`, `DiagnosticsError`, and a custom `NodeBraidError` subclass on empty/non-empty objects and arrays; all returned frozen normalized values.
2. **AC 2 — Own symbol keys still rejected with `DiagnosticValueError`:** **Pass**
   - *Spec:* "Objects and arrays that actually define an own symbol key still fail with `DiagnosticValueError` (`issue: 'SYMBOL_KEY'`, `receivedKey: String(symbolKey)`)."
   - *Code & Runtime:* When `ownSymbols.length > 0`, `ownSymbols[0]` is always an own symbol element (shadowing `Array.prototype[0]`) and throws `DiagnosticValueError` with `{ path, issue: 'SYMBOL_KEY', receivedKey: String(symbolKey) }`. Verified on plain records and arrays (including via `copyAndFreezeDiagnosticDetails` / `NodeBraidError` subclass) with distinct `Symbol('own')` vs `Symbol('polluted')`.
3. **AC 3 — Regression tests and cleanup:** **Pass**
   - *Spec:* "Regression tests in `packages/diagnostics/tests/` cover both cases (cleaning up `Array.prototype[0]` in `finally`)."
   - *Code:* `packages/diagnostics/tests/index.test.ts:609-674` tests both `'polluted'` and `Symbol('polluted')` on `Array.prototype[0]`, covering `normalizeDiagnosticAttributes`, `DiagnosticsError`, a custom `NodeBraidError` subclass (exercising internal `copyAndFreezeDiagnosticDetails` via the public seam per ADR 0030), and own-symbol rejection for both plain records and arrays, restoring or deleting `Array.prototype[0]` inside `finally` on every iteration.

## Spec Findings

- **(a) Missing or partial requirements:** None. Independent grep across `packages/*/src/` and `src/` also confirmed `packages/diagnostics/src/diagnostic-value.ts:65` was the single unchecked `[0]` indexing site on `Object.getOwnPropertySymbols(...)`, `Reflect.ownKeys(...)`, or `Object.keys(...)`.
- **(b) Scope creep:** None. Changes are strictly limited to the `ownSymbols.length > 0` guard and its regression test.
- **(c) Wrong implementation / weakened assertions:** None. Zero existing test lines or assertions were modified or deleted. (Non-blocking note: the new regression test asserts `.toEqual(...)` rather than also asserting `Object.isFrozen(...)` under `Array.prototype[0]` pollution, though freezing is unchanged, covered by existing tests, and verified true at runtime.)

## Observed Read-Only Checks (at `f29efb00787e762cc4e5a0d752c7ef4af79aa229`)

- `bun test packages/diagnostics/tests/`: **36 pass, 0 fail** (209 `expect()` calls across 4 files, including the new regression test).
- Issue #335 reproduction script (`normalizeDiagnosticAttributes({})` + `new DiagnosticsError('INVALID_EVENT', 'msg', { a: 1 })` with `Array.prototype[0] = "polluted"`): **passed** (both returned frozen objects).
- Extended AC runtime verification (`'polluted'` and `Symbol('polluted')` across `normalizeDiagnosticAttributes`, `copyAndFreezeDiagnosticDetails`, `DiagnosticsError`, custom `NodeBraidError` subclass, and own-symbol rejection on objects/arrays): **passed**.
- `bunx tsgo --noEmit -p packages/diagnostics/tsconfig.json`: **passed** (exit 0).

## `pr-risk`

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/diagnostics/src/diagnostic-value.ts (packages/*/src/ has a minimum risk floor of medium under pr-risk). Although the diff is a 3-line guard with no public API signature change, it alters runtime validation behavior in the shared leaf @nodebraid/diagnostics package used by normalizeDiagnosticAttributes and all NodeBraidError subclasses, warranting focused human review (quick-human route).",
  "evidence": "Reviewed commit f29efb00787e762cc4e5a0d752c7ef4af79aa229 (base 3cd3234b604ce51bd162fbfcdc1c156254332fa8, tree a5cc3d2684be45b6a3a91d410f3d8b1b0aea21ff, canonical patch SHA-256 982b3024c89e4a9fc4ba55373912d69c347b33591d28cb3069cfe7991479ae29) touching only packages/diagnostics/src/diagnostic-value.ts and packages/diagnostics/tests/index.test.ts with no weakened existing assertions. Verified bun test packages/diagnostics/tests/ (36 pass, 0 fail, 209 expect calls), bunx tsgo --noEmit -p packages/diagnostics/tsconfig.json (exit 0), and Issue #335 runtime reproduction/AC checks under non-symbol and symbol Array.prototype[0] pollution; audited packages/*/src/ and src/ confirming no other unchecked [0] reflection-key indexing sites.",
  "rollback": "Revert commit f29efb00787e762cc4e5a0d752c7ef4af79aa229 via git revert; pure in-memory runtime guard and unit test change with no persisted state, schema, dependency, or irreversible side effects."
}
```