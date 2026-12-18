# Standards Code Review — Issue #337 (`@nodebraid/layout-elk`)

**Verdict:** `passed` (`Ship.`)

## Revision Identity (Verified)

- **Base:** `384cdd12b9915d40115608daeb37bc2ceb6902c9` (matches `git merge-base`)
- **Head:** `f4009192549348b4a43df0613f44ddd2bd1984de`
- **Tree:** `7ae9bbab4b5754e79d92e76987a806286fdb25e0`
- **Canonical Binary Patch SHA-256:** `cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868` (verified via `patchDigest` in `scripts/local-agent-run.ts`)
- **Working Tree:** clean (`git status --short` empty, `git diff --check` clean)
- **Commit:** `f4009192` — `fix(layout-elk): guard ELK worker register failures against unhandled rejections and hangs`
- **Changed Files:**
  - `packages/layout-elk/src/elk-runtime.ts` (+76 / -2)
  - `packages/layout-elk/tests/compound-ports-worker.test.ts` (+86 / -0)

## What this change does

`elkjs`'s `ELK` constructor posts an internal `register` message to the worker and attaches `.catch(console.err)` (where `console.err` is `undefined`), so any synchronous `postMessage` throw or worker `{ id, error }` reply to `register` leaks an `unhandledRejection` and can leave `runElkWithWorker` hanging on `layout()`. This change arms the abort and worker-error listeners before constructing `ElkApi`, wraps valid workers in `createRegisterGuardedWorker` to intercept `register` throws and error replies, terminates the worker once while propagating the original error, and settles `elkjs`'s unguarded internal register promise so nothing leaks. It adds three end-to-end regression tests through `createElkLayoutEngine({ workerFactory }).compute(...)` covering synchronous throws, async error replies, and synchronous error replies.

## Assumed Load

Browser or Bun app invoking `createElkLayoutEngine({ workerFactory }).compute(...)` interactively or under `'cancel-previous'` concurrency (fresh single-use worker per compute call, terminated in `finally`). No shared mutable state is introduced across calls; per-run wrapper closures are GC-collected with the terminated worker.

## Findings by Severity

### Must fix
None.

### Should fix
None.

### Nice to have

1. **Read `data.error` once when intercepting register replies** (`packages/layout-elk/src/elk-runtime.ts:L192-193`)
   - **What this is:** The `onmessage` wrapper checks `if (data.error)` and then passes `data.error` to `onRegisterFailure(data.error)`.
   - **Problem:** A custom `ElkWorkerLike` object with a getter on `event.data.error` (like the `event.error` getter already guarded in `extractWorkerError` at `L230-233` and tested in case 1 of `compound-ports-worker.test.ts`) gets read twice, and a stateful getter could return a different value on the second read. Real Web Workers are unaffected because structured cloning creates plain data properties.
   - **Fix:** Bind once before branching: `const registerError = data.error; if (registerError) { onRegisterFailure(registerError); ... }`.
   - **If we skip it:** Real Web Workers behave identically; only a custom JS worker stub with a non-idempotent `data.error` getter would see two reads.

## Standards, Principles & Smell Baseline Check

- **Fix Root Causes (`principle-fix-root-causes`):** Verified against `node_modules/elkjs/lib/elk-api.js:L64-69,L122-172` and `node_modules/elkjs/lib/elk-worker.js:L79560-79580`. Targets the real upstream `elkjs` constructor bug at the responsible worker boundary without masking errors, adding retries, or altering error values.
- **Boundary Discipline (`principle-boundary-discipline`, ADR-0026, ADR-0028, ADR-0118):** Scoped cleanly inside `elk-runtime.ts`; `contracts.ts` and `elk-layout-engine.ts` stay untouched; preserves `elk-api.js`'s validation error when `activeWorker` is null/non-object or lacks `postMessage`; propagates raw provider errors without side-effectful logging.
- **Laziness Protocol (`principle-laziness-protocol`):** Small, single-purpose private helper (`createRegisterGuardedWorker`), zero new exports/config/dependencies, preserves `this` receiver on `worker.postMessage` and `worker.terminate` for native Web Workers.
- **Test Behavior, Not Implementation (`principle-test-behavior-not-implementation`):** Cases 7–9 drive the public `createElkLayoutEngine({ workerFactory }).compute(...)` seam, assert observable rejection values, single termination, absence of `layout` posting on sync failures, prompt rejection (no hang), and zero `unhandledRejection`s; no existing assertions weakened or removed.
- **Repo Standards & Fowler Smell Baseline:** Clean naming, formatting, linting, typing, Conventional Commit format, and domain terminology (`CONTEXT.md`). No hard standard violations or material baseline smells.

## Observed Read-Only Checks (at `f4009192549348b4a43df0613f44ddd2bd1984de`)

- `bun test packages/layout-elk/tests/` — **PASS** (`22 pass, 0 fail`, `151 expect()` calls across 3 files, including real Bun `Worker` with `elkjs/lib/elk-worker.min.js`)
- `bunx oxlint packages/layout-elk/src/elk-runtime.ts packages/layout-elk/tests/compound-ports-worker.test.ts` — **PASS** (0 warnings, 0 errors)
- `bunx prettier --check packages/layout-elk/src/elk-runtime.ts packages/layout-elk/tests/compound-ports-worker.test.ts` — **PASS**
- `bun run --filter '@nodebraid/layout-elk' typecheck:self` — **PASS** (`tsgo --noEmit -p tsconfig.json`)
- `git diff --check 384cdd12b9915d40115608daeb37bc2ceb6902c9..HEAD` — **PASS** (no whitespace/conflict issues)

**Not checked (read-only verification boundaries):** Full repository gate (`bun run check`), package production build / declaration check (`packages/layout-elk` build), real Chromium browser suite, and root cross-package `tests/layout-providers.test.ts` (requires building `@nodebraid/core` `dist/`, which is unbuilt in the worktree and skipped to preserve read-only review constraints).

## `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime code in packages/layout-elk/src/elk-runtime.ts (minimum medium path floor) affecting Worker setup ordering, lifecycle termination, and elkjs register message/error interception. Public APIs and contracts remain backwards-compatible, no sensitive boundaries or build/agent policies change, and no high-risk conditions apply; focused human review of the worker lifecycle and register-interception boundary is warranted.",
  "evidence": "Verified base 384cdd12b9915d40115608daeb37bc2ceb6902c9, head f4009192549348b4a43df0613f44ddd2bd1984de, tree 7ae9bbab4b5754e79d92e76987a806286fdb25e0, and canonical binary patch SHA-256 cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868 across packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts. Read connected code (packages/layout-elk/src/elk-layout-engine.ts, packages/layout-elk/src/contracts.ts, node_modules/elkjs/lib/elk-api.js) and observed passing read-only checks at head: bun test packages/layout-elk/tests/ (22 pass, 0 fail, including real Bun Worker and 3 new register-failure regressions), oxlint (0 warnings/errors), prettier --check, @nodebraid/layout-elk typecheck:self, and git diff --check. Full repo check, package build, and cross-package tests/layout-providers.test.ts remain for full verification.",
  "rollback": "Revert commit f4009192549348b4a43df0613f44ddd2bd1984de cleanly with git revert; the change is isolated to packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts with no persisted state, schema, dependency, or public API changes and no irreversible effects."
}
```
