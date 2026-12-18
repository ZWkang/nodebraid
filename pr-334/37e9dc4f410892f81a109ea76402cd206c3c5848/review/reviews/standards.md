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