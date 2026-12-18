## Spec Compliance Review (R3 Re-verification) — Issue #329 (`@nodebraid/plugin-renderer`)

- **Verdict**: `passed`
- **Spec Source**: `<LOCAL_STATE>` (`ZWkang/nodebraid#329`), `CONTEXT.md`, ADR-0004, ADR-0044, ADR-0065
- **Reviewed Worktree**: `<WORKSPACE>` (clean working tree; `git status --short` empty; `git diff --check` clean)
- **Revision Identity (verified directly)**:
  - `base`: `5c1ce97eff3e5ee126c485a785687234c1863c2f` (confirmed `merge-base`)
  - `head`: `ff5d2165e0f80e2381ee87558ad5f290832ce4fb` (`fix(plugin-renderer): stop inbound sync and dispatch after context.signal abort`)
  - `tree`: `082c98dd61de66e30f12d7b7fbb443b5ac38bd5b`
  - `patch` (canonical `patchDigest`): `0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8`
  - `changedFiles`:
    - `packages/plugin-renderer/src/renderer-plugin.ts`
    - `packages/plugin-renderer/tests/index.test.ts`

### Checks Executed at Reviewed Revision
1. `bun test packages/plugin-renderer/tests/` -> **29 pass, 0 fail, 180 `expect()` calls** across `index.test.ts` and `types.test.ts`.
2. Issue #329 executable reproduction script run directly against `./packages/plugin-renderer/src/index.ts` -> `{ resetsDelta: 0, sessionsDelta: 0, inputEvents: 0, projectionEvents: 0 }` (matches expected).

### Prior R2 Finding Re-verification (Subtest 3)
- **Confirmed fixed**: `packages/plugin-renderer/tests/index.test.ts:1306-1380` installs `sessionPlugin`, `rendererPlugin`, and a reentrant `kernel.observeCommits` observer on rev 2 that runs `transact(remove a; add b)` (queued as rev 3 while `kernelPlugin` is `dispatching`) and `session.setSelection([b])` (enqueued in `rendererPlugin` ahead of rev 3). When rev 3 arrives, `pendingUpdates` is `[session([b]), commit(rev 3)]` with `deliveredView = rev 2 ({a, x})` and `deliveredSession = [a]`. `deliverNextUpdate()` takes the `first.type === 'session'` branch, fails `isSessionResolvable([b], rev 2)`, fails `isSessionResolvable([a], rev 3)`, matches `hasQueuedSessionDroppingRemovedEntities([a], rev 3)`, and genuinely enters `bridgeSessionForView(queuedCommit.commit.after)` at `packages/plugin-renderer/src/renderer-plugin.ts:223`.
- Inside `bridgeSessionForView`, `AbortOnBridgeRenderer.updateSession` records bridged empty selection `'session:0:0:1'` and triggers `disposeRenderer()` (aborting `context.signal` and clearing `pendingUpdates`). The guard `if (isClosing()) return false;` at `renderer-plugin.ts:224` halts before `deliverCommit(queuedCommit.commit)`. Assertion `expect(recording.deliveries).toEqual(['document:commit:2', 'session:0:0:1'])` proves both entry into `bridgeSessionForView()` (`session:0:0:1` cannot originate from queued `[b]`) and suppression of `document:commit:3`.

### Acceptance Criteria Verification (AC 1–4)
- **AC 1 — Pass**:
  - `context.signal.throwIfAborted()` (`renderer-plugin.ts:41`) handles already-aborted signal before setup subscriptions; `isClosing = () => disposed || context.signal.aborted` (`L57`) and `onAbort` (`pendingUpdates.length = 0`, `L58-L60`) registered via `context.signal.addEventListener('abort', onAbort, { once: true })` (`L300`) clear `pendingUpdates` synchronously on abort.
  - Setup-time subscriptions (`kernel.observeCommits`, `session.subscribe`, `ports.subscribe`) and initial `resetToCurrentState()` are gated by `if (!isClosing())` (`L322-L338`), and all three inbound callbacks check `!isClosing()` before calling `enqueueUpdate` (and before `session.getSnapshot()` on `L329`).
  - `enqueueUpdate` (`L295`), `drainUpdates` (`L265`, `L268`), `deliverNextUpdate` (`L188`, `L190`, `L224`, `L256`), `deliverCommit` (`L149`), and `resetToCurrentState` (`L115`, `L117`, `L120`, `L122`, `L124`) stop mid-drain and multi-step delivery immediately once aborted.
  - `drainUpdates` catch paths skip post-abort recovery `resetToCurrentState(true)` (`L274`) and avoid latching/reporting `SYNC_FAILED` if abort occurs during recovery (`L278`).
  - `subscribeProjection` (`L389`) and `subscribeInput` (`listener` at `L433`, `decideDisposition` returning `undefined` at `L446`) suppress event dispatch once `isClosing()` is true.
