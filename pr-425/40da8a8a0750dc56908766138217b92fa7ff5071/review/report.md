# Verification report

Run: issue-418-r3-20261221 · ZWkang/nodebraid · issue #418

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `2e3685508ba9fd03c9fa92e1ad72a7b4b995bd04`
- Published head: `40da8a8a0750dc56908766138217b92fa7ff5071`
- Reviewed local head: `40da8a8a0750dc56908766138217b92fa7ff5071`
- Tree: `01fccef2da592a89a0217a43104bae5558a8d1df`
- Complete binary patch SHA-256: `e5e2744ddf3541de835944ef2eb3ba1bf9ac7ee23461035cc757a9df831fa73d`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework Provider implementation under packages/layout-elk/src/ (path floor medium), touching async cancellation/promise racing (awaitWithAbort + pre-load abort guard), ELK layered compound FIXED_RATIO port-constraint fallback for boundary-crossing hierarchical edges, and ELK stress scale-aware fixed-node translation tolerance. Changes are backward-compatible within existing @nodebraid/layout-elk and ADR-0026/ADR-0118 contracts.
- spec: medium — Modifies public framework implementation under packages/layout-elk/src/ (mandatory medium path floor) affecting ELK Layered compound port constraint selection, async AbortSignal cancellation around ELK loader/worker/layout boundaries, and ELK Stress fixed-node translation validation tolerance. All changes are backward-compatible defect fixes within @nodebraid/layout-elk.
- packages/layout-elk/src/elk-layout-engine.ts: minimum medium risk.
- packages/layout-elk/src/elk-runtime.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework Provider implementation under packages/layout-elk/src/ (path floor medium), touching async cancellation/promise racing (awaitWithAbort + pre-load abort guard), ELK layered compound FIXED_RATIO port-constraint fallback for boundary-crossing hierarchical edges, and ELK stress scale-aware fixed-node translation tolerance. Changes are backward-compatible within existing @nodebraid/layout-elk and ADR-0026/ADR-0118 contracts.

Evidence: Audited cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..40da8a8a0750dc56908766138217b92fa7ff5071 (tree 01fccef2da592a89a0217a43104bae5558a8d1df, patch e5e2744ddf3541de835944ef2eb3ba1bf9ac7ee23461035cc757a9df831fa73d), connected callers, ADR-0026/ADR-0118, and CONTEXT.md; verified R2 Case 4 test fix exercises elk-layout-engine.ts:92; observed green oxlint, prettier --check, tsgo --noEmit, git diff --check, and bun test packages/layout-elk/tests/ (27/27 pass, 235 assertions). Route: quick-human.

Rollback: Revert commits 6b0c0519, 2e368550, and 40da8a8a (or revert the merge commit on main); self-contained code and test changes in packages/layout-elk with no persisted state, schema, or dependency impact.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/layout-elk/src/ (mandatory medium path floor) affecting ELK Layered compound port constraint selection, async AbortSignal cancellation around ELK loader/worker/layout boundaries, and ELK Stress fixed-node translation validation tolerance. All changes are backward-compatible defect fixes within @nodebraid/layout-elk.

Evidence: Reviewed full cumulative diff 655a38f45e10ef712a43b27cd86a4110e0d58aca..40da8a8a0750dc56908766138217b92fa7ff5071 (tree 01fccef2da592a89a0217a43104bae5558a8d1df, patch e5e2744ddf3541de835944ef2eb3ba1bf9ac7ee23461035cc757a9df831fa73d) across 4 files in packages/layout-elk/src/ and packages/layout-elk/tests/, connected callers in packages/layout-api/src/layout-engine.ts and packages/plugin-layout/src/layout-plugin.ts, and ADRs 0023, 0026, and 0118. Observed bun test packages/layout-elk/tests/ pass (27/27 tests, 235 assertions) and verified all three Issue #418 reproductions.

Rollback: Revert commits 40da8a8a, 2e368550, and 6b0c0519 (or revert the merge commit on main) in a single git revert with no data migration, schema change, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

