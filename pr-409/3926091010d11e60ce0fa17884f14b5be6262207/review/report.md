# Verification report

Run: issue-404-r1-20261221 · ZWkang/nodebraid · issue #404

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `3926091010d11e60ce0fa17884f14b5be6262207`
- Reviewed local head: `3926091010d11e60ce0fa17884f14b5be6262207`
- Tree: `3fe541b710adf325e8064484d48518e6bbc432c2`
- Complete binary patch SHA-256: `6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation under packages/renderer-canvas2d/src/ (path floor: medium), hardening Canvas 2D renderer lifecycle transitions for context loss/recovery, repaint dirty tracking across transient TARGET_UNAVAILABLE and resize failures, rollback error handling under context loss, and hitTest/DOM-input reentrancy ordering. Preserves all existing public API signatures and ADR-0120 contracts with no dependency, build, policy, or destructive-state changes; focused human review of lifecycle state transitions and full browser-suite verification in CI/verify are appropriate before merge.
- spec: medium — Modifies public framework provider implementation under packages/renderer-canvas2d/src/ (medium path floor) across context-loss recovery, dirty repaint tracking (needsRepaint), synchronous rollback error handling, and hitTest/DOM-input reentrancy guards. Public API contracts and ADR-0120 invariants remain backward-compatible, with no breaking schema, credential, workflow, or build-policy changes, so focused human review of lifecycle and recovery edge cases before human merge (quick-human route) is appropriate.
- packages/renderer-canvas2d/src/canvas2d-paint.ts: minimum medium risk.
- packages/renderer-canvas2d/src/canvas2d-renderer.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation under packages/renderer-canvas2d/src/ (path floor: medium), hardening Canvas 2D renderer lifecycle transitions for context loss/recovery, repaint dirty tracking across transient TARGET_UNAVAILABLE and resize failures, rollback error handling under context loss, and hitTest/DOM-input reentrancy ordering. Preserves all existing public API signatures and ADR-0120 contracts with no dependency, build, policy, or destructive-state changes; focused human review of lifecycle state transitions and full browser-suite verification in CI/verify are appropriate before merge.

Evidence: Reviewed complete diff across packages/renderer-canvas2d/src/canvas2d-paint.ts, packages/renderer-canvas2d/src/canvas2d-renderer.ts, and packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts plus connected code in hit-test.ts, input-normalization.ts, contracts.ts, and browser-tests/renderer-contract.entry.ts at head 3926091010d11e60ce0fa17884f14b5be6262207 (tree 3fe541b710adf325e8064484d48518e6bbc432c2, binary patch SHA-256 6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df). Executed bun test packages/renderer-canvas2d/tests (16/16 pass, 309 assertions), typecheck:self (0 errors), oxlint (0 warnings/errors), prettier --check (pass), and git diff --check (clean). Full bun run check and Chromium browser tests remain to run in verification/CI.

Rollback: Revert commit 3926091010d11e60ce0fa17884f14b5be6262207 cleanly with git revert. The change is confined to internal implementation and unit tests in packages/renderer-canvas2d/ with no persistent data, schema, dependency, or public contract migrations, so rollback has no irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework provider implementation under packages/renderer-canvas2d/src/ (medium path floor) across context-loss recovery, dirty repaint tracking (needsRepaint), synchronous rollback error handling, and hitTest/DOM-input reentrancy guards. Public API contracts and ADR-0120 invariants remain backward-compatible, with no breaking schema, credential, workflow, or build-policy changes, so focused human review of lifecycle and recovery edge cases before human merge (quick-human route) is appropriate.

Evidence: Reviewed complete diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..3926091010d11e60ce0fa17884f14b5be6262207 (tree 3fe541b710adf325e8064484d48518e6bbc432c2, binary patch SHA-256 6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df) touching packages/renderer-canvas2d/src/canvas2d-paint.ts, packages/renderer-canvas2d/src/canvas2d-renderer.ts, and packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts against Issue #404 and docs/adr/0120-add-canvas2d-renderer-provider.md. Observed checks passed on head 3926091010d11e60ce0fa17884f14b5be6262207: bun test packages/renderer-canvas2d/tests (16 pass, 0 fail, 309 assertions), bun run --filter '@nodebraid/renderer-canvas2d' typecheck:self, git diff --check, and 7 read-only behavioral probes. Full bun run check (including browser suites) remains to be verified in agents:run verify and CI.

Rollback: Revert commit 3926091010d11e60ce0fa17884f14b5be6262207 on feat/issue-404 (or revert the merge commit on main). The change is confined to runtime memory state in @nodebraid/renderer-canvas2d and unit tests with no persisted state, document format, dependency, or external side effects; rollback is clean and reversible.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #404: fix(renderer-canvas2d): harden context recovery, dropped repaints, rollback under context loss, and hitTest reentrancy/ordering

### harden-canvas2d-context-recovery-and-repaint

packages/renderer-canvas2d/src/canvas2d-renderer.ts and canvas2d-paint.ts guard still-lost context on contextrestored, abort mid-paint node rendering and suppress onContextRestored on mid-paint context loss or unavailable target, update projectionSnapshot and clear recovered observedResizeError on restore, track dirty repaint state across transient TARGET_UNAVAILABLE/resize failures, keep rollback non-fatal under context loss, and validate hitTest point before refreshTargetMetrics and re-check assertActive after refresh.

Dependencies: none

### add-canvas2d-lifecycle-regression-tests

Regression tests in packages/renderer-canvas2d/tests/ cover all 5 context-recovery, dropped-repaint, rollback, and hitTest reentrancy/ordering scenarios, and targeted + full checks pass.

Dependencies: harden-canvas2d-context-recovery-and-repaint

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

# Round 1 Standards + Ponytail + PR Risk Review — Issue #404

## Verdict
**PASSED**

## Verified Immutable Identity
- Branch: `feat/issue-404`
- Working tree: clean (`git status --porcelain=v1 --untracked-files=all` empty)
- Base SHA (and merge-base): `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Head SHA: `3926091010d11e60ce0fa17884f14b5be6262207`
- Tree SHA: `3fe541b710adf325e8064484d48518e6bbc432c2`
- Complete binary patch SHA-256 (canonical `--binary --full-index` flags per `scripts/local-agent-run.ts`): `6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df`
- Changed files (3 files, +1022 / -28):
  - `packages/renderer-canvas2d/src/canvas2d-paint.ts`
  - `packages/renderer-canvas2d/src/canvas2d-renderer.ts`
  - `packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts`

