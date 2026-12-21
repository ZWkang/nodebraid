# Verification report

Run: issue-403-r1-20261221 · ZWkang/nodebraid · issue #403

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `2675d8afdbad0e61f25dc779329810d243d2081f`
- Reviewed local head: `2675d8afdbad0e61f25dc779329810d243d2081f`
- Tree: `85e7df13c1ee7190311dc4788d3e625ba65b8e2e`
- Complete binary patch SHA-256: `ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework runtime code in packages/adapter-react/src/runtime-snapshots.ts (minimum path floor: medium under pr-risk policy), changing how useSelectedSnapshot scopes committedRef across service swaps inside React's useSyncExternalStore and useIsomorphicLayoutEffect lifecycle for all four snapshot hooks (useKernelView, useSessionSnapshot, useHistorySnapshot, useServiceSnapshot). No public API signatures, dependencies, build/validation scripts, or agent/governance policies change, and no destructive state or permission boundaries are affected.
- spec: medium — Modifies public framework implementation under packages/adapter-react/src/runtime-snapshots.ts (which carries a medium path floor under pr-risk) affecting selector cache identity gating across useKernelView, useSessionSnapshot, useHistorySnapshot, and useServiceSnapshot. The behavior change is localized, strictly fixes an ADR-0111 cross-service stale-slice and comparator-mismatch bug, introduces no breaking public contract changes, and touches no permissions, build, dependency, or workflow configuration.
- packages/adapter-react/src/runtime-snapshots.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework runtime code in packages/adapter-react/src/runtime-snapshots.ts (minimum path floor: medium under pr-risk policy), changing how useSelectedSnapshot scopes committedRef across service swaps inside React's useSyncExternalStore and useIsomorphicLayoutEffect lifecycle for all four snapshot hooks (useKernelView, useSessionSnapshot, useHistorySnapshot, useServiceSnapshot). No public API signatures, dependencies, build/validation scripts, or agent/governance policies change, and no destructive state or permission boundaries are affected.

Evidence: Reviewed full diff (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 2675d8afdbad0e61f25dc779329810d243d2081f, tree 85e7df13c1ee7190311dc4788d3e625ba65b8e2e, patch SHA-256 ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee) plus connected adapter modules (packages/adapter-react/src/*) and ADR-0111/ADR-0083. Verified targeted read-only checks at head: bun test packages/adapter-react/tests (13 pass, 0 fail, including SSR and new cross-service swap regressions), @nodebraid/adapter-react typecheck:self, oxlint (0 errors/warnings), prettier --check, git diff --check, and a read-only React StrictMode service-swap verification. Real Chromium browser tests and full bun run check remain to be executed by managed verify and CI.

Rollback: Revert commit 2675d8afdbad0e61f25dc779329810d243d2081f (git revert 2675d8afdbad0e61f25dc779329810d243d2081f). The change is confined to one internal hook implementation file and one unit test file with no persisted state, schema, or external side effects; reverting cleanly restores prior behavior (re-exposing the cross-service committedRef comparison bug).

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/adapter-react/src/runtime-snapshots.ts (which carries a medium path floor under pr-risk) affecting selector cache identity gating across useKernelView, useSessionSnapshot, useHistorySnapshot, and useServiceSnapshot. The behavior change is localized, strictly fixes an ADR-0111 cross-service stale-slice and comparator-mismatch bug, introduces no breaking public contract changes, and touches no permissions, build, dependency, or workflow configuration.

Evidence: Verified clean worktree at base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 2675d8afdbad0e61f25dc779329810d243d2081f, tree 85e7df13c1ee7190311dc4788d3e625ba65b8e2e, patch sha256 ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee across packages/adapter-react/src/runtime-snapshots.ts and packages/adapter-react/tests/selectors.test.tsx. Executed bun test packages/adapter-react/tests (13 pass, 0 fail, 103 assertions), bun run --filter '@nodebraid/adapter-react' typecheck:self (pass), git diff --check (clean), and 5 independent read-only behavioral probes (same-value service swap followed by inline re-render, React StrictMode A->B->A ping-pong, useHistorySnapshot swap, selector defined/undefined toggles, and selector throw during swap). Full bun run check and browser suites remain to be executed by agents:run verify.

Rollback: Revert commit 2675d8afdbad0e61f25dc779329810d243d2081f (git revert) to restore packages/adapter-react/src/runtime-snapshots.ts and packages/adapter-react/tests/selectors.test.tsx cleanly. No persisted state, schema, build artifact, or downstream contract migration is involved; rollback has no destructive side effects other than re-exposing the Issue #403 cross-service comparator leakage bug.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #403: fix(adapter-react): scope selector committedRef to active service so service/kernel swaps never leak stale slices into isEqual

### scope-committed-selection-to-service

packages/adapter-react/src/runtime-snapshots.ts scopes committedRef to the active getSnapshot (service/kernel identity) so swapping service or kernel never passes the previous service's committed slice into the new service's isEqual comparator while preserving inline selector/isEqual reference stability within the same service.

Dependencies: none

### add-cross-service-selector-tests

packages/adapter-react/tests/selectors.test.tsx adds regression tests for cross-kernel same-revision isEqual swaps and generic useServiceSnapshot cross-service shape swaps, and passes targeted and full checks.

Dependencies: scope-committed-selection-to-service

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards + Ponytail + PR Risk Review (Round 1) — Issue #403

**Verdict: `PASSED`**

### Verified Immutable Identity
- **Base**: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches `merge-base`)
- **Head**: `2675d8afdbad0e61f25dc779329810d243d2081f`
- **Tree**: `85e7df13c1ee7190311dc4788d3e625ba65b8e2e`
- **Binary Patch SHA-256** (`git diff --no-ext-diff --binary --full-index 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`): `ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee`
- **Working Tree**: clean (verified before and after read-only checks)
- **Changed Files**:
  - `packages/adapter-react/src/runtime-snapshots.ts`
  - `packages/adapter-react/tests/selectors.test.tsx`

---

### Standards Review

**Documented standards checked**: `AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`, `docs/adr/0111-support-react-selectors-service-hooks-and-ssr.md`, `docs/adr/0083-bind-react-runtime-lifecycle-to-a-callback-ref.md`, and project principles (`principle-fix-root-causes`, `principle-laziness-protocol`, `principle-test-behavior-not-implementation`).

- **Hard violations**: None.
  - Preserves all public exports, signatures, narrow dependency boundaries, React 18/19 compatibility, and SSR `getServerSnapshot` + isomorphic layout-effect invariants from ADR-0111 and ADR-0083.
  - Fixes the defect at the single shared authority (`useSelectedSnapshot` in `packages/adapter-react/src/runtime-snapshots.ts`), covering `useKernelView`, `useSessionSnapshot`, `useHistorySnapshot`, and `useServiceSnapshot`. Checked connected files in `packages/adapter-react/src/` (`renderer-projection.ts`, `runtime-mount.ts`, `isomorphic-layout-effect.ts`, `contracts.ts`, `index.ts`): `useOverlayGeometry` stores its cache strictly inside `useMemo(..., [renderer, stableTarget])` with no cross-render ref, so no sibling hook shares this bug.
  - Commit message follows Conventional Commits with `Refs #403`.
