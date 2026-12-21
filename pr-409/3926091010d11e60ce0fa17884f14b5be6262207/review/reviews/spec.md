## Round 1 Spec Compliance & PR Risk Review — Issue #404

### Verdict: `PASSED`

### 1. Pinned Immutable Identity & Working Tree Verification
- **Branch**: `feat/issue-404` (clean working tree; `git status --short --branch` shows `## feat/issue-404`)
- **Base SHA / Merge-Base**: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (verified)
- **Head SHA**: `3926091010d11e60ce0fa17884f14b5be6262207` (exact match; 1 commit: `39260910`)
- **Tree SHA**: `3fe541b710adf325e8064484d48518e6bbc432c2` (exact match)
- **Complete Binary Patch SHA-256**: `6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df` (exact match via canonical `scripts/local-agent-run.ts` `patchDiffArgs` with `--binary --full-index`)
- **Changed Files (3)**:
  - `packages/renderer-canvas2d/src/canvas2d-paint.ts` (+8 / -3)
  - `packages/renderer-canvas2d/src/canvas2d-renderer.ts` (+111 / -25)
  - `packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts` (+903 / -0)

---

### 2. Spec Compliance Audit (Issue #404 Defects 1–5 & Acceptance Criteria 1–5)

- **Defect 1 & AC 1** (`"handleContextRestored verifies the refreshed 2D context is not still lost (refreshed.isContextLost?.() !== true), aborts node painting and suppresses onContextRestored if contextlost fires mid-paint or if restore repaint cannot run (TARGET_UNAVAILABLE)..."`):
  - **Implemented & Verified**:
    - `packages/renderer-canvas2d/src/canvas2d-renderer.ts` (`handleContextRestored`, L813–865) checks `if (!refreshed || refreshed.isContextLost?.() === true)` before clearing `contextLost`, sets `needsRepaint = true` when state is initialized, and returns early without incrementing `contextRestoredCount` or firing `onContextRestored`.
    - `packages/renderer-canvas2d/src/canvas2d-paint.ts` (`shouldAbortPaint`, L655–657; `paintNodesLayer`, L301; `paintCanvas2dScene`, L110) aborts remaining `renderNode` calls and `paintInteractionLayer` on disposal, `scene.isContextLost?.()` (tracking both `isContextCurrentlyLost()` and `contextLostCount !== startLostCount`), or `ctx.isContextLost?.()`.
    - `paintCommittedNow` (L362–391) returns `boolean`, leaving `needsRepaint = true` and returning `false` on mid-paint disposal/context loss/reentrant loss cycle. `handleContextRestored` suppresses `contextRestoredCount` increment and `onContextRestored` when `syncSurfaceMetrics('TARGET_UNAVAILABLE')` throws `TARGET_UNAVAILABLE` or when `!painted || disposed || isContextCurrentlyLost()`.
    - Covered by unit tests 1, 2, and 4(1) in `packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts`.

- **Defect 2 & AC 2** (`"Track dirty/pending repaint state across transient TARGET_UNAVAILABLE (in handleContextRestored, schedulePaint rAF callbacks, and failed resize repaints) so once the target recovers — even at its previous CSS/backing dimensions — the pending repaint executes..."`):
  - **Implemented & Verified**:
    - `needsRepaint` (L143) is set in `syncSurfaceMetrics` on surface changes (L292–294), `handleContextLost` (L800–802), `handleContextRestored` (L818–820, L826), `schedulePaint` (L395), `paintCommittedNow` / `paintCandidateWithRollback` when paint is skipped or aborted by context loss, and cleared only after a clean complete paint.
    - `refreshTargetMetrics` (L485), `handleSurfaceResize` (L520), and `updateSession` (L1344) check `needsRepaint` alongside `surfaceChanged`/`willChangeSnapshot`/`shouldNotify`, ensuring recovery at unchanged CSS/backing dimensions executes the pending repaint.
    - Non-`TARGET_UNAVAILABLE` `observedResizeError` values are preserved when subsequent `TARGET_UNAVAILABLE` errors occur in `schedulePaint` (L407) or `handleContextRestored` (L835).
    - Covered by unit test 4 (subcases 1–3: restore `TARGET_UNAVAILABLE`, rAF `TARGET_UNAVAILABLE`, DPR-only `renderNode` throw) and verified via read-only probe for `frameBatching: false` recovery via `hitTest`.