---

## Ponytail + Standards Review

What this change does:
Hardens `@nodebraid/renderer-canvas2d` across five related failure modes: rejecting still-lost 2D contexts and mid-paint context loss during `contextrestored` (plus syncing `projectionSnapshot` and clearing recovered `TARGET_UNAVAILABLE`), tracking a `needsRepaint` dirty flag so transient `TARGET_UNAVAILABLE` or failed resize repaints are not dropped when recovering at the same dimensions, keeping mid-paint context loss non-fatal in `paintCandidateWithRollback` (per ADR-0120), and validating `hitTest` screen points before `refreshTargetMetrics()` while re-checking disposal/error/sync invariants afterward across `hitTest` and connected DOM input handlers.

Assumed load:
High-frequency interactive Canvas 2D rendering (thousands of nodes and tens of thousands of edges during 60fps pan/zoom/drag and `pointermove`/`hitTest` queries per ADR-0120).

### Audit Summary (Standards & State Transitions)
- **`needsRepaint` lifecycle**: Sound across `syncSurfaceMetrics`, `paintCommittedNow`, `schedulePaint`, `paintCandidateWithRollback`, `refreshTargetMetrics`, `handleSurfaceResize`, `handleContextLost`, `handleContextRestored`, `updateDocument`, `updateSession`, and `updateInteraction`. Steady-state hot paths (`hitTest`, `pointermove`, no-op `updateSession` under `frameBatching: true`) clear `needsRepaint = false` after successful paint and do not trigger redundant repaints; transient `TARGET_UNAVAILABLE` and failed resize repaints keep `needsRepaint = true` so same-size recovery repaints cleanly.
- **`handleContextRestored` & `paintCanvas2dScene`**: Properly rejects `!refreshed || refreshed.isContextLost?.() === true`, aborts remaining custom `renderNode` calls and the interaction layer via `shouldAbortPaint(ctx, scene)` (covering `disposed`, `isContextCurrentlyLost()`, `contextLostCount !== startLostCount`, and native `ctx.isContextLost?.()`), suppresses `contextRestoredCount` and `onContextRestored` on aborted/unavailable repaints or disposal, preserves non-`TARGET_UNAVAILABLE` `observedResizeError` values while clearing recovered `TARGET_UNAVAILABLE`, and commits/notifies updated `projectionSnapshot` when resized during loss.
- **`paintCandidateWithRollback`**: Keeps both candidate-paint and rollback-paint mid-paint context loss (and disposal) non-fatal without setting `projectionOutOfSync = true` or throwing `AggregateError`, while preserving healthy rollback and fatal `DOCUMENT_OUT_OF_SYNC` semantics when context is healthy.
- **`hitTest` & DOM input handlers**: `hitTest` reuses `captureScreenPoint(point)` (single-read getter discipline) before `refreshTargetMetrics()`, re-asserts `assertActive()` / `assertNoObservedResizeError()` / `assertProjectionSynchronized()` both after `captureScreenPoint(point)` and after `refreshTargetMetrics()`, and passes `projectionSnapshot?.targetSize ?? targetSize` to `hitTestProjection`. Connected DOM input handlers (`handlePointer`, `handleLostPointerCapture`, `handleWheel`, `handleKeyboard`, `handleDoubleClick`, `handleContextMenu`) mirror the post-`refreshTargetMetrics()` checks; early `if (disposed) return;` in `handlePointer` safely defers pointer-capture release and `activePointerIds` cleanup to `dispose()`'s microtask without racing or emitting post-disposal input.
- **ADR & Principle Alignment**: Fully conforms to ADR-0120, ADR-0031, `CONTEXT.md`, Conventional Commits, formatting, lint, and engineering principles (`principle-fix-root-causes`, `principle-boundary-discipline`, `principle-foundational-thinking`, `principle-test-behavior-not-implementation`, `principle-laziness-protocol`). Zero public API changes and zero new dependencies.

