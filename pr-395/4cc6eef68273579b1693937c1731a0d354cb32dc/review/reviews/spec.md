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