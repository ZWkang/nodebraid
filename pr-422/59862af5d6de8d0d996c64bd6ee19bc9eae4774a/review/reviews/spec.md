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