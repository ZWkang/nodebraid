## Spec Compliance Review R3 & PR Risk Classification — Issue #418

### Reviewed Identity
- **Base (`merge-base`):** `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head:** `40da8a8a0750dc56908766138217b92fa7ff5071`
- **Tree:** `01fccef2da592a89a0217a43104bae5558a8d1df`
- **Binary Patch SHA-256:** `e3dc512fd96113ddebc87b66fdc07d5a660eab4418e00978e7cf23181d1a5f10`
- **Commits:**
  - `6b0c0519` — `fix(layout-elk): guard compound FIXED_RATIO crash, abort loader await, and scaled stress tolerance`
  - `2e368550` — `fix(layout-elk): observe rejection before throwIfAborted and include node size scale`
  - `40da8a8a` — `test(layout-elk): abort via direction getter after resolveCapabilities`
- **Changed Files:**
  - `packages/layout-elk/src/elk-layout-engine.ts`
  - `packages/layout-elk/src/elk-runtime.ts`
  - `packages/layout-elk/tests/compound-ports-worker.test.ts`
  - `packages/layout-elk/tests/incremental.test.ts`

### Verdict
**`PASSED`** — 0 spec findings (no missing/partial requirements, no scope creep, no incorrect implementations).

### Acceptance-Criteria Checklist (Issue #418)
1. **Compound `FIXED_RATIO` crash fix on hierarchical edges (ADR-0118):** **PASS**
   - `packages/layout-elk/src/elk-layout-engine.ts` (`buildElkGraph`) computes `effectiveHierarchyHandling` once and collects `hierarchicalBoundaryCrossedCompounds` as the exact symmetric difference of strict ancestors of each edge's endpoints when `algorithm === 'layered'`, `effectiveHierarchyHandling === 'INCLUDE_CHILDREN'`, and `hasNesting` is true.
   - Only compound nodes whose boundary is crossed and whose requested constraint (inferred or explicit `config.portConstraints`) is `'FIXED_RATIO'` are downgraded to `'FIXED_ORDER'`; uncrossed compounds retain `'FIXED_RATIO'` and leaves retain `'FIXED_POS'`.
   - Covered in `packages/layout-elk/tests/compound-ports-worker.test.ts` across entering (`ext -> child`, left/top, default and explicit `FIXED_RATIO`), parent-to-child + multi-level `ext -> grandchild`, exiting (`child -> sibling`), and selective per-compound preservation. Independently probed across all 4 directions, all 4 port sides, and `hierarchyHandling` values without error.
2. **`AbortSignal` loader await, sync-abort rejection safety, and config-capture abort guard (ADR-0026, ADR-0118):** **PASS**
   - `packages/layout-elk/src/elk-runtime.ts` introduces internal `awaitWithAbort<T>(promise, signal)` (not re-exported from `packages/layout-elk/src/index.ts`), attaching `promise.catch(() => {})` before `signal.throwIfAborted()` so an already-aborted signal paired with a rejected promise cannot leak `unhandledRejection`, racing against a once-bound `abort` listener with `finally` cleanup.
   - Applied to `loadElk()` in `packages/layout-elk/src/elk-layout-engine.ts`, `getElkApiConstructor()` in `runElkWithWorker`, and `layoutPromise` in `runElkLayout`. `createCachedElkLoader` and `getElkApiConstructor` continue clearing cached promises on rejection so subsequent retries succeed.
   - `packages/layout-elk/src/elk-layout-engine.ts` checks `context.signal.throwIfAborted()` at line 92 after `resolveElkLayoutConfig` / `buildElkGraph` and before evaluating `loadElk()` or `runElkWithWorker`.
   - `packages/layout-elk/tests/compound-ports-worker.test.ts` covers hanging `elkFactory` abort, late rejection cache-clear + retry with zero `unhandledRejection`, sync abort+throw and sync abort+reject inside `instance.layout()`, and config-capture abort via `get direction()` (passing `defineLayoutEngine`'s `resolveCapabilities` and entry check to specifically exercise line 92 and assert `configAbortFactoryCalls === 0`).
3. **ELK Stress `fixedComponentTranslation` scale-aware tolerance (ADR-0023, ADR-0026):** **PASS**
   - `packages/layout-elk/src/elk-layout-engine.ts` (`fixedComponentTranslation`, `nearlyEqual`) computes per-axis `scaleX`/`scaleY` from `|layout|`, `|translation.orig|`, `|translation.layout|`, anchor `size.width`/`size.height`, and node `size.width`/`size.height`, using `Math.max(1e-7, magnitude * (16 * Number.EPSILON))` with finiteness guards on `left`, `right`, and `scale`.
   - Preserves the `1e-7` floor at ordinary scales, tolerates float64 shift and center round-trip rounding at large coordinates/padding/node dimensions, and still rejects genuine relative fixed-node drift with `LayoutError('INVALID_PROPOSAL', ..., { issue: 'INCONSISTENT_FIXED_TRANSLATION', nodeId })`.
   - Covered in `packages/layout-elk/tests/incremental.test.ts` (`-5e9` span, `padding: 1e10`, `1e16 + 2` with `padding: 1`, `size.width: 1e10`, and 1px drift rejection). Independently probed on extreme scales (`1e140`), huge `size.height`, and movable-node induced shifts.
4. **Regression tests & verification:** **PASS (within read-only review scope)**
   - `bun test packages/layout-elk/tests/` passed (`27 pass, 0 fail, 235 expect() calls`) and all three Issue #418 minimal reproductions passed against the reviewed head. Full-repository `bun run check` remains owned by `agents:run verify` / CI and was not executed in this read-only review.

### PR Risk Classification (`pr-risk`)
```yaml
risk:
  level: medium
  route: quick-human
  rationale: >-
    Modifies public framework implementation under packages/layout-elk/src/ (mandatory
    medium path floor) affecting ELK Layered compound port constraint selection,
    async AbortSignal cancellation around ELK loader/worker/layout boundaries, and
    ELK Stress fixed-node translation validation tolerance. No public exports,
    permissions, credentials, build/validation configs, or destructive state contracts
    are changed, and all changes are backward-compatible defect fixes within
    @nodebraid/layout-elk.
  evidence: >-
    Reviewed full cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..40da8a8a0750dc56908766138217b92fa7ff5071
    (tree 01fccef2da592a89a0217a43104bae5558a8d1df, binary patch sha256
    e3dc512fd96113ddebc87b66fdc07d5a660eab4418e00978e7cf23181d1a5f10) across 4 files in
    packages/layout-elk/src/ and packages/layout-elk/tests/, connected callers in
    packages/layout-api/src/layout-engine.ts and packages/plugin-layout/src/layout-plugin.ts,
    and ADRs 0023, 0026, and 0118. Observed bun test packages/layout-elk/tests/ pass
    (27/27 tests, 235 assertions) and verified all three Issue #418 reproductions plus
    additional direction/side/hierarchyHandling and large-scale stress probes at head
    40da8a8a0750dc56908766138217b92fa7ff5071. Verification limit: full-repo bun run check
    was not run in this read-only review.
  rollback: >-
    Revert commits 40da8a8a, 2e368550, and 6b0c0519 (or revert the merge commit on main)
    in a single git revert with no data migration, schema change, or irreversible side
    effects.
```