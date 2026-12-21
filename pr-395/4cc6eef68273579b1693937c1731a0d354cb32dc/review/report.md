# Verification report

Run: issue-392-r1-20261221 · ZWkang/nodebraid · issue #392

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `4cc6eef68273579b1693937c1731a0d354cb32dc`
- Reviewed local head: `4cc6eef68273579b1693937c1731a0d354cb32dc`
- Tree: `0339be23d76d4d9ee5b3f3086011b12c885215eb`
- Complete binary patch SHA-256: `63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Touches public framework source under packages/kernel/src/ (which carries a mandatory medium path floor) and fixes canonical ordering behavior for PARENT_CYCLE entries in KernelError('INVALID_GRAPH').details.issues while consolidating findDirectedCycles onto shared internal compareIdTuples. Public exports, types, and compatible contracts remain unchanged, with no security, credential, persistence, or policy boundary impact.
- spec: medium — Modifies public framework implementation under packages/kernel/src/ (which carries a medium path floor under pr-risk) to change PARENT_CYCLE issue sort ordering from NUL-joined string comparison to canonical element-by-element compareIdTuples, and deduplicates the identical tuple comparator from topology.ts into internal ordering.ts. No public exports, breaking contracts, permissions, destructive state, build/CI, or policy files are modified, so risk is medium (quick-human route) rather than high, and cannot be low due to behavioral change in packages/*/src/.
- packages/kernel/src/graph-validation.ts: minimum medium risk.
- packages/kernel/src/ordering.ts: minimum medium risk.
- packages/kernel/src/topology.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Touches public framework source under packages/kernel/src/ (which carries a mandatory medium path floor) and fixes canonical ordering behavior for PARENT_CYCLE entries in KernelError('INVALID_GRAPH').details.issues while consolidating findDirectedCycles onto shared internal compareIdTuples. Public exports, types, and compatible contracts remain unchanged, with no security, credential, persistence, or policy boundary impact.

Evidence: Verified base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b to head 4cc6eef68273579b1693937c1731a0d354cb32dc (tree 0339be23d76d4d9ee5b3f3086011b12c885215eb, patch SHA-256 63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae). Inspected all 4 changed files, packages/kernel/src/index.ts, packages/kernel/dist/index.d.ts, packages/kernel/package.json, packages/kernel/src/canvas-kernel.ts, packages/kernel/src/change-set.ts, and downstream usages. Read-only checks passed: git diff --check, prettier --check on all 4 files, oxlint (0 errors), tsgo --noEmit -p packages/kernel/tsconfig.json, bun test packages/kernel/tests (527 pass, 0 fail), and packages/kernel/artifacts/check-declarations.ts. Full monorepo bun run check remains to be verified by the delivery pipeline.

Rollback: Revert commit 4cc6eef68273579b1693937c1731a0d354cb32dc with git revert. Pure in-memory comparison logic with no persisted data, schema, or external state changes; reverting has no destructive effects and only restores the prior non-deterministic PARENT_CYCLE ordering when NodeId values contain NUL characters.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/kernel/src/ (which carries a medium path floor under pr-risk) to change PARENT_CYCLE issue sort ordering from NUL-joined string comparison to canonical element-by-element compareIdTuples, and deduplicates the identical tuple comparator from topology.ts into internal ordering.ts. No public exports, breaking contracts, permissions, destructive state, build/CI, or policy files are modified, so risk is medium (quick-human route) rather than high, and cannot be low due to behavioral change in packages/*/src/.

Evidence: Verified exact diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..4cc6eef68273579b1693937c1731a0d354cb32dc (tree 0339be23d76d4d9ee5b3f3086011b12c885215eb, patch SHA-256 63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae) across 4 files; confirmed no public exports changed in packages/kernel/src/index.ts; ran Issue #392 reproduction for changeAFirst=true and changeAFirst=false (both emitted canonical [['a','b'], ['a\\u0000b']] order); ran bun test packages/kernel/tests (527 pass, 0 fail across 19 files) and bunx tsgo --noEmit -p packages/kernel/tsconfig.json (exit 0). Full repository bun run check remains pending agents:run verify.

Rollback: Revert commit 4cc6eef68273579b1693937c1731a0d354cb32dc (git revert) to cleanly restore prior compareGraphIssues and topology.ts ordering and remove the added regression test; no persisted data, schema migration, or irreversible side effects exist.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #392: fix(kernel): compare PARENT_CYCLE issues by NodeId tuple instead of NUL-joined string

### fix-parent-cycle-issue-comparator

compareGraphIssues compares PARENT_CYCLE nodeIds element-by-element using canonical NodeId tuple ordering without NUL delimiter concatenation.

Dependencies: none

### add-regression-tests

Regression tests in packages/kernel/tests verify deterministic INVALID_GRAPH PARENT_CYCLE ordering for NodeIds containing NUL characters regardless of which cycle member changed.

Dependencies: fix-parent-cycle-issue-comparator

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review — Issue #392 (Round 1)

**Status:** `PASSED`

**Reviewed Identity (verified):**
- Base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Head: `4cc6eef68273579b1693937c1731a0d354cb32dc`
- Tree: `0339be23d76d4d9ee5b3f3086011b12c885215eb`
- Patch SHA-256: `63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae`
- Changed files: `packages/kernel/src/graph-validation.ts`, `packages/kernel/src/ordering.ts`, `packages/kernel/src/topology.ts`, `packages/kernel/tests/index.test.ts`

### Acceptance Criteria Verification Matrix

| AC | Spec Requirement | Status | Verification Evidence |
| --- | --- | --- | --- |
| **AC1** | `compareGraphIssues` compares `PARENT_CYCLE` `nodeIds` element-by-element using `compareIds` (breaking prefix ties by `left.nodeIds.length - right.nodeIds.length`, matching `packages/kernel/src/topology.ts`'s `compareNodeIdTuples`), without delimiter concatenation. | **PASS** | `packages/kernel/src/ordering.ts:5-12` defines `compareIdTuples(left, right)` comparing elements via `compareIds` up to `Math.min(left.length, right.length)` and returning `left.length - right.length` on prefix ties (identical to former `compareNodeIdTuples`). `packages/kernel/src/graph-validation.ts:250-252` replaces `left.nodeIds.join('\u0000')` / `right.nodeIds.join('\u0000')` with `compareIdTuples(left.nodeIds, right.nodeIds)`. `packages/kernel/src/topology.ts:214` reuses `compareIdTuples`. Direct checks confirmed prefix ties (`-1`/`1`), equality (`0`), and NUL-collision tuples (`['a', 'b']` vs `['a\u0000b']`, `['a\u0000', 'b']` vs `['a', '\u0000b']`). |
| **AC2** | Equivalent invalid graphs containing NUL (`\u0000`) in `NodeId`s emit identical canonical `KernelError('INVALID_GRAPH').details.issues` order regardless of which cycle member changed. | **PASS** | Executed the Issue #392 reproduction snippet directly against head `4cc6eef68273579b1693937c1731a0d354cb32dc`: both `changeAFirst=true` and `changeAFirst=false` produced `[{"code":"PARENT_CYCLE","nodeIds":["a","b"]},{"code":"PARENT_CYCLE","nodeIds":["a\u0000b"]}]`. Because `findParentCyclesFromCandidates` canonically sorts each cycle's `nodeIds` via `compareIds` and `compareIdTuples` is a strict total order on string tuples, equivalent invalid graphs always yield identical issue order. |
| **AC3** | Regression tests in `packages/kernel/tests` cover the reproduced NUL `PARENT_CYCLE` ordering case, and `bun run check` passes. | **PASS (full `bun run check` pending `agents:run verify`)** | `packages/kernel/tests/index.test.ts:788-830` adds `orders PARENT_CYCLE issues deterministically by NodeId tuple even when IDs contain NUL characters`, testing both `changeAFirst=true` and `changeAFirst=false` for `['a', 'b']` vs `['a\u0000b']`. Verified `bun test packages/kernel/tests` (527 pass, 0 fail across 19 files) and `bunx tsgo --noEmit -p packages/kernel/tsconfig.json` (exit 0). Full `bun run check` was not executed in this read-only review pass and remains required via `agents:run verify` / CI before merge. |

### Findings

- **Missing / partial requirements:** None (code & regression test satisfy AC1–AC3; full `bun run check` is delegated to `agents:run verify`).
- **Scope creep:** None. Extracting `compareIdTuples` into internal module `packages/kernel/src/ordering.ts` and reusing it in `packages/kernel/src/topology.ts` removes the duplicate `compareNodeIdTuples` implementation referenced by AC1 without altering `findDirectedCycles` behavior or public exports (`packages/kernel/src/index.ts` unchanged).
- **Incorrect implementation:** None.
- **Blocking findings:** None.
- **Non-blocking notes:**
  1. AC3's full `bun run check` gate remains to be confirmed by `agents:run verify` and CI at head `4cc6eef68273579b1693937c1731a0d354cb32dc`.

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/kernel/src/ (which carries a medium path floor under pr-risk) to change PARENT_CYCLE issue sort ordering from NUL-joined string comparison to canonical element-by-element compareIdTuples, and deduplicates the identical tuple comparator from topology.ts into internal ordering.ts. No public exports, breaking contracts, permissions, destructive state, build/CI, or policy files are modified, so risk is medium (quick-human route) rather than high, and cannot be low due to behavioral change in packages/*/src/.",
  "evidence": "Verified exact diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..4cc6eef68273579b1693937c1731a0d354cb32dc (tree 0339be23d76d4d9ee5b3f3086011b12c885215eb, patch SHA-256 63520ca128db01c5478652fbd8e0aa63d6c7c4c54c1b6cc55ec601b287a74bae) across 4 files; confirmed no public exports changed in packages/kernel/src/index.ts; ran Issue #392 reproduction for changeAFirst=true and changeAFirst=false (both emitted canonical [['a','b'], ['a\\u0000b']] order); ran bun test packages/kernel/tests (527 pass, 0 fail across 19 files) and bunx tsgo --noEmit -p packages/kernel/tsconfig.json (exit 0). Full repository bun run check remains pending agents:run verify.",
  "rollback": "Revert commit 4cc6eef68273579b1693937c1731a0d354cb32dc (git revert) to cleanly restore prior compareGraphIssues and topology.ts ordering and remove the added regression test; no persisted data, schema migration, or irreversible side effects exist."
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