### Nice to have

1. **Pending animation frame can paint once more after a synchronous paint already cleared `needsRepaint`** (`packages/renderer-canvas2d/src/canvas2d-renderer.ts:L389-390,L398-415`)
   - **What this is:** `schedulePaint()` queues a `requestAnimationFrame` callback (`pendingRafId`) that calls `paintCommittedNow(surface)` to flush batched updates.
   - **Problem:** If a `contextrestored` event fires without a prior `contextlost` cancelling `pendingRafId` (or fires reentrantly during `updatingProjection === true` with `frameBatching: false` before `paintCandidateWithRollback`), the synchronous paint sets `needsRepaint = false`, yet the queued `requestAnimationFrame` still fires and paints a second time.
   - **Fix:** Call `cancelScheduledPaint()` when `paintCommittedNow` sets `needsRepaint = false` (or skip `paintCommittedNow` in the `requestAnimationFrame` callback when `!needsRepaint` after `syncSurfaceMetrics`).
   - **If we skip it:** Normal browser flows (`contextlost` before `contextrestored`) are unaffected; only synthetic or reentrant restore events do one extra paint.

2. **Unused mock harness fields in the new test file** (`packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts:L17,L19,L31,L36,L124-126,L224,L309-311,L320-322`)
   - **What this is:** `MockCanvasEnv` exposes `getContextCalls` and `setConnected(connected)` for the unit tests.
   - **Problem:** Neither `getContextCalls` nor `setConnected` is read or called in any test (`isConnected` is always `true`).
   - **Fix:** Remove `getContextCalls`, `connected`, and `setConnected`, returning `true` directly from `get isConnected()`.
   - **If we skip it:** Minor dead test-helper code (~15 lines) with no runtime effect.