fix(layout-elk): fix compound port FIXED_RATIO crash on hierarchical edges, AbortSignal hang during loader await, and scaled stress fixed-node tolerance

### compound-fixed-ratio

Only compound nodes crossed by layered INCLUDE_CHILDREN hierarchical edges downgrade FIXED_RATIO to FIXED_ORDER

Dependencies: none

### abort-loader-await

awaitWithAbort prevents AbortSignal hang and unhandledRejection leaks across loadElk, worker, and layout; config-capture abort prevents elkFactory invocation

Dependencies: none

### stress-scaled-tolerance

nearlyEqual scales tolerance with coordinate, padding, and node size magnitudes while rejecting genuine drift

Dependencies: none

### regression-tests

All layout-elk unit tests and managed full check pass

Dependencies: compound-fixed-ratio, abort-loader-await, stress-scaled-tolerance

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards Code Review R3 — Issue #418

### Review Identity
- **Base**: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **Head**: `40da8a8a0750dc56908766138217b92fa7ff5071`
- **Tree**: `01fccef2da592a89a0217a43104bae5558a8d1df`
- **Binary Patch SHA-256**: `e3dc512fd96113ddebc87b66fdc07d5a660eab4418e00978e7cf23181d1a5f10`
- **Commits**:
  - `6b0c0519` `fix(layout-elk): guard compound FIXED_RATIO crash, abort loader await, and scaled stress tolerance`
  - `2e368550` `fix(layout-elk): observe rejection before throwIfAborted and include node size scale`
  - `40da8a8a` `test(layout-elk): abort via direction getter after resolveCapabilities`
- **Changed Files**:
  - `packages/layout-elk/src/elk-layout-engine.ts`
  - `packages/layout-elk/src/elk-runtime.ts`
  - `packages/layout-elk/tests/compound-ports-worker.test.ts`
  - `packages/layout-elk/tests/incremental.test.ts`

### Verdict
**PASSED** (`Verdict: Ship.`)

### Summary (`ponytail-review` + Repo Standards)
What this change does: Fixes three `@nodebraid/layout-elk` reliability bugs — (1) downgrades `elk.portConstraints` from `FIXED_RATIO` to `FIXED_ORDER` only on compound nodes crossed by hierarchical edges under ELK layered `INCLUDE_CHILDREN`, preventing an `elkjs` null-dereference crash; (2) races `loadElk()` and `getElkApiConstructor()` against `AbortSignal` via shared `awaitWithAbort` (observing rejections before `throwIfAborted()` to avoid `unhandledRejection` leaks) and guards before `loadElk()`/`runElkWithWorker`; and (3) scales `nearlyEqual` tolerance in ELK stress `fixedComponentTranslation` by coordinate/layout/node-size magnitude (`Math.max(1e-7, magnitude * 16 * Number.EPSILON)`) so float64 rounding at large coordinates, padding, or sizes no longer triggers false `INCONSISTENT_FIXED_TRANSLATION` errors while genuine drift still fails.

