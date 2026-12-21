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