- **Defect 3 & AC 1** (`"...and updates projectionSnapshot, notifies projection listeners, and clears recovered observedResizeError when the target resized during context loss"`):
  - **Implemented & Verified**:
    - `handleContextRestored` (L842–852) computes `nextSnapshot` from `surface.targetSize`, clears `observedResizeError` only when `isTargetUnavailableError(observedResizeError)`, commits `projectionSnapshot`, and invokes `notifyProjectionListeners()` when `snapshotChanged` is true.
    - Covered by unit test 3 and verified via read-only probes for preserving non-`TARGET_UNAVAILABLE` `observedResizeError` and updating `projectionSnapshot` when mid-paint `contextlost` occurs after resize.

- **Defect 4 & AC 3** (`"paintCandidateWithRollback treats mid-paint context loss as non-fatal (skipping rollback paint and not setting projectionOutOfSync = true when isContextCurrentlyLost() is true)"`):
  - **Implemented & Verified**:
    - `paintCandidateWithRollback` (L418–456) checks `if (isContextCurrentlyLost())` in candidate `catch` (skipping rollback paint, marking `needsRepaint = true`, rethrowing original `error` without `AggregateError` or `projectionOutOfSync`) and `if (disposed || isContextCurrentlyLost())` in rollback `catch` (marking `needsRepaint = true`, rethrowing original `error` without `projectionOutOfSync`).
    - Normal (non-lost) candidate/rollback failures continue to perform atomic rollback and escalate double-failures to `AggregateError` + `projectionOutOfSync = true` (ADR-0120 invariant preserved; confirmed by read-only probe).
    - Covered by unit test 5 (subcases A and B) plus read-only probe for mid-paint non-throwing `contextlost`.

- **Defect 5 & AC 4** (`"hitTest validates captureScreenPoint(point) before triggering refreshTargetMetrics() side effects, and re-checks assertActive() (and projection sync state) after refreshTargetMetrics() before computing/returning a HitResult"`):
  - **Implemented & Verified**:
    - `hitTest` (L1629–1661) calls `const capturedPoint = captureScreenPoint(point)` before `refreshTargetMetrics()`, re-checks `assertActive()`, `assertNoObservedResizeError()`, and `assertProjectionSynchronized()` both after `captureScreenPoint` (protecting against mutating `point` getters) and after `refreshTargetMetrics()`, and passes `capturedPoint` and `projectionSnapshot?.targetSize ?? targetSize` into `hitTestProjection` (preserving single-read getter semantics).
    - Covered by unit test 6 (invalid point side-effect freedom, single-read getter check, disposal in `subscribeProjection`, disposal in `renderNode`) plus read-only probes for disposing getter and `subscribeProjection`-induced `DOCUMENT_OUT_OF_SYNC`.

- **AC 5** (`"Unit/browser regression tests cover all 5 scenarios in packages/renderer-canvas2d/, and bun run check passes"`):
  - All 5 scenarios have dedicated unit regression tests in `packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts` (6 tests, 309 assertions across the package unit suite).
  - Full `bun run check` (including browser suites) was intentionally not run in this read-only review per task instructions and remains required in `agents:run verify` / CI.

---

