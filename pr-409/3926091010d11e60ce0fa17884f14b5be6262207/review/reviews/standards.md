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