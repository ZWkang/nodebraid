**Spec Review Report (Issue #428, Head `ce614d777221cc4c2a56246fc0da811a5de91563`, Tree `fdbba58c485bee40778055a998788816e0293b2b`)**

- **(a) Missing or partial requirements:** None in implementation or tests.
  - AC 1 (`ObserverSubscription` records `sinceRevision = kernel.read().snapshot.revision` and `dispatch()` skips `queuedCommit.changeSet.revision <= subscription.sinceRevision` while delivering commits created after `observeCommits()` during the same wave): Implemented in `kernel-plugin.ts` lines 15, 45, and 83.
  - AC 2 (After `assertActive()`, `observeCommits(observer)` throws `TypeError` when `typeof observer !== 'function'`): Implemented in `kernel-plugin.ts` lines 77-80.
  - AC 3 (Regression tests cover reentrant commit-then-subscribe, subscribe-then-reentrant-commit, and invalid observer inputs): Covered in `tests/index.test.ts` lines 403-498; 11/11 tests pass locally, full `bun run check` runs in `agents:run verify`.
- **(b) Scope creep:** None.
- **(c) Wrongly implemented requirements:** None.