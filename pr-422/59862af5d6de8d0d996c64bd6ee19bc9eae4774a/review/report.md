# Verification report

Run: issue-421-r1-20261221 · ZWkang/nodebraid · issue #421

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Published head: `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`
- Reviewed local head: `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`
- Tree: `1bc8481122adbf6ab4dea91a93c5b37a2d17c8a7`
- Complete binary patch SHA-256: `1053369e546ecd9bf285afef6ab0525a11754a901a8d94c8e7df136c2c256c4f`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework runtime validation in packages/document/src/document.ts (packages/*/src/ medium path floor) to reject Array instances in captureCodec before reading codec properties.
- spec: medium — Modifies public runtime input validation in packages/document/src/document.ts (packages/*/src/ medium path floor) so Array instances are rejected with CanvasDocumentError(INVALID_CODEC) before reading properties.
- packages/document/src/document.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework runtime validation in packages/document/src/document.ts (packages/*/src/ medium path floor) to reject Array instances in captureCodec before reading codec properties.

Evidence: Reviewed diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..59862af5d6de8d0d996c64bd6ee19bc9eae4774a (tree 1bc8481122adbf6ab4dea91a93c5b37a2d17c8a7, patch 1053369e546ecd9bf285afef6ab0525a11754a901a8d94c8e7df136c2c256c4f) against Issue #421 and ADR-0084; packages/document unit tests (112/112), oxlint, prettier, and tsgo passed.

Rollback: Revert commit 59862af5d6de8d0d996c64bd6ee19bc9eae4774a; stateless input-validation change with no persisted format or state side effects.

### spec risk: medium

Impact and reasoning: Modifies public runtime input validation in packages/document/src/document.ts (packages/*/src/ medium path floor) so Array instances are rejected with CanvasDocumentError(INVALID_CODEC) before reading properties.

Evidence: Reviewed diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..59862af5d6de8d0d996c64bd6ee19bc9eae4774a (tree 1bc8481122adbf6ab4dea91a93c5b37a2d17c8a7, patch 1053369e546ecd9bf285afef6ab0525a11754a901a8d94c8e7df136c2c256c4f) against Issue #421 and ADR-0084; 112/112 packages/document tests passed.

Rollback: Revert commit 59862af5d6de8d0d996c64bd6ee19bc9eae4774a to restore prior captureCodec validation.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

fix(document): reject Array instances in captureCodec consistently with other document record validators

### guard-capture-codec

captureCodec rejects Array instances with CanvasDocumentError(INVALID_CODEC) before property reads

Dependencies: none

### regression-tests

serializeCanvasDocument and deserializeCanvasDocument Array codec tests pass

Dependencies: guard-capture-codec

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review — Issue #421

### Review Identity
- **Base:** `655a38f45e10ef712a43b27cd86a4110e0d58aca` (merge-base confirmed)
- **Head:** `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`
- **Tree:** `1bc8481122adbf6ab4dea91a93c5b37a2d17c8a7`
- **Binary Patch SHA-256:** `5111039dc1d7195c0f0e8d1b789dc8aa9a4732b109bfeda1c38a066e9188820d`
- **Changed Files:**
  - `packages/document/src/document.ts` (+1/-1)
  - `packages/document/tests/capture.test.ts` (+49/-0)
- **Spec Sources:** Archived Issue #421 (`open`, 0 comments at `2026-12-21T17:07:01.632Z`; live GitHub refresh not performed in read-only subagent), `docs/adr/0084-serialize-complete-documents-with-application-data-codecs.md`, `CONTEXT.md`.

### Verdict
**PASSED**

### Spec Findings
- **(a) Missing or partial requirements:** None in implementation or regression tests. Note that AC #2 includes "`bun run check` passes", which is owned by the managed `agents:run verify` gate and has not yet been executed in this read-only review (direct package test execution passed; see below).
- **(b) Scope creep:** None. Changes are strictly confined to the `Array.isArray(value)` guard in `captureCodec` and its dedicated regression test.
- **(c) Wrong or inconsistent implementation:** None. `captureCodec()` now matches `captureMigrations`, `migrateEnvelope`, and `requireRecord` in `packages/document/src/document.ts`, preserves ADR-0084's `INVALID_CODEC` contract, and aligns with `CONTEXT.md` terminology (`Document`, `Canvas Snapshot`, `Serialized Document`).

