## Round 2 Independent Spec + PR-Risk Review (Issue #412)

- **Reviewed revision:** `655a38f45e10ef712a43b27cd86a4110e0d58aca..5da3cc71f0ef7e68cff6e77469afd26b50fadbca`
- **Verdict:** `PASSED`
- **Risk:** `medium` (route: `quick-human`)

### Acceptance Criteria Checklist
- **AC1 (Drain reentrant recovery updates & order decoration notifications):** SATISFIED. `drainUpdates` catches `deliverNextUpdate()` faults inside `while (!isClosing() && !syncFailure)` so reentrant Kernel, Session, Port, and Decoration updates drain before `draining = false` and `flushDecorationNotifications()`. `deliveredDecorationRevision` prevents duplicate delivery while still delivering updates emitted inside `updateDecorations`. Terminal `SYNC_FAILED` clears `pendingUpdates` and suppresses subscriber notifications.
- **AC2 (Subsume `faultReporter` mutations before reset):** SATISFIED. `recoverFromSyncError` clears `pendingUpdates.length = 0` after `reportSyncFault(error)` immediately before `resetToCurrentState(true)`, subsuming synchronous `faultReporter` mutations without backwards replay.
- **AC3 (Drain `setup()` initial reset reentrant updates):** SATISFIED. `setup()` wraps initial `resetToCurrentState()` with `draining = true` / `finally { draining = false }` and drains queued updates via `drainUpdates()` before returning `service`.
- **AC4 (Regression tests & verification):** SATISFIED (pending managed full `bun run check`). Three regression tests cover all scenarios without weakening existing assertions; 37/37 package tests, package typecheck, 660/660 downstream consumer tests, and exact Issue #412 reproduction scripts pass.