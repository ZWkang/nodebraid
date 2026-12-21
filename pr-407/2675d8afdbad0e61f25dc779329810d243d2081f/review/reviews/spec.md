## Spec Compliance & PR Risk Review (Round 1) — Issue #403

### Verdict
`PASSED`

### Verified Immutable Review Identity
- **Base**: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches `merge-base`)
- **Head**: `2675d8afdbad0e61f25dc779329810d243d2081f`
- **Tree**: `85e7df13c1ee7190311dc4788d3e625ba65b8e2e`
- **Binary Patch SHA-256**: `ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee`
- **Working Tree**: clean (before and after all read-only checks)
- **Changed Files**:
  - `packages/adapter-react/src/runtime-snapshots.ts`
  - `packages/adapter-react/tests/selectors.test.tsx`

### Requirement-by-Requirement Spec Verification

| # | Issue #403 / ADR-0111 Requirement | Implementation & Evidence | Status |
|---|---|---|---|
| 1 | `useSelectedSnapshot` in `packages/adapter-react/src/runtime-snapshots.ts` scopes `committedRef` to the active `getSnapshot` (`service` / `kernel` identity) so swapping `service` or `kernel` never passes the previous service's committed slice into the new service's `isEqual` comparator or returns a stale slice from the previous service (and aligns with ADR-0111 immediate re-projection without stale closures). | `CommittedSelection<Selected>` records `getSnapshot: () => unknown` when `hasValue: true`. On cache miss (`!hasMemo`), `committed.hasValue && Object.is(committed.getSnapshot, getSnapshot) && compare(committed.value, nextSelection)` short-circuits before calling `compare` whenever `getSnapshot` identity changes (`useSelectedServiceSnapshot` wraps `service.getSnapshot` in `useCallback(..., [service])`, covering `useServiceSnapshot`, `useSessionSnapshot`, and `useHistorySnapshot`; `useKernelView` wraps `kernel.read` in `useCallback(..., [kernel])`). `useIsomorphicLayoutEffect` includes `getSnapshot` in `[getSnapshot, selector, value]` so `committedRef.current` updates its active service identity even if `selector` and `value` are `Object.is`-identical across a swap. | Pass |
| 2 | Within the same `service` / `kernel` instance, inline `selector` / `isEqual` re-renders continue preserving committed slice reference identity when `isEqual(previous, next)` returns `true`, and selector throws continue not to poison cached state. | For an unchanged `service`/`kernel`, `getSnapshot` retains its `useCallback` reference, so `Object.is(committed.getSnapshot, getSnapshot)` is `true` on inline `selector`/`isEqual` rebuilds and `compare(committed.value, nextSelection)` preserves `committed.value` reference identity. Verified in `packages/adapter-react/tests/selectors.test.tsx` (same-`kernelA` and same-`kernelB` inline re-renders assert exact `toBe` slice reference stability; existing throw tests for persistent and transient throws pass). Independent read-only probes also confirmed no cache poisoning or cross-service comparison under React `StrictMode` A→B→A swaps, same-value service swaps followed by inline re-renders, `useHistorySnapshot` swaps, `selector` defined/undefined toggles, and selector throws during a service swap. | Pass |
| 3 | Unit regression tests in `packages/adapter-react/tests/selectors.test.tsx` cover both cross-service stale-slice leakage (`useKernelView` revision-based `isEqual` across two kernels at the same revision) and generic `useServiceSnapshot` cross-service shape swaps, and `bun run check` passes. | `packages/adapter-react/tests/selectors.test.tsx` adds `'does not leak previous service committed slice into new service isEqual on kernel or service swaps'`, testing (a) `useKernelView` swapping `kernelA` (rev `1`, `Doc A`) to `kernelB` (rev `1`, `Doc B`) with `previous.revision === next.revision` (asserting `'1:Doc B:2'`, zero extra comparator calls on swap, distinct slice reference, preserved slice reference on subsequent inline re-render, and zero leaked listeners), and (b) `useServiceSnapshot` swapping `{ viewport: { zoom: 1 } }` to `{ selection: { nodeIds: ['n1'] } }` with `previous.nodeIds.length === next.nodeIds.length` (asserting `'zoom=1'` → `'sel=1'` without `TypeError`, and zero leaked listeners). Targeted read-only checks passed (`bun test packages/adapter-react/tests`: 13 pass, 0 fail, 103 assertions; `bun run --filter '@nodebraid/adapter-react' typecheck:self`: pass; `git diff --check`: clean). Full `bun run check` was not run in this read-only review and remains a required verification gate in `agents:run verify`. | Pass (unit tests verified; full `bun run check` pending `agents:run verify`) |

### Findings

- **Missing / partial requirements**: None.
- **Scope creep**: None. Changes are strictly limited to `packages/adapter-react/src/runtime-snapshots.ts` (+7/-4 lines) and `packages/adapter-react/tests/selectors.test.tsx` (+97 lines), with no public API signature changes.
- **Wrong / buggy implementation**: None.
- **Blocking findings**: None.
- **Non-blocking observations**:
  - In the `GenericConsumer` half of the new test in `packages/adapter-react/tests/selectors.test.tsx`, `serviceB`'s `isEqual` already acts as a runtime guard (invoking it with `serviceA`'s `{ zoom: 1 }` would throw `TypeError`), so skipping `isEqual` on swap is implicitly proved, though an explicit call-count assertion or a same-`Object.is`-value swap case could make the test even more explicit if expanded later. No change required for Issue #403.

### Independent PR Risk Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/adapter-react/src/runtime-snapshots.ts (which carries a medium path floor under pr-risk) affecting selector cache identity gating across useKernelView, useSessionSnapshot, useHistorySnapshot, and useServiceSnapshot. The behavior change is localized, strictly fixes an ADR-0111 cross-service stale-slice and comparator-mismatch bug, introduces no breaking public contract changes, and touches no permissions, build, dependency, or workflow configuration.",
  "evidence": "Verified clean worktree at base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 2675d8afdbad0e61f25dc779329810d243d2081f, tree 85e7df13c1ee7190311dc4788d3e625ba65b8e2e, patch sha256 ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee across packages/adapter-react/src/runtime-snapshots.ts and packages/adapter-react/tests/selectors.test.tsx. Executed bun test packages/adapter-react/tests (13 pass, 0 fail, 103 assertions), bun run --filter '@nodebraid/adapter-react' typecheck:self (pass), git diff --check (clean), and 5 independent read-only behavioral probes (same-value service swap followed by inline re-render, React StrictMode A->B->A ping-pong, useHistorySnapshot swap, selector defined/undefined toggles, and selector throw during swap). Full bun run check and browser suites remain to be executed by agents:run verify.",
  "rollback": "Revert commit 2675d8afdbad0e61f25dc779329810d243d2081f (git revert) to restore packages/adapter-react/src/runtime-snapshots.ts and packages/adapter-react/tests/selectors.test.tsx cleanly. No persisted state, schema, build artifact, or downstream contract migration is involved; rollback has no destructive side effects other than re-exposing the Issue #403 cross-service comparator leakage bug."
}
```