**R2 Standards Finding Verification (Cleanly Fixed)**:
- In `packages/layout-elk/tests/compound-ports-worker.test.ts:1478-1500`, Case 4 `abortingConfig` now sets plain `algorithm: 'layered' as const` and aborts inside `get direction(): 'RIGHT'`.
- Traced across `packages/layout-api/src/layout-engine.ts:78-82`, `packages/layout-elk/src/elk-config.ts:36-54`, and `packages/layout-elk/src/elk-layout-engine.ts:81-96`: `resolveCapabilities` reads `algorithm` without aborting, `elk-layout-engine.ts:82` passes while unaborted, `resolveElkLayoutConfig` triggers `get direction()` and aborts, and `elk-layout-engine.ts:92` (`context.signal.throwIfAborted()`) fires before `loadElk()` at line 96 is invoked (keeping `configAbortFactoryCalls === 0`, whereas removing line 92 would schedule `loadElk()`'s microtask and invoke `elkFactory`).

**Findings**:
- Hard violations: None.
- Judgement calls / Fowler smells / ponytail-review items: None.

**What Was Checked** (assuming interactive browser/Node canvas layout load, tens to thousands of nodes):
- Full cumulative diff and surrounding code in `packages/layout-elk/src/elk-runtime.ts`, `packages/layout-elk/src/elk-layout-engine.ts`, `packages/layout-elk/src/elk-config.ts`, `packages/layout-elk/src/contracts.ts`, `packages/layout-elk/src/index.ts`, `packages/layout-api/src/layout-engine.ts`, `packages/layout-elk/tests/compound-ports-worker.test.ts`, and `packages/layout-elk/tests/incremental.test.ts`.
- Verified `awaitWithAbort` (`packages/layout-elk/src/elk-runtime.ts:56-80`) attaches `promise.catch(() => {})` before `signal.throwIfAborted()`, cleans up abort listeners in `finally`, does not leak to public `packages/layout-elk/src/index.ts`, and preserves `createCachedElkLoader` failure cache eviction.
- Verified `hierarchicalBoundaryCrossedCompounds` (`packages/layout-elk/src/elk-layout-engine.ts:213-239, 281-287`) matches the exact symmetric difference of strict ancestor sets (covering external-to-child, parent/parent-port-to-child, child-to-parent, and multi-level crossings while preserving `FIXED_RATIO` on non-crossed containers and `SEPARATE_CHILDREN`/`INHERIT` modes).
- Verified `fixedComponentTranslation` and `nearlyEqual` (`packages/layout-elk/src/elk-layout-engine.ts:655-698, 778-783`) preserve the exact `1e-7` tolerance for normal coordinates (up to ~`2.8e7`), reject non-finite values, include both anchor and node dimensions in axis scales, and still reject genuine relative drift.
- Read-only checks at `40da8a8a0750dc56908766138217b92fa7ff5071`: `git diff --check` clean, `oxlint packages/layout-elk` (0 warnings, 0 errors), `prettier --check` on all 4 changed files passed, `tsgo --noEmit -p packages/layout-elk/tsconfig.json` passed, `bun test packages/layout-elk/tests/` passed (27 pass, 0 fail, 235 assertions), plus direct `elkjs` boundary-crossing probes.
- **Not checked**: Full workspace build, root cross-package integration tests (`tests/layout-providers.test.ts`, `tests/boundary-reads.test.ts`), and browser/docs checks (`bun run check`), which require building workspace `dist/` artifacts outside read-only review scope.

### `pr-risk` Assessment
- **level**: `medium`
- **route**: `quick-human`
- **rationale**: Modifies public framework Provider implementation under `packages/layout-elk/src/` (path floor `medium`), touching async cancellation/promise racing (`awaitWithAbort` + pre-load abort guard), ELK layered compound `FIXED_RATIO` port-constraint fallback for boundary-crossing hierarchical edges, and ELK stress scale-aware fixed-node translation tolerance. Changes are backward-compatible within existing `@nodebraid/layout-elk` and ADR-0026/ADR-0118 contracts, introduce no new dependencies or exported APIs, and do not touch high-risk policy, workflow, build, or security boundaries.
- **evidence**: Audited cumulative diff `655a38f4..40da8a8a` (patch SHA-256 `e3dc512fd96113ddebc87b66fdc07d5a660eab4418e00978e7cf23181d1a5f10`), connected callers (`packages/layout-api/src/layout-engine.ts`, `packages/layout-elk/src/elk-config.ts`), ADR-0026/ADR-0118, and `CONTEXT.md`; verified R2 Case 4 test fix exercises `elk-layout-engine.ts:92`; observed green `oxlint`, `prettier --check`, `tsgo --noEmit`, `git diff --check`, and `bun test packages/layout-elk/tests/` (27/27 pass, 235 assertions) at `40da8a8a0750dc56908766138217b92fa7ff5071`. Full repo `bun run check` remains for managed `verify`.
- **rollback**: Revert commits `6b0c0519`, `2e368550`, and `40da8a8a` (or revert the merge commit on `main`); self-contained code and test changes in `packages/layout-elk` with no persisted state, schema, or dependency impact.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
