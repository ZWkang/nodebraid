# Verification report

Run: issue-337-r1-20261218 · ZWkang/nodebraid · issue #337

## Reviewed and published source

- Review base: `384cdd12b9915d40115608daeb37bc2ceb6902c9`
- Independently prepared append parent: `384cdd12b9915d40115608daeb37bc2ceb6902c9`
- Published head: `f4009192549348b4a43df0613f44ddd2bd1984de`
- Reviewed local head: `f4009192549348b4a43df0613f44ddd2bd1984de`
- Tree: `7ae9bbab4b5754e79d92e76987a806286fdb25e0`
- Complete binary patch SHA-256: `cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework runtime code in packages/layout-elk/src/elk-runtime.ts (minimum medium path floor) affecting Worker setup ordering, lifecycle termination, and elkjs register message/error interception. Public APIs and contracts remain backwards-compatible, no sensitive boundaries or build/agent policies change, and no high-risk conditions apply; focused human review of the worker lifecycle and register-interception boundary is warranted.
- spec: medium — Modifies public package runtime implementation in packages/layout-elk/src/elk-runtime.ts (meeting the packages/*/src/ medium path floor) to adjust Web Worker lifecycle ordering and proxy elkjs worker messaging for register-phase failures. Public exports, API contracts, dependencies, and workflow/build policies are unchanged, and impact is scoped to worker-mode ELK layout execution.
- packages/layout-elk/src/elk-runtime.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework runtime code in packages/layout-elk/src/elk-runtime.ts (minimum medium path floor) affecting Worker setup ordering, lifecycle termination, and elkjs register message/error interception. Public APIs and contracts remain backwards-compatible, no sensitive boundaries or build/agent policies change, and no high-risk conditions apply; focused human review of the worker lifecycle and register-interception boundary is warranted.

Evidence: Verified base 384cdd12b9915d40115608daeb37bc2ceb6902c9, head f4009192549348b4a43df0613f44ddd2bd1984de, tree 7ae9bbab4b5754e79d92e76987a806286fdb25e0, and canonical binary patch SHA-256 cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868 across packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts. Read connected code (packages/layout-elk/src/elk-layout-engine.ts, packages/layout-elk/src/contracts.ts, node_modules/elkjs/lib/elk-api.js) and observed passing read-only checks at head: bun test packages/layout-elk/tests/ (22 pass, 0 fail, including real Bun Worker and 3 new register-failure regressions), oxlint (0 warnings/errors), prettier --check, @nodebraid/layout-elk typecheck:self, and git diff --check. Full repo check, package build, and cross-package tests/layout-providers.test.ts remain for full verification.

Rollback: Revert commit f4009192549348b4a43df0613f44ddd2bd1984de cleanly with git revert; the change is isolated to packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts with no persisted state, schema, dependency, or public API changes and no irreversible effects.

### spec risk: medium

Impact and reasoning: Modifies public package runtime implementation in packages/layout-elk/src/elk-runtime.ts (meeting the packages/*/src/ medium path floor) to adjust Web Worker lifecycle ordering and proxy elkjs worker messaging for register-phase failures. Public exports, API contracts, dependencies, and workflow/build policies are unchanged, and impact is scoped to worker-mode ELK layout execution.

Evidence: Verified at head f4009192549348b4a43df0613f44ddd2bd1984de, tree 7ae9bbab4b5754e79d92e76987a806286fdb25e0, canonical binary patch SHA-256 cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868 across packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts, plus connected callers in packages/layout-elk/src/elk-layout-engine.ts and tests/layout-providers.test.ts. Ran bun test packages/layout-elk/tests/ (22 pass, 0 fail, 151 expect() calls, including real Bun Worker elkjs/lib/elk-worker.min.js) and verified the Issue #337 reproduction and layout-phase synchronous postMessage throw edge cases with zero unhandledRejection events and single worker termination.

Rollback: Revert commit f4009192549348b4a43df0613f44ddd2bd1984de across packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts. No persistent state, schema, or public contract migration is involved; reverting only restores the pre-existing Issue #337 worker register failure modes.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #337: prevent unhandled rejection and hang when ELK worker register fails or postMessage throws

### guard-elk-worker-register

Guard elkjs internal register postMessage throws and register error replies in runElkWithWorker so compute() rejects promptly, terminates the worker once, and emits zero unhandledRejection events, with regression tests in packages/layout-elk/tests/.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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


## Spec review

Verdict: passed. [Original report](reviews/spec.md)

# Spec Code Review — Issue #337 (`@nodebraid/layout-elk`)

## Verdict
**`passed`**

## Revision Identity (Verified)
- **Base (`HEAD^` / merge-base):** `384cdd12b9915d40115608daeb37bc2ceb6902c9`
- **Head:** `f4009192549348b4a43df0613f44ddd2bd1984de` (`fix(layout-elk): guard ELK worker register failures against unhandled rejections and hangs`)
- **Tree:** `7ae9bbab4b5754e79d92e76987a806286fdb25e0`
- **Canonical binary patch SHA-256:** `cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868`
- **Working tree:** clean (`git status --short` empty before and after test execution)
- **Changed files (2 files, +162/-2):**
  - `packages/layout-elk/src/elk-runtime.ts` (+76/-2)
  - `packages/layout-elk/tests/compound-ports-worker.test.ts` (+86/-0)

## Acceptance Criteria Verification
- **AC 1** (*"When `worker.postMessage()` throws synchronously during worker registration or layout, `createElkLayoutEngine({ workerFactory }).compute()` rejects with the error, terminates the worker once, and emits zero `unhandledRejection` events."*): **Met.**
  - *Registration throw*: `createRegisterGuardedWorker()` in `packages/layout-elk/src/elk-runtime.ts` intercepts `cmd: 'register'`, catches synchronous throws from `worker.postMessage(message)`, invokes `onRegisterFailure(error)` (`terminate()` once + `rejectCancelOrError(error)`), and resolves `elkjs`'s unguarded constructor register promise via `elkOnMessage?.({ data: { id: msg.id, data: {} } })`. Post-constructor `if (terminated) return await cancelOrError;` exits before posting `layout`. Verified by unit test case 7 and direct Issue #337 Case 1 reproduction (`rejected:postMessage boom`, `terminated: 1`, `unhandled: []`).
  - *Layout throw*: Non-`register` messages pass through to `worker.postMessage(message)` inside `elkjs`'s `PromisedWorker` `new Promise(...)` executor, rejecting `layoutPromise` and terminating once in `finally`. Verified directly via `bun -e` both when `register` succeeds and when `register` never replies (`terminated: 1`, `unhandled: []`).
- **AC 2** (*"When the worker responds with an error to `cmd: 'register'`, `compute()` rejects promptly with that error (not hanging), terminates the worker once, and emits zero `unhandledRejection` events."*): **Met.**
  - `createRegisterGuardedWorker()` tracks `hasRegisterId` / `registerMessageId` before `worker.postMessage(message)` and intercepts truthy `data.error` responses matching `registerMessageId` (consistent with `elkjs`'s `if (json.error)` check), calling `onRegisterFailure(data.error)` and settling `elkjs`'s internal register promise with `{ data: { id: registerMessageId, data: {} } }`. Covers both async (`queueMicrotask`) and synchronous replies. Verified by test cases 8 & 9 and direct Issue #337 Case 2 reproduction (`rejected:register failed`, `terminated: 1`, `unhandled: []`).
- **AC 3** (*"Existing real Bun Worker (`elkjs/lib/elk-worker.min.js`), mock Worker, AbortSignal cancellation, and `worker` error-event tests continue to pass without weakening assertions."*): **Met.**
  - Diff on `packages/layout-elk/tests/compound-ports-worker.test.ts` is strictly additive (`+86/-0`); zero existing lines or assertions were weakened or altered.
  - `bun test packages/layout-elk/tests/`: **22 pass, 0 fail, 151 expect() calls** across 3 files (`incremental.test.ts`, `index.test.ts`, `compound-ports-worker.test.ts`), including real Bun Worker (`elkjs/lib/elk-worker.min.js`), mock Worker + `AbortSignal`, and worker `'error'` event suites.
- **AC 4** (*"Regression tests in `packages/layout-elk/tests/` cover both failure modes and verify zero `unhandledRejection` events and worker termination."*): **Met.**
  - Cases 7, 8, and 9 in `packages/layout-elk/tests/compound-ports-worker.test.ts` cover synchronous `register` `postMessage` throw, async worker error reply to `register` (with 250ms hang guard), and synchronous worker error reply to `register`, asserting exact rejection, single `terminate()` call, no `layout` dispatch on sync register failure, and `expect(unhandled).toEqual([])` after a 20ms flush.

## Findings
- **(a) Missing or partial requirements:** None blocking.
  - *Minor non-blocking test-coverage note:* AC 1 mentions *"When `worker.postMessage()` throws synchronously during worker registration or layout"*. Both behaviors work and were verified directly, but `packages/layout-elk/tests/compound-ports-worker.test.ts` only tests a `workerFactory` synchronous `postMessage` throw during `register` (case 7, asserting `registerThrowLayoutCalls === 0`); there is no dedicated `workerFactory` regression test where `register` succeeds and `worker.postMessage()` throws synchronously on `cmd: 'layout'` (existing case 2 tests `elkFactory.layout()` instead). Because AC 4 targets *"both failure modes"* from the issue summary and the runtime satisfies AC 1 for both phases, this is non-blocking.
- **(b) Scope creep:** None. Moving `new ElkApi(...)` below `cancelOrError` listener setup and adding `typeof activeWorker === 'object' && activeWorker !== null` guards is necessary to keep pre-existing invalid-worker error semantics intact while capturing register failures during construction.
- **(c) Wrong implementation:** None found. Verified against `elkjs/lib/elk-api.js` (`PromisedWorker` stores `resolvers[id]` before calling `worker.postMessage(msg)` and settles via `setTimeout(..., 0)`); also verified edge cases where `worker.terminate()` throws during register failure and where `workerFactory` returns an object missing `postMessage`.

## `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public package runtime implementation in packages/layout-elk/src/elk-runtime.ts (meeting the packages/*/src/ medium path floor) to adjust Web Worker lifecycle ordering and proxy elkjs worker messaging for register-phase failures. Public exports, API contracts, dependencies, and workflow/build policies are unchanged, and impact is scoped to worker-mode ELK layout execution.",
  "evidence": "Verified at head f4009192549348b4a43df0613f44ddd2bd1984de, tree 7ae9bbab4b5754e79d92e76987a806286fdb25e0, canonical binary patch SHA-256 cc7ed0dbc8c48c5f17cf8b0e2901a87ef720f15d3a00c88fd8151ce83b4c5868 across packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts, plus connected callers in packages/layout-elk/src/elk-layout-engine.ts and tests/layout-providers.test.ts. Ran bun test packages/layout-elk/tests/ (22 pass, 0 fail, 151 expect() calls, including real Bun Worker elkjs/lib/elk-worker.min.js) and verified the Issue #337 reproduction and layout-phase synchronous postMessage throw edge cases with zero unhandledRejection events and single worker termination.",
  "rollback": "Revert commit f4009192549348b4a43df0613f44ddd2bd1984de across packages/layout-elk/src/elk-runtime.ts and packages/layout-elk/tests/compound-ports-worker.test.ts. No persistent state, schema, or public contract migration is involved; reverting only restores the pre-existing Issue #337 worker register failure modes."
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
