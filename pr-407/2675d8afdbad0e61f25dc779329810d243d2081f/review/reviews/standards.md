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