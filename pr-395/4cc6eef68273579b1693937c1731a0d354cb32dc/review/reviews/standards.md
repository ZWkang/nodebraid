### Independent Review (Round 1) — Standards + Ponytail + PR Risk — Issue #392

- **Status:** `PASSED`
- **Reviewed Identity (verified):**
  - Base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
  - Head: `4cc6eef68273579b1693937c1731a0d354cb32dc`
  - Tree: `0339be23d76d4d9ee5b3f3086011b12c885215eb`
  - Patch SHA-256: `63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae`
  - Changed files: `packages/kernel/src/graph-validation.ts`, `packages/kernel/src/ordering.ts`, `packages/kernel/src/topology.ts`, `packages/kernel/tests/index.test.ts`

---

### Summary

- **Blocking findings:** 0
- **Non-blocking findings:** 0

**What this change does:** Extracts element-by-element tuple comparison (`compareIdTuples`) into the package-internal `packages/kernel/src/ordering.ts` helper, replaces NUL-joined string comparison (`join('\u0000')`) for `PARENT_CYCLE` issues in `packages/kernel/src/graph-validation.ts`, reuses the same helper in `packages/kernel/src/topology.ts` (`findDirectedCycles`), and adds a public-seam regression test in `packages/kernel/tests/index.test.ts` covering `NodeId` values containing `\u0000`.

Looks good. Ship.

---

### Standards Review

- **Documented repo standards (`AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`, `docs/adr/0114-add-kernel-topology-queries-incremental-transactions-and-document-migrations.md`):**
  - **Public API & package boundaries:** Pass. `packages/kernel/src/index.ts`, `packages/kernel/dist/index.d.ts`, and `packages/kernel/package.json` (`exports: { ".": ... }`) are unchanged; `compareIdTuples` remains strictly package-internal in `packages/kernel/src/ordering.ts`. No new dependencies, no renderer/platform leaks (`packages/kernel/artifacts/check-declarations.ts` passes).
  - **Naming & module responsibility:** Pass. `compareIdTuples` matches `compareIds` and `findIndexById` in `packages/kernel/src/ordering.ts` and keeps canonical ID ordering in one internal module.
  - **Commit & test conventions:** Pass. Single focused Conventional Commit (`fix(kernel): compare PARENT_CYCLE issues by NodeId tuple`); regression test added in `packages/kernel/tests/index.test.ts`, deterministic and free of external dependencies.
  - **Formatting & lint:** Pass (`git diff --check` clean; Prettier check clean on all 4 files; `oxlint` reports 0 errors on all 4 files and no new warnings — only a pre-existing untouched `unicorn(no-new-array)` warning at `packages/kernel/src/topology.ts:268`).
- **Fowler smell baseline:** Pass — zero smells introduced; eliminates **Duplicated Code** by unifying `topology.ts`'s private `compareNodeIdTuples` and `graph-validation.ts`'s `PARENT_CYCLE` comparator onto `ordering.ts`'s `compareIdTuples`.
- **Applicable engineering principles:**
  - `principle-fix-root-causes`: Fixes the non-injective delimiter join at its source in `compareGraphIssues`; remaining `compareGraphIssues` branches compare fields directly without delimiter joins; the only other `\u0000` key in `packages/kernel/src` (`packages/kernel/src/change-set.ts:198`, `${entityKind}\u0000${id}`) is injective because `entityKind` is fixed to `'node' | 'edge'`.
  - `principle-laziness-protocol`: Net zero added lines in `packages/kernel/src/` (+13/-13), single authority for tuple ordering (`compareIdTuples`), no speculative abstraction or public export expansion.
  - `principle-test-behavior-not-implementation`: Regression test drives the public `createCanvasKernel` / `nodeId` / `transact` seam and asserts exact observable `KernelError('INVALID_GRAPH').details.issues` order for both `changeAFirst` variants (reproducing the pre-fix failure on `changeAFirst = false`).

---

### Ponytail Review

- **Checked:**
  - **Correctness & callers:** `compareIdTuples` implements a strict total order on `readonly string[]` (lexicographical element-by-element via `compareIds`, breaking prefix ties with `left.length - right.length`). Verified both callers: `packages/kernel/src/graph-validation.ts:252` (invoked by `packages/kernel/src/canvas-kernel.ts:129`) and `packages/kernel/src/topology.ts:214` (`findDirectedCycles`, where prefix ties like `[a, b]` vs `[a, b, c]` remain covered by `packages/kernel/tests/topology.test.ts:278-281`). Verified no deep `@nodebraid/kernel/*` imports exist in downstream packages.
  - **Scale & speed:** Assumed large-graph load (up to 10k+ nodes per ADR-0114 / `perf:baseline`). Strictly faster and lower allocation than before: removes per-comparison `nodeIds.join('\u0000')` string allocations inside `Array.prototype.sort`, and for vertex-disjoint parent cycles terminates on index 0 in O(1).
  - **Tests & verification (read-only):** `git diff --check`, Prettier check on changed files, `tsgo --noEmit -p packages/kernel/tsconfig.json`, `bun test packages/kernel/tests` (527 pass, 0 fail across 19 files), `bun run packages/kernel/artifacts/check-declarations.ts`, and `oxlint` on the 4 changed files all passed.
- **Not checked:** Full monorepo `bun run check` (downstream workspace tests, browser suites, and docs check) was not executed inside this read-only review.

---

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Touches public framework source under packages/kernel/src/ (which carries a mandatory medium path floor) and fixes canonical ordering behavior for PARENT_CYCLE entries in KernelError('INVALID_GRAPH').details.issues while consolidating findDirectedCycles onto shared internal compareIdTuples. Public exports, types, and compatible contracts remain unchanged, with no security, credential, persistence, or policy boundary impact.",
  "evidence": "Verified base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b to head 4cc6eef68273579b1693937c1731a0d354cb32dc (tree 0339be23d76d4d9ee5b3f3086011b12c885215eb, patch SHA-256 63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae). Inspected all 4 changed files, packages/kernel/src/index.ts, packages/kernel/dist/index.d.ts, packages/kernel/package.json, packages/kernel/src/canvas-kernel.ts, packages/kernel/src/change-set.ts, and downstream usages. Read-only checks passed: git diff --check, prettier --check on all 4 files, oxlint (0 errors), tsgo --noEmit -p packages/kernel/tsconfig.json, bun test packages/kernel/tests (527 pass, 0 fail), and packages/kernel/artifacts/check-declarations.ts. Full monorepo bun run check remains to be verified by the delivery pipeline.",
  "rollback": "Revert commit 4cc6eef68273579b1693937c1731a0d354cb32dc with git revert. Pure in-memory comparison logic with no persisted data, schema, or external state changes; reverting has no destructive effects and only restores the prior non-deterministic PARENT_CYCLE ordering when NodeId values contain NUL characters."
}
```