### 3. Findings Breakdown (`code-review` Spec Axis)
- **(a) Missing or partial requirements**: None in code or unit tests. (Full `bun run check` execution is pending managed `verify` / CI.)
- **(b) Behavior not explicitly asked for (minor scope note, non-blocking)**:
  - `packages/renderer-canvas2d/src/canvas2d-renderer.ts` (L619–621, L670–672, L701–703, L725–727, L745–747, L772–774) adds `if (disposed) return; assertNoObservedResizeError(); assertProjectionSynchronized();` immediately after `refreshTargetMetrics()` in the 6 DOM event handlers (`handlePointer`, `handleLostPointerCapture`, `handleWheel`, `handleKeyboard`, `handleDoubleClick`, `handleContextMenu`). While Issue #404 Defect 5 named `hitTest` specifically, this is low-footprint defensive parity on the other `refreshTargetMetrics()` call sites and introduces no contract regression.
- **(c) Requirements implemented incorrectly**: None found.
- **ADR-0120 & Public Contract Check**: No public API, export, or error-code changes (`packages/renderer-canvas2d/src/index.ts` and `contracts.ts` untouched); non-fatal context loss, atomic rollback on normal errors, and synchronous semantic query invariants are preserved.

---

### 4. Executed Read-Only Checks (Revision `3926091010d11e60ce0fa17884f14b5be6262207`)
- `bun test packages/renderer-canvas2d/tests`: **PASS** (16 pass, 0 fail, 309 `expect()` calls across 5 files)
- `bun run --filter '@nodebraid/renderer-canvas2d' typecheck:self`: **PASS** (`tsgo --noEmit -p tsconfig.json`)
- `git diff --check` (and `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`): **PASS** (no whitespace/conflict issues)
- Read-only `bun -e` behavioral probes (7 probes: mutating/disposing `hitTest` getter, `subscribeProjection`-triggered `DOCUMENT_OUT_OF_SYNC` in `hitTest`, non-throwing mid-paint `contextlost` in `paintCandidateWithRollback`, normal double-fault rollback `AggregateError` + `DOCUMENT_OUT_OF_SYNC` regression check, preserving non-`TARGET_UNAVAILABLE` `observedResizeError` across restore, mid-paint `contextlost` after resize during restore, and `frameBatching: false` recovery via `hitTest`): **7/7 PASS**
- Post-check `git status --short --branch`: strictly clean.
- Verification limit: Full `bun run check` (including real Chromium browser tests in `packages/renderer-canvas2d/browser-tests/` and workspace-wide checks) was not executed here and must pass during `agents:run verify` / CI.

---

### 5. Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework provider implementation under packages/renderer-canvas2d/src/ (medium path floor) across context-loss recovery, dirty repaint tracking (needsRepaint), synchronous rollback error handling, and hitTest/DOM-input reentrancy guards. Public API contracts and ADR-0120 invariants remain backward-compatible, with no breaking schema, credential, workflow, or build-policy changes, so focused human review of lifecycle and recovery edge cases before human merge (quick-human route) is appropriate.",
  "evidence": "Reviewed complete diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..3926091010d11e60ce0fa17884f14b5be6262207 (tree 3fe541b710adf325e8064484d48518e6bbc432c2, binary patch SHA-256 6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df) touching packages/renderer-canvas2d/src/canvas2d-paint.ts, packages/renderer-canvas2d/src/canvas2d-renderer.ts, and packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts against Issue #404 and docs/adr/0120-add-canvas2d-renderer-provider.md. Observed checks passed on head 3926091010d11e60ce0fa17884f14b5be6262207: bun test packages/renderer-canvas2d/tests (16 pass, 0 fail, 309 assertions), bun run --filter '@nodebraid/renderer-canvas2d' typecheck:self, git diff --check, and 7 read-only behavioral probes. Full bun run check (including browser suites) remains to be verified in agents:run verify and CI.",
  "rollback": "Revert commit 3926091010d11e60ce0fa17884f14b5be6262207 on feat/issue-404 (or revert the merge commit on main). The change is confined to runtime memory state in @nodebraid/renderer-canvas2d and unit tests with no persisted state, document format, dependency, or external side effects; rollback is clean and reversible."
}
```