- **AC 2 — Pass**:
  - `context.signal.addEventListener('abort', onAbort, { once: true })` (`L300`) is immediately paired with `context.own(...)` (`L301-L320`), which unconditionally executes `context.signal.removeEventListener('abort', onAbort)` (`L302`) before `if (disposed) return;`. Because `context.own` is registered before `observeCommits`/`subscribe`/`resetToCurrentState`, listener detachment and partial subscription cleanup also run if setup aborts or throws.
- **AC 3 — Pass**:
  - `assertActive()` / `assertOperational()` (`L62-L71`) and `InteractionProjectionBinding.dispose()` (`L365`) continue checking `disposed` (and `syncFailure`), not `isClosing()`. During `withdraw(rendererService)` (`context.signal.aborted === true`, `disposed === false`), dependent teardown (`stopInput`, `stopProjection`, `renderer.releasePointer(...)`, `binding.dispose()` -> `renderer.updateInteraction(null)`) continues working cleanly per ADR-0004 (verified by Tests 1 & 3.4, and connected callers `@nodebraid/plugin-interaction` and `@nodebraid/adapter-react`).
- **AC 4 — Pass (with managed-verify boundary noted)**:
  - `packages/plugin-renderer/tests/index.test.ts` adds 4 focused regression tests (`L1006-L1542`, no existing assertions weakened or removed) covering post-abort inbound sync/event suppression and dependent teardown (`L1006-L1096`), mid-drain non-throwing and throwing aborts (`L1098-L1203`), multi-step delivery/recovery aborts including `ports.snapshot`, `resetToCurrentState`, `bridgeSessionForView` (`L223-L224`), and recovery abort without `SYNC_FAILED` latch (`L1205-L1455`), and setup-time abort (`L1457-L1542`). All 29 tests in `packages/plugin-renderer/tests/` pass.
  - Verification boundary: full `bun run check` (last clause of AC 4) was not run in this read-only review subagent and remains owned by `agents:run verify` / CI.

### Findings
- **(a) Missing or partial requirements**: None.
- **(b) Scope creep**: None. Every hunk in `renderer-plugin.ts` and `tests/index.test.ts` maps directly to Issue #329 AC 1–4.
- **(c) Wrong implementation**: None.

### Risk Assessment (`pr-risk`)
```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime lifecycle and cross-channel synchronization logic in packages/plugin-renderer/src/renderer-plugin.ts (which carries a mandatory medium path floor under pr-risk). The change implements ADR-0004 two-phase abort suppression without altering public exports, service signatures, error codes, permissions, or build/workflow configuration, and keeps dependent teardown (releasePointer and InteractionProjectionBinding.dispose) operational during withdraw(rendererService). Focused human review of the abort guards and drain/recovery boundaries is appropriate.",
  "evidence": "Verified at head ff5d2165e0f80e2381ee87558ad5f290832ce4fb (tree 082c98dd61de66e30f12d7b7fbb443b5ac38bd5b, patch 0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8): clean worktree, only packages/plugin-renderer/src/renderer-plugin.ts and packages/plugin-renderer/tests/index.test.ts changed with zero removed assertions; bun test packages/plugin-renderer/tests/ passed (29 pass, 0 fail, 180 expect() calls) including verified entry into bridgeSessionForView at renderer-plugin.ts:223-224; Issue #329 reproduction against packages/plugin-renderer/src/index.ts returned { resetsDelta: 0, sessionsDelta: 0, inputEvents: 0, projectionEvents: 0 }; connected callers (@nodebraid/plugin-interaction, @nodebraid/adapter-react) checked for teardown compatibility. Full bun run check remains to be confirmed by agents:run verify / CI.",
  "rollback": "Revert commit ff5d2165e0f80e2381ee87558ad5f290832ce4fb (git revert ff5d2165e0f80e2381ee87558ad5f290832ce4fb). Rollback is clean and non-destructive with no persisted state, schema, or breaking public contract changes; reverting simply restores pre-fix post-abort sync/event delivery behavior."
}
```