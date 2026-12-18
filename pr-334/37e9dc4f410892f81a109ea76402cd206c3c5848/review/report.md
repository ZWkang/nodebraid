# Verification report

Run: issue-332-r2-20261218 · ZWkang/nodebraid · issue #332

## Reviewed and published source

- Review base: `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- Independently prepared append parent: `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- Published head: `37e9dc4f410892f81a109ea76402cd206c3c5848`
- Reviewed local head: `37e9dc4f410892f81a109ea76402cd206c3c5848`
- Tree: `222295ce1c7ab1347cc0fe1a62f908bd077195b7`
- Complete binary patch SHA-256: `efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation in packages/document/src/document.ts (which carries a minimum medium path floor) to reject sparse array holes in captureArray and ignore inherited options.migrations in captureMigrations. No wire format, exported type signature, or documented contract is broken; valid callers passing dense arrays and own options are unaffected.
- spec: medium — Modifies public framework runtime input-capture behavior in packages/document/src/document.ts (which carries a pr-risk path floor of medium) for serializeCanvasDocument and deserializeCanvasDocument by enforcing own-index presence in captureArray() and own-property presence for options.migrations in captureMigrations(). Changes tighten enforcement of already-documented boundary contracts with no public TypeScript API or wire-format breakage; focused human review of the capture boundary and Proxy invariants is appropriate.
- packages/document/src/document.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation in packages/document/src/document.ts (which carries a minimum medium path floor) to reject sparse array holes in captureArray and ignore inherited options.migrations in captureMigrations. No wire format, exported type signature, or documented contract is broken; valid callers passing dense arrays and own options are unaffected.

Evidence: Reviewed full diff (+85/-2 across packages/document/src/document.ts, packages/document/tests/capture.test.ts, packages/document/tests/migrations.test.ts) and connected callers at head 37e9dc4f410892f81a109ea76402cd206c3c5848 / tree 222295ce1c7ab1347cc0fe1a62f908bd077195b7 / patch efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854. Observed passes on bun test packages/document/tests/ (111/111), oxlint (0 warnings/0 errors), prettier --check, @nodebraid/document typecheck:self, git diff --check, and in-memory single-read/prototype-getter isolation checks; full workspace build and bun run check remain for coordinator verification.

Rollback: Revert commit 37e9dc4f410892f81a109ea76402cd206c3c5848 with git revert; the change is purely in-memory input validation with no serialized document format change, migration, or irreversible state side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework runtime input-capture behavior in packages/document/src/document.ts (which carries a pr-risk path floor of medium) for serializeCanvasDocument and deserializeCanvasDocument by enforcing own-index presence in captureArray() and own-property presence for options.migrations in captureMigrations(). Changes tighten enforcement of already-documented boundary contracts with no public TypeScript API or wire-format breakage; focused human review of the capture boundary and Proxy invariants is appropriate.

Evidence: Verified exact commit 37e9dc4f410892f81a109ea76402cd206c3c5848 (tree 222295ce1c7ab1347cc0fe1a62f908bd077195b7, canonical binary patch SHA-256 efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854) touching only packages/document/src/document.ts, packages/document/tests/capture.test.ts, and packages/document/tests/migrations.test.ts. Executed bun test packages/document/tests/ at HEAD: 111 pass, 0 fail (461 expect() calls across 4 files), including all existing Proxy/single-read/custom-length boundary tests and new regression tests for sparse nodes/edges/waypoints and inherited options.migrations. Read-only executable reproduction checks also verified D-2 (including non-invocation of inherited migrations getters), subclass-prototype and Array.prototype[1] rejection with CanvasDocumentError('INVALID_DOCUMENT'), and surfaced a separate pre-existing @nodebraid/diagnostics bug on global Array.prototype[0] pollution. Full bun run check and cross-package tests (packages/core/tests/document-roundtrip.test.ts, tests/boundary-reads.test.ts) remain to be verified by agents:run verify.

Rollback: Revert commit 37e9dc4f410892f81a109ea76402cd206c3c5848 (git revert 37e9dc4f410892f81a109ea76402cd206c3c5848). Pure in-memory validation and test changes only; no schema, persisted state, build configuration, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #332: fix(document): reject sparse array holes with prototype entries and inherited options.migrations

### harden-document-capture-boundaries

Enforce own-index checks (Object.hasOwn) in document captureArray to reject sparse holes even with prototype entries, enforce Object.hasOwn(options, migrations) in captureMigrations, preserve all single-read/Proxy invariants, and add regression tests.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

# Independent Standards Code Review — Issue #332 (`@nodebraid/document`)

**Verdict:** `passed` (`Looks good. Ship.`)

## Revision Identity (Verified)
- **Worktree:** `<WORKSPACE>`
- **Base:** `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- **Head:** `37e9dc4f410892f81a109ea76402cd206c3c5848`
- **Tree:** `222295ce1c7ab1347cc0fe1a62f908bd077195b7`
- **Binary Patch SHA-256:** `efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854`
- **Working Tree:** clean (`git status --short` empty, `git diff --check` empty)
- **Changed Files (3 files, +85/-2):**
  - `packages/document/src/document.ts`
  - `packages/document/tests/capture.test.ts`
  - `packages/document/tests/migrations.test.ts`

## What this change does
`packages/document/src/document.ts` tightens two input-capture checks at the `@nodebraid/document` boundary. First, `captureMigrations` (`L135`) now checks `Object.hasOwn(options, 'migrations')` before reading `options.migrations`, so a `migrations` property inherited from a prototype chain is ignored instead of read or run. Second, `captureArray` (`L416-419`) now checks `Object.hasOwn(value, index)` before reading `value[index]`, rejecting sparse array holes in `nodes`, `edges`, and `waypoints` (both on `serializeCanvasDocument` and on migration-returned envelopes in `deserializeCanvasDocument`) even when an array prototype defines index `0`.

