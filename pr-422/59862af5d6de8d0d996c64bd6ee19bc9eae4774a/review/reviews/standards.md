## Independent Standards Code Review — Issue #421 (`feat/issue-421`)

- **Reviewed Identity**:
  - `base`: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
  - `head`: `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`
  - `tree`: `1bc8481122adbf6ab4dea91a93c5b37a2d17c8a7`
  - `patch` (binary SHA-256): `5111039dc1d7195c0f0e8d1b789dc8aa9a4732b109bfeda1c38a066e9188820d`
  - Changed files: `packages/document/src/document.ts`, `packages/document/tests/capture.test.ts`
- **Verdict**: `PASSED` (`ponytail-review`: `Verdict: Ship.`)

### What this change does
`captureCodec` now rejects `Array` instances with `CanvasDocumentError('INVALID_CODEC', 'Document data codec must be an object.')` before reading `format`, `encode`, or `decode`. A regression test verifies that both `serializeCanvasDocument` and `deserializeCanvasDocument` reject expando arrays and arrays with throwing getters without invoking those getters.

### Consistency & Standards Check
- **Record validator consistency (`packages/document/src/document.ts`)**: Confirmed all five object/record validators in the module consistently reject `Array` instances:
  - `captureCodec` (`packages/document/src/document.ts:105`)
  - `captureMigrations` `options` (`packages/document/src/document.ts:129`) and `rawMigrations` (`packages/document/src/document.ts:137`)
  - `migrateEnvelope` returned envelope (`packages/document/src/document.ts:206, 217, 227`, with `try/catch` wrapping for ADR-0114 migration errors)
  - `requireRecord` (`packages/document/src/document.ts:407`)
- **Boundary behavior & callers (`principle-boundary-discipline`, `principle-laziness-protocol`)**: `Array.isArray(value)` rejects arrays, array subclasses, and proxies wrapping arrays in O(1) without invoking proxy traps or property getters, while still permitting class-based and `Object.create(null)` codecs (preserving `Reflect.apply` receiver semantics at `packages/document/src/document.ts:119-120`). Checked all repository callers (`benchmarks/graph-fixtures.ts`, `examples/app/src/example-runtime/example-data-codec.ts`, `tests/boundary-reads.test.ts`, `packages/document/tests/*.test.ts`); none pass array codecs. Assumed load: single-document serialize/deserialize up to 10k+ entities (`ADR-0114` / `benchmarks/README.md`); one O(1) check per call outside entity loops has negligible cost.
- **Documented standards & Fowler smell baseline**: Zero hard violations of `AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`, `ADR-0084`, or `ADR-0114`. Keeping the 1-line inline guard in `packages/document/src/document.ts:105` instead of extracting a tiny helper across untouched lines follows `ponytail` / `principle-laziness-protocol`.

### Findings

#### Blocking (Must fix / Should fix)
None.

#### Non-blocking (Nice to have / Judgement calls)
1. **Repeated `try/catch` boilerplate in test** (`packages/document/tests/capture.test.ts:529-553`, *Nice to have / Lean; possible mild Duplicated Code*)
   - **What this is:** The test verifies that `serializeCanvasDocument` and `deserializeCanvasDocument` both throw `INVALID_CODEC` for array candidates.
   - **Problem:** Two manual `try/catch` blocks repeat 24 lines of capture-and-assert boilerplate. Unlike `packages/document/tests/capture.test.ts:327-425` (which catches falsy non-Error thrown values to check exact `Object.is` identity), this test only matches an error shape, where the rest of the file (`packages/document/tests/capture.test.ts:138-175, 310`) uses `expect(() => ...).toThrow(expect.objectContaining(...))`.
   - **Fix:** Replace both `try/catch` blocks with `expect(() => ...).toThrow(expect.objectContaining(...))`.
   - **If we skip it:** No functional issue; failure detection still works if no error or a different error is thrown.

2. **Exact error message prose assertion** (`packages/document/tests/capture.test.ts:539, 551`, *Judgement call under `principle-test-behavior-not-implementation`*)
   - **What this is:** Both assertions match the exact prose `message: 'Document data codec must be an object.'` alongside `domain: 'document'` and `code: 'INVALID_CODEC'`.
   - **Problem:** `packages/document/README.md` and other tests (`packages/document/tests/index.test.ts:310-316`, `packages/document/tests/capture.test.ts:138-175, 310`) treat `domain` and `code` as contractual rather than exact wording. Both `expandoArrayCodec` (which would otherwise succeed) and `throwingArrayCodec` (which would otherwise throw plain `Error` and increment `getterReads`) already prove rejection happens before property reads without pinning the prose string.
   - **Fix:** Assert `{ domain: 'document', code: 'INVALID_CODEC' }` unless the originating spec intentionally pins exact wording.
   - **If we skip it:** Minor maintenance coupling if error copy is ever reworded; no correctness risk.

- **Lean:** `-14 lines possible.` (test boilerplate only)
- **Checks observed at `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`:** `bun test packages/document/tests/` (112 pass, 0 fail), `bunx oxlint packages/document/src/document.ts packages/document/tests/capture.test.ts` (0 warnings, 0 errors), `bunx prettier --check packages/document/src/document.ts packages/document/tests/capture.test.ts` (clean), `bunx tsgo --noEmit -p packages/document/tsconfig.json` (exit 0), `git diff --check` (clean).
- **Not checked:** Full `bun run check` and cross-workspace `tests/boundary-reads.test.ts` (requires building workspace `dist/` artifacts, outside read-only review scope).

### PR Risk Assessment (`pr-risk`)
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework runtime validation in packages/document/src/document.ts (which carries a medium path floor under pr-risk) to reject Array instances in captureCodec before reading codec properties, matching all other record validators in the module. Valid non-array object, class, and non-array Proxy codecs are unaffected.",
    "evidence": "Inspected diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..59862af5d6de8d0d996c64bd6ee19bc9eae4774a, all five object validators in packages/document/src/document.ts (lines 105, 129, 137, 206-233, 407), packages/document/tests/capture.test.ts (lines 508-555), and repository callers; read-only checks at head 59862af5d6de8d0d996c64bd6ee19bc9eae4774a passed: bun test packages/document/tests/ (112/112), oxlint (0 errors/warnings), prettier --check, and tsgo --noEmit -p packages/document/tsconfig.json. Full bun run check pending verification stage.",
    "rollback": "Revert commit 59862af5d6de8d0d996c64bd6ee19bc9eae4774a with git revert; stateless input-validation change with no persisted format or state side effects."
  }
}
```