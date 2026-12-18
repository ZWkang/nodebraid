# Spec Compliance Review — Issue #332 (`@nodebraid/document`)

**Verdict:** `passed`

## Revision Identity (Verified)
- **Worktree:** `<WORKSPACE>` (clean working tree)
- **Spec:** `<LOCAL_STATE>` (`ZWkang/nodebraid#332`, digest `dd537cac4b420e4ac9e34be5efa16d60ab37e95557df6a4faf2faec73647e5ab`, 0 comments)
- **Base:** `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- **Head:** `37e9dc4f410892f81a109ea76402cd206c3c5848` (`fix(document): reject sparse array holes and inherited options.migrations`)
- **Tree:** `222295ce1c7ab1347cc0fe1a62f908bd077195b7`
- **Canonical Binary Patch SHA-256:** `efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854`
- **Changed Files:**
  - `packages/document/src/document.ts`
  - `packages/document/tests/capture.test.ts`
  - `packages/document/tests/migrations.test.ts`
- **Observed Check:** `bun test packages/document/tests/` → **111 pass, 0 fail** (461 `expect()` calls across 4 files).

---

## AC-by-AC Verification

### AC 1 — `captureArray()` own-index check & boundary invariants — **PASS**
> Spec: "`captureArray()` verifies own index presence (`Object.hasOwn(value, index)`) before reading `value[index]` and throws `CanvasDocumentError('INVALID_DOCUMENT')` on sparse holes in `nodes`, `edges`, and `edge.waypoints` for both `serializeCanvasDocument` and `deserializeCanvasDocument`, while preserving all existing single-read / Proxy / custom-length boundary invariants in `packages/document/tests/capture.test.ts`."

- `packages/document/src/document.ts:416-419` checks `if (!Object.hasOwn(value, index)) invalid('Document entities must not contain sparse array holes.');` before reading `value[index]`.
- `invalid(...)` throws `new CanvasDocumentError('INVALID_DOCUMENT', message)`.
- Both `serializeCanvasDocument` (`line 33`) and `deserializeCanvasDocument` (`line 76`) route `nodes`, `edges`, and v2 `edge.waypoints` (`line 362`) through `captureGraph` → `captureArray` (v1 rejects `waypoints` as an unknown field in `captureRecord`).
- `Object.hasOwn` uses `[[GetOwnProperty]]` without invoking getters or Proxy `get` traps; all existing single-read, Proxy, fractional/huge/empty length, and getter-error-preservation tests in `packages/document/tests/capture.test.ts` pass.

### AC 2 — `captureMigrations()` own-property guard — **PASS**
> Spec: "`captureMigrations()` only reads `options.migrations` when `Object.hasOwn(options, 'migrations')` is true, ignoring inherited `migrations` on the prototype chain."

- `packages/document/src/document.ts:135` replaces `options.migrations` with `Object.hasOwn(options, 'migrations') ? options.migrations : undefined`.
- Works for null-prototype objects, avoids invoking inherited getters on `options`'s prototype chain, preserves single-read behavior for own `migrations` getters (`migrations.test.ts:473`), and lets v0 envelopes reject with `CanvasDocumentError('UNSUPPORTED_VERSION')` when only inherited `options.migrations` is present.

### AC 3 — Automated regression tests & full check — **PASS (pre-verify)**
> Spec: "Automated regression tests in `packages/document/tests/` cover sparse `nodes`/`edges`/`waypoints` (both serialize and migrated deserialize with prototype entry present) and inherited `options.migrations`, and full `bun run check` passes."

- `packages/document/tests/capture.test.ts:150-176` covers sparse `nodes`, `edges`, and `waypoints` in `serializeCanvasDocument` with an array prototype defining index `0`.
- `packages/document/tests/migrations.test.ts:511-561` covers inherited `options.migrations` (asserting `UNSUPPORTED_VERSION` and `inheritedCalled === false`) and sparse `nodes`, `edges`, and `waypoints` returned by migrations in `deserializeCanvasDocument` with an array prototype defining index `0`.
- `bun test packages/document/tests/` passes all 111 tests. Full `bun run check` remains pending the managed `agents:run verify` gate after both review axes pass (per `.agents/workflows/local-agent.md`).

---

## Findings

- **(a) Missing or partial requirements:** None within `@nodebraid/document` scope.
- **(b) Scope creep:** None. Only the two specified functions in `packages/document/src/document.ts` and corresponding regression tests in `packages/document/tests/{capture,migrations}.test.ts` were modified.
- **(c) Incorrect implementations or contract violations:** None in the diff.

### Non-Blocking Observations (Out-of-Scope / Follow-Up)
1. **Pre-existing `@nodebraid/diagnostics` defect surfaces on literal `Array.prototype[0]` pollution (D-1a/D-1b/D-1c):**
   When running the issue's literal `Executable Reproductions` D-1a/D-1b/D-1c with global `(Array.prototype as any)[0] = { ... }` (rather than a subclass prototype `Object.create(Array.prototype)` or `Array.prototype[1]`), `captureArray()` correctly detects `!Object.hasOwn(value, 0)` and prevents the data leak by calling `new CanvasDocumentError('INVALID_DOCUMENT', ...)`. However, `CanvasDocumentError` passes default `details = {}` to `NodeBraidError`, which calls `copyAndFreezeDiagnosticDetails({})` in `packages/diagnostics/src/diagnostic-value.ts:65`:
   ```ts
   const symbolKey = Object.getOwnPropertySymbols(value)[0];
   if (symbolKey) { throw new DiagnosticValueError(...); }
   ```
   Because `[][0]` reads the polluted global `Array.prototype[0]`, constructing ANY `NodeBraidError` with non-`undefined` `details` throws `DiagnosticValueError` instead of `CanvasDocumentError('INVALID_DOCUMENT')`. With a subclass prototype (matching repo precedent in `b209d40a`) or `Array.prototype[1]`, `CanvasDocumentError('INVALID_DOCUMENT')` is thrown as expected. Recommend filing a separate follow-up issue against `@nodebraid/diagnostics` to guard `symbols.length > 0` before indexing `[0]`.
2. **Minor test sharpness note (`packages/document/tests/capture.test.ts:161-163`):**
   `serializeCanvasDocument({ ...source, nodes: makeSparseWithInherited0(source.nodes[0]!) }, codec)` leaves `source.edges` referencing node `'a'`, so before the fix it threw `KernelError` rather than succeeding silently; the `{ domain: 'document', code: 'INVALID_DOCUMENT' }` assertion still strictly discriminates pre-fix vs. post-fix behavior.

---

## `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime input-capture behavior in packages/document/src/document.ts (which carries a pr-risk path floor of medium) for serializeCanvasDocument and deserializeCanvasDocument by enforcing own-index presence in captureArray() and own-property presence for options.migrations in captureMigrations(). Changes tighten enforcement of already-documented boundary contracts with no public TypeScript API or wire-format breakage; focused human review of the capture boundary and Proxy invariants is appropriate.",
  "evidence": "Verified exact commit 37e9dc4f410892f81a109ea76402cd206c3c5848 (tree 222295ce1c7ab1347cc0fe1a62f908bd077195b7, canonical binary patch SHA-256 efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854) touching only packages/document/src/document.ts, packages/document/tests/capture.test.ts, and packages/document/tests/migrations.test.ts. Executed bun test packages/document/tests/ at HEAD: 111 pass, 0 fail (461 expect() calls across 4 files), including all existing Proxy/single-read/custom-length boundary tests and new regression tests for sparse nodes/edges/waypoints and inherited options.migrations. Read-only executable reproduction checks also verified D-2 (including non-invocation of inherited migrations getters), subclass-prototype and Array.prototype[1] rejection with CanvasDocumentError('INVALID_DOCUMENT'), and surfaced a separate pre-existing @nodebraid/diagnostics bug on global Array.prototype[0] pollution. Full bun run check and cross-package tests (packages/core/tests/document-roundtrip.test.ts, tests/boundary-reads.test.ts) remain to be verified by agents:run verify.",
  "rollback": "Revert commit 37e9dc4f410892f81a109ea76402cd206c3c5848 (git revert 37e9dc4f410892f81a109ea76402cd206c3c5848). Pure in-memory validation and test changes only; no schema, persisted state, build configuration, or irreversible side effects."
}
```