3. **Connected DOM input handler post-refresh disposal guards lack a direct unit test** (`packages/renderer-canvas2d/src/canvas2d-renderer.ts:L619-621,L670-672,L701-703,L725-727,L745-747,L772-774`)
   - **What this is:** Six DOM input handlers (`handlePointer`, `handleLostPointerCapture`, `handleWheel`, `handleKeyboard`, `handleDoubleClick`, `handleContextMenu`) gained post-`refreshTargetMetrics()` disposal/error/sync guards matching `hitTest`.
   - **Problem:** `packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts` covers `hitTest` disposal inside `refreshTargetMetrics()`, but does not dispatch a DOM input event (such as `pointerdown` or `pointerup`) that disposes the renderer inside `refreshTargetMetrics()`.
   - **Fix:** Optionally add one test dispatching a pointer event whose `subscribeProjection` resize notification calls `renderer.dispose()` and asserting no input is emitted afterward.
   - **If we skip it:** `hitTest` reentrancy is directly covered, and the connected DOM guards are simple early returns/assertions verified by code inspection.

Verdict: Ship.
Lean: -15 lines possible.
Not checked: Full repository `bun run check` and real Chromium browser suites (`packages/renderer-canvas2d/browser-tests/*`); deferred to verification gate / CI per review scope.

---

## Targeted Read-Only Checks Executed at Head (`3926091010d11e60ce0fa17884f14b5be6262207`)
- `bun test packages/renderer-canvas2d/tests`: PASS (16 pass, 0 fail, 309 `expect()` calls across 5 files)
- `bun run --filter '@nodebraid/renderer-canvas2d' typecheck:self`: PASS (`tsgo --noEmit -p tsconfig.json`, 0 errors)
- `bunx oxlint packages/renderer-canvas2d/src/canvas2d-paint.ts packages/renderer-canvas2d/src/canvas2d-renderer.ts packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts`: PASS (0 warnings, 0 errors)
- `bunx prettier --check packages/renderer-canvas2d/src/canvas2d-paint.ts packages/renderer-canvas2d/src/canvas2d-renderer.ts packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts`: PASS
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`: PASS (clean)
- Post-check `git status --porcelain=v1 --untracked-files=all`: clean

---

## Independent PR Risk Assessment (`pr-risk`)

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/renderer-canvas2d/src/ (path floor: medium), hardening Canvas 2D renderer lifecycle transitions for context loss/recovery, repaint dirty tracking across transient TARGET_UNAVAILABLE and resize failures, rollback error handling under context loss, and hitTest/DOM-input reentrancy ordering. Preserves all existing public API signatures and ADR-0120 contracts with no dependency, build, policy, or destructive-state changes; focused human review of lifecycle state transitions and full browser-suite verification in CI/verify are appropriate before merge.",
  "evidence": "Reviewed complete diff across packages/renderer-canvas2d/src/canvas2d-paint.ts, packages/renderer-canvas2d/src/canvas2d-renderer.ts, and packages/renderer-canvas2d/tests/context-recovery-and-hittest.test.ts plus connected code in hit-test.ts, input-normalization.ts, contracts.ts, and browser-tests/renderer-contract.entry.ts at head 3926091010d11e60ce0fa17884f14b5be6262207 (tree 3fe541b710adf325e8064484d48518e6bbc432c2, binary patch SHA-256 6d82bab3638c4927e434b32c62bb82f0f3e1b791f0c235753aa6ee01d19195df). Executed bun test packages/renderer-canvas2d/tests (16/16 pass, 309 assertions), typecheck:self (0 errors), oxlint (0 warnings/errors), prettier --check (pass), and git diff --check (clean). Full bun run check and Chromium browser tests remain to run in verification/CI.",
  "rollback": "Revert commit 3926091010d11e60ce0fa17884f14b5be6262207 cleanly with git revert. The change is confined to internal implementation and unit tests in packages/renderer-canvas2d/ with no persistent data, schema, dependency, or public contract migrations, so rollback has no irreversible side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