### Acceptance-Criteria Checklist
1. **AC 1 — MET:**
   - *Spec:* "`captureCodec()` rejects `Array` instances immediately with `CanvasDocumentError('INVALID_CODEC', 'Document data codec must be an object.')` without reading expando properties."
   - *Implementation:* `packages/document/src/document.ts` (`captureCodec`, lines 104–107) checks `if (typeof value !== 'object' || value === null || Array.isArray(value))` and immediately throws `new CanvasDocumentError('INVALID_CODEC', 'Document data codec must be an object.')` before reading `value.format`, `value.encode`, or `value.decode`. Both `serializeCanvasDocument` (line 29) and `deserializeCanvasDocument` (line 62) call `captureCodec(codec)` as their first operation. `Array.isArray()` handles plain arrays, array subclasses, cross-realm arrays, and proxies around arrays without invoking property getters.
2. **AC 2 — MET (unit tests verified; full `bun run check` pending `agents:run verify`):**
   - *Spec:* "Regression tests cover `serializeCanvasDocument` and `deserializeCanvasDocument` with Array codecs (including throwing expando getters) and `bun run check` passes."
   - *Implementation:* `packages/document/tests/capture.test.ts` (lines 508–555) tests both `serializeCanvasDocument` and `deserializeCanvasDocument` with an expando Array codec (`Object.assign([], { format, encode, decode })`) and a `[]` with throwing `format`/`encode`/`decode` getters, asserting `{ domain: 'document', code: 'INVALID_CODEC', message: 'Document data codec must be an object.' }` and `getterReads === 0`.
   - *Observed Check:* Read-only `bun test ./tests` in `packages/document` at `59862af5d6de8d0d996c64bd6ee19bc9eae4774a` passed: **112 pass, 0 fail, 466 expect() calls across 4 files**. Full `bun run check` remains required during `agents:run verify`.

---

## PR Risk Classification (`pr-risk`)

- **Level:** `medium`
- **Route:** `quick-human` (focused human review of the affected boundary behavior, then human merge; `autoMergeCandidate: false`)
- **Factors:**
  1. **Path floor (`medium`):** Modifies public framework implementation `packages/document/src/document.ts` (`packages/*/src/` carries a minimum floor of `medium`; `packages/document/tests/capture.test.ts` has no floor).
  2. **Public boundary behavior change:** Tightens runtime validation at the public `serializeCanvasDocument` and `deserializeCanvasDocument` API boundary (also re-exported via `@nodebraid/core`) so `Array` instances with expando codec properties are rejected with `CanvasDocumentError('INVALID_CODEC')` instead of accepted. Legitimate non-array object codecs are unaffected.
  3. **Low blast radius & clear alignment:** Single-line `Array.isArray(value)` check aligns `captureCodec` with existing record validators (`captureMigrations`, `migrateEnvelope`, `requireRecord`) in the same file.
  4. **Verification status:** Package unit test suite (`112/112` tests) verified at `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`; full `bun run check` (including downstream `@nodebraid/core` tests and declaration checks) is still required via `agents:run verify`.
  5. **Rollback simplicity:** Pure code change with no persisted format, schema, or destructive state effect; cleanly reversible by reverting commit `59862af5d6de8d0d996c64bd6ee19bc9eae4774a`.
- **Justification:** Although the patch is minimal, well-scoped, and strictly restores documented record-boundary consistency, it modifies public runtime validation in `packages/document/src/document.ts` (triggering the `packages/*/src/` `medium` path floor) and changes observable error behavior for invalid Array codec inputs. Focused human review (`quick-human`) is required before merge.

### Structured `risk` Record (Spec Axis)
```json
{
  "level": "medium",
  "rationale": "Modifies public runtime input validation in packages/document/src/document.ts (packages/*/src/ medium path floor) so Array instances are rejected with CanvasDocumentError('INVALID_CODEC') in both serializeCanvasDocument and deserializeCanvasDocument before reading properties; narrow blast radius and compatible with all valid object codecs.",
  "evidence": "Reviewed diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..59862af5d6de8d0d996c64bd6ee19bc9eae4774a (tree 1bc8481122adbf6ab4dea91a93c5b37a2d17c8a7) against Issue #421 and ADR-0084; verified captureCodec matches captureMigrations, migrateEnvelope, and requireRecord; executed packages/document unit tests at 59862af5d6de8d0d996c64bd6ee19bc9eae4774a (112 pass, 0 fail, 466 expect() calls); full bun run check pending agents:run verify.",
  "rollback": "Revert commit 59862af5d6de8d0d996c64bd6ee19bc9eae4774a to restore prior captureCodec validation and remove the regression test; no persisted data, wire format, or irreversible state is affected."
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