- **Smell baseline (Fowler)**: None found in the diff.
  - Scoping `CommittedSelection` by `getSnapshot` (already `useCallback`-bound to `[service]` / `[kernel]` at the only two internal call sites and already in `getSelection`'s dependency array) avoids adding redundant parameters or extra state holders (`principle-laziness-protocol`).
- **Principles alignment**:
  - `principle-fix-root-causes`: Targets the first wrong decision (comparing a new service's slice against a previous service's committed slice) rather than catching errors or clearing caches defensively.
  - `principle-test-behavior-not-implementation`: Regression test drives public hooks (`useKernelView`, `useServiceSnapshot`) and pairs the absence-of-comparison assertion on swap with positive controls before and after the swap proving `isEqual` is invoked on same-service inline re-renders.

---

### Ponytail Review

**What this change does:** Stores the active `getSnapshot` callback alongside the committed selected slice in `committedRef` inside `useSelectedSnapshot`, and checks `Object.is(committed.getSnapshot, getSnapshot)` before invoking `isEqual` on a cold selector read. When a consumer swaps to a different service/kernel, it skips comparing against the old service's slice (preventing stale slices on equal revisions and crashes on differently shaped services) while keeping same-service inline selector reference stability intact.

**Assumed load:** Interactive canvas UIs with 60fps pan/zoom and frequent commits across many mounted React consumers, plus SSR (`renderToString`/`hydrateRoot`), StrictMode, and runtime/service swaps. The added `Object.is` check runs only on the cold `!hasMemo` path (when `service`, `selector`, or `isEqual` changes), adding zero work to the 60fps store-notification hot path and retaining no references to prior services after commit or unmount.

**Blocking findings:** None.

**Non-blocking findings:**
1. **Stable-selector identical-value swap not explicitly exercised** (`packages/adapter-react/src/runtime-snapshots.ts:L64-L67`, `packages/adapter-react/tests/selectors.test.tsx:L601-L647`)
   - **What this is:** `useIsomorphicLayoutEffect` includes `getSnapshot` in `[getSnapshot, selector, value]` so `committedRef.current.getSnapshot` refreshes even when both `selector` and `value` stay `Object.is`-identical across a service swap.
   - **Problem:** The new test uses inline selectors and distinct labels (`Doc A` vs `Doc B`), so removing `getSnapshot` from the effect dependency list would not fail this test (it would only cause one missed reference-reuse hit if a later render switched selectors on the new service).
   - **Fix:** Optional — no code change needed (production deps are already correct and exhaustive); only worth adding a case if stable-selector-to-inline transitions across swaps become a tracked regression.
   - **If we skip it:** No correctness or leak risk; `getSnapshot` is already in the dependency array and guarded by exhaustive hook deps.

**Verdict:** Ship.

**Not checked:** Full repository gate (`bun run check`) and real Chromium browser suite (`@nodebraid/adapter-react` `test:browser`), intentionally deferred to managed `verify` / CI.

---

### Targeted Read-Only Verification Observed at `2675d8afdbad0e61f25dc779329810d243d2081f`
- `bun test packages/adapter-react/tests`: **PASS** (`13 pass, 0 fail`, `103 expect() calls` across `selectors.test.tsx`, `server-rendering.test.tsx`, `types.test.ts`, `index.test.ts`)
- `bun run --filter '@nodebraid/adapter-react' typecheck:self`: **PASS** (`tsgo --noEmit -p tsconfig.json`)
- `bunx oxlint packages/adapter-react/src/runtime-snapshots.ts packages/adapter-react/tests/selectors.test.tsx`: **PASS** (`0 warnings, 0 errors`)
- `bunx prettier --check packages/adapter-react/src/runtime-snapshots.ts packages/adapter-react/tests/selectors.test.tsx`: **PASS**
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`: **PASS**
- Additional read-only React `StrictMode` check via `bun -e` against `packages/adapter-react/src/index.ts`: verified double-render + effect replay preserves same-service inline slice reference, invokes `isEqual` 0 times across `serviceA -> serviceB` and `serviceB -> serviceA` swaps at identical revision, preserves `serviceB` inline reference after swap, and cleans up all listeners (`0/0`) on unmount.

---

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime code in packages/adapter-react/src/runtime-snapshots.ts (minimum path floor: medium under pr-risk policy), changing how useSelectedSnapshot scopes committedRef across service swaps inside React's useSyncExternalStore and useIsomorphicLayoutEffect lifecycle for all four snapshot hooks (useKernelView, useSessionSnapshot, useHistorySnapshot, useServiceSnapshot). No public API signatures, dependencies, build/validation scripts, or agent/governance policies change, and no destructive state or permission boundaries are affected.",
  "evidence": "Reviewed full diff (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 2675d8afdbad0e61f25dc779329810d243d2081f, tree 85e7df13c1ee7190311dc4788d3e625ba65b8e2e, patch SHA-256 ceeaf531d0dfa325c14e3b95d809f95d21fd24d9e0b3bb78603039b963fa54ee) plus connected adapter modules (packages/adapter-react/src/*) and ADR-0111/ADR-0083. Verified targeted read-only checks at head: bun test packages/adapter-react/tests (13 pass, 0 fail, including SSR and new cross-service swap regressions), @nodebraid/adapter-react typecheck:self, oxlint (0 errors/warnings), prettier --check, git diff --check, and a read-only React StrictMode service-swap verification. Real Chromium browser tests and full bun run check remain to be executed by managed verify and CI.",
  "rollback": "Revert commit 2675d8afdbad0e61f25dc779329810d243d2081f (git revert 2675d8afdbad0e61f25dc779329810d243d2081f). The change is confined to one internal hook implementation file and one unit test file with no persisted state, schema, or external side effects; reverting cleanly restores prior behavior (re-exposing the cross-service committedRef comparison bug)."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
