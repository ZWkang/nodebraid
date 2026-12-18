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