## Standards & `ponytail-review` Assessment
- **Assumed load:** Graphs up to thousands to 10,000+ nodes per ADR-0114. `Object.hasOwn(options, 'migrations')` is O(1) once per deserialize call; `Object.hasOwn(value, index)` is O(1) per element with zero extra allocations, matching existing sparse-hole checks in `@nodebraid/edge-routing`, `@nodebraid/plugin-validation`, `@nodebraid/spatial-index`, `@nodebraid/plugin-interaction`, and `@nodebraid/renderer-svg`.
- **Selected principles checked:**
  - `principle-boundary-discipline`: Both fixes enforce input invariants at `@nodebraid/document`'s own validation boundary without weakening Kernel graph checks or leaking prototype state into serialization/deserialization; intentional prototype getter support on `snapshot` (`fromFile = false`) and `codec` remains intact.
  - `principle-fix-root-causes`: Fixes the shared `captureArray` helper (covering all 6 array entry paths: `nodes`, `edges`, and `waypoints` across serialize and deserialize) and aligns `options.migrations` with the existing own-key discipline in `captureMigrations` (`Reflect.ownKeys`) and `captureRecord`.
  - `principle-test-behavior-not-implementation`: All three new tests drive the public `serializeCanvasDocument` / `deserializeCanvasDocument` APIs and assert observable outcomes (`INVALID_DOCUMENT`, `UNSUPPORTED_VERSION`, callback not invoked) that fail if either fix is reverted.
- **Proxy / getter single-read & caller audit:**
  - Verified `Object.hasOwn` uses `[[GetOwnProperty]]` without invoking getters, preserving single-read guarantees on own `options.migrations` getters, array element getters, and Proxy length/first-element error preservation tests (`capture.test.ts:L313-506`, `migrations.test.ts:L473-509`).
  - Audited all in-repo callers (`packages/core/src/index.ts`, `packages/core/tests/document-roundtrip.test.ts`, `packages/core/artifacts/check-declarations.ts`, `packages/document/artifacts/check-declarations.ts`, `tests/boundary-reads.test.ts`); no caller passes inherited `options.migrations` or sparse arrays.
- **Lean / dead code:** Net +3 lines in production code, zero dead code, zero unnecessary abstractions. Keeping the 7-line `makeSparseWithInherited0` helper local in each of the two test files avoids pointless test-fixture indirection.

## Findings by Severity
- **Blocker:** None.
- **Major:** None.
- **Minor:** None.

## Observed Checks (Read-Only)
- `git rev-parse HEAD` / `HEAD^{tree}` / canonical binary patch SHA-256 (`scripts/local-agent-run.ts` `patchDiffArgs`): exact match (`37e9dc4f410892f81a109ea76402cd206c3c5848`, `222295ce1c7ab1347cc0fe1a62f908bd077195b7`, `efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854`).
- `git status --short` & `git diff --check 5c1ce97eff3e5ee126c485a785687234c1863c2f..HEAD`: clean (0 issues).
- `bun test packages/document/tests/`: passed (`111 pass, 0 fail, 461 expect() calls` across 4 files).
- `bunx oxlint packages/document/src/document.ts packages/document/tests/capture.test.ts packages/document/tests/migrations.test.ts`: passed (`0 warnings, 0 errors`).
- `bunx prettier --check packages/document/src/document.ts packages/document/tests/capture.test.ts packages/document/tests/migrations.test.ts`: passed.
- `bun run --filter '@nodebraid/document' typecheck:self`: passed (`tsgo --noEmit -p tsconfig.json`, 0 errors).
- In-memory `bun -e` verification using `tests/fixtures/read-tracker.ts` against `packages/document/src/index.ts`: confirmed zero repeated reads on `serializeCanvasDocument` and `deserializeCanvasDocument`, confirmed throwing prototype `migrations` getter is never invoked, and confirmed throwing prototype index `0` getter on a sparse array is never invoked (`INVALID_DOCUMENT`).
- **Not checked:** Full monorepo workspace build, `tests/boundary-reads.test.ts` (requires built `@nodebraid/adapter-react` dist), `packages/core/tests/document-roundtrip.test.ts`, and full `bun run check` were not executed because this review environment is strictly read-only.

## `pr-risk` Classification
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/document/src/document.ts (which carries a minimum medium path floor) to reject sparse array holes in captureArray and ignore inherited options.migrations in captureMigrations. No wire format, exported type signature, or documented contract is broken; valid callers passing dense arrays and own options are unaffected.",
  "evidence": "Reviewed full diff (+85/-2 across packages/document/src/document.ts, packages/document/tests/capture.test.ts, packages/document/tests/migrations.test.ts) and connected callers at head 37e9dc4f410892f81a109ea76402cd206c3c5848 / tree 222295ce1c7ab1347cc0fe1a62f908bd077195b7 / patch efa109cc7850e8fdee65fdf0401a60f44944e857b0ec6db7da9fff0f4073b854. Observed passes on bun test packages/document/tests/ (111/111), oxlint (0 warnings/0 errors), prettier --check, @nodebraid/document typecheck:self, git diff --check, and in-memory single-read/prototype-getter isolation checks; full workspace build and bun run check remain for coordinator verification.",
  "rollback": "Revert commit 37e9dc4f410892f81a109ea76402cd206c3c5848 with git revert; the change is purely in-memory input validation with no serialized document format change, migration, or irreversible state side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
