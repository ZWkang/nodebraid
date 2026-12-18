## Standards Review (Issue #347)

**Verdict:** `passed`

### Verified Revision Identity
- **Base:** `f7a037801b3e8fa9557189c8d206890c087e22c1` (matches `git merge-base`)
- **Head:** `cf11503032251eb10ab04e0518fd536e5909ab95` (`fix(session-api): harden getNodesBounds array length and sparse-hole validation`)
- **Tree:** `8b995405ba1e19561d6c761dec201cc20cfdbb65`
- **Canonical binary patch SHA-256:** `a703a3cf69aa7b1a7dcaff3e62f1549f57511cf68b5cc03501eb2e58a5b81538` (verified using `scripts/local-agent-run.ts` `patchDiffArgs` flags)
- **Changed files:**
  - `packages/session-api/src/geometry.ts`
  - `packages/session-api/tests/geometry.test.ts`
- **Worktree status:** clean

### Ponytail & Repo Standards Assessment

What this change does:
`getNodesBounds` in `packages/session-api/src/geometry.ts` now reads `nodes.length` once, checks that it is a valid array length (`typeof === 'number'`, safe integer in `[0, 0xffff_ffff]`), and checks `Object.hasOwn(nodes, index)` before reading each entry. This rejects sparse holes (including prototype-inherited elements and `Array.prototype[0]` pollution) and invalid or mutating `Proxy` lengths before indexing, and `fitViewport` inherits the guard directly by delegating to `getNodesBounds`. `packages/session-api/tests/geometry.test.ts` adds regression tests covering all four failure modes.

Looks good. Ship.

**Findings:** None (0 hard violations, 0 must-fix, 0 should-fix, 0 nice-to-have, 0 baseline smell findings).

**What was checked:**
- **Logic & edge cases (`packages/session-api/src/geometry.ts`):**
  - `Array.isArray(nodes)` rejects non-arrays with `TypeError`.
  - Single read `const length: unknown = nodes.length` prevents TOCTOU drift from unstable `Proxy` lengths (including shrinking or growing lengths) and avoids re-reading `.length` per iteration.
  - `typeof length !== 'number'` rejects non-number lengths (`'1'`, `null`, `undefined`, coercible objects, symbols, bigints) with `TypeError` without invoking numeric coercion (`valueOf`/`toString`).
  - `!Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff` rejects `NaN`, `±Infinity`, negative numbers, floats, and lengths `>= 2^32` with `RangeError` before accessing any element; `length === 0` (including `-0`) returns `null`.
  - `Object.hasOwn(nodes, index)` uses `[[GetOwnProperty]]` (so element getters are not double-invoked and `tests/fixtures/read-tracker.ts` single-read `get` tracking stays intact), rejects sparse/inherited holes with `TypeError`, and fails in `O(1)` on large sparse arrays with a hole at index `0`.
  - Matches the existing repository validation idiom (`packages/spatial-index/src/spatial-index.ts`, `packages/edge-routing/src/route-edge.ts`, `packages/plugin-grouping/src/grouping-input.ts`, `packages/plugin-validation/src/validation-input.ts`) while respecting `@nodebraid/session-api`'s zero-extra-dependency package boundary (`packages/session-api/artifacts/check-declarations.ts`).
- **Connected callers:**
  - `packages/session-api/src/`: `getNodesBounds` is the only function accepting an array; `fitViewport` delegates `nodes` directly to `getNodesBounds(nodes)` after validating `targetSize` and `options`. `packages/session-api/src/index.ts` exports are unchanged.
  - `packages/plugin-session/src/`: imports only `clampViewport` and types from `@nodebraid/session-api`; unaffected.
  - `packages/core/src/index.ts`: re-exports `@nodebraid/session-api` with unchanged signatures.
  - `examples/app/src/example-runtime/viewport.ts` and `minimap.ts`: pass dense `CanvasNode[]` arrays from Kernel (`listNodes()`), catch `RangeError` for graceful fallback and rethrow `TypeError`; fully compatible.
  - `tests/boundary-reads.test.ts`: verified by inspection that `trackReads` wraps `get` (ignoring `length`), so `Object.hasOwn` + single `nodes[index]` read preserves the single-read invariant.
- **Scale / load:** Assumed interactive graph load from `benchmarks/contracts.ts` (`small` 100N up to `xlarge` 5,000N browser / 10,000N headless). Overhead is `O(1)` before the loop and one fast own-index check per node in an already `O(n)` pass.
- **Test quality (`packages/session-api/tests/geometry.test.ts`):** Public-seam assertions through `../src` (`principle-test-behavior-not-implementation`); every new branch has a failing-if-broken test case, including `try`/`finally` cleanup for global `Array.prototype[0]` pollution and zero-element-access assertions (`get` + `getOwnPropertyDescriptor`) for invalid `Proxy` lengths.
- **Repo standards & principles (`AGENTS.md`, `CONTEXT.md`, `principle-boundary-discipline`, `principle-type-system-discipline`, `principle-test-behavior-not-implementation`):** Domain vocabulary matches `CONTEXT.md`; commit message follows Conventional Commits; no Fowler baseline smells introduced.
- **Observed read-only checks:**
  - `bun test packages/session-api/tests/`: 17 pass, 0 fail (166 expect() calls).
  - `bunx tsgo --noEmit -p packages/session-api/tsconfig.json`: passed (exit 0).
  - `bunx oxlint packages/session-api/src/geometry.ts packages/session-api/tests/geometry.test.ts`: 0 warnings, 0 errors.
  - `bunx prettier --check packages/session-api/src/geometry.ts packages/session-api/tests/geometry.test.ts`: passed.
  - `git diff --check f7a037801b3e8fa9557189c8d206890c087e22c1 HEAD`: clean.

**Not checked:** Workspace build (`packages/session-api/dist`), `tests/boundary-reads.test.ts` runtime execution (depends on built `@nodebraid/session-api` dist), full `bun run check`, and browser suites (explicitly excluded for this read-only targeted review).

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/session-api/src/geometry.ts, which carries the packages/*/src/ medium path floor under pr-risk. Tightens runtime boundary validation in getNodesBounds (and transitively fitViewport) to reject sparse/inherited holes and invalid or unstable Proxy lengths with TypeError/RangeError while keeping types, exports, and behavior for valid dense node arrays unchanged. No permissions, credentials, build/policy files, or destructive state changes are touched.",
  "evidence": "Verified base f7a037801b3e8fa9557189c8d206890c087e22c1, head cf11503032251eb10ab04e0518fd536e5909ab95, tree 8b995405ba1e19561d6c761dec201cc20cfdbb65, and canonical binary patch SHA-256 a703a3cf69aa7b1a7dcaff3e62f1549f57511cf68b5cc03501eb2e58a5b81538 across packages/session-api/src/geometry.ts and packages/session-api/tests/geometry.test.ts. Inspected connected callers in packages/session-api/src/, packages/plugin-session/src/, packages/core/src/, examples/app/src/example-runtime/, and tests/boundary-reads.test.ts. Observed passing bun test packages/session-api/tests/ (17 pass, 0 fail), bunx tsgo --noEmit -p packages/session-api/tsconfig.json, bunx oxlint (0 warnings, 0 errors), bunx prettier --check, and git diff --check; full workspace build, root tests, and browser tests were not run in this read-only review.",
  "rollback": "Run git revert cf11503032251eb10ab04e0518fd536e5909ab95 to restore the previous 2 lines in packages/session-api/src/geometry.ts and remove the added regression test in packages/session-api/tests/geometry.test.ts. Pure stateless geometry validation with no persisted data, schema migration, or irreversible effects."
}
```