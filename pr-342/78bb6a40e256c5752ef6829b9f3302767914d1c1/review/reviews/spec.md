## Spec Code Review — Issue #320 (`@nodebraid/plugin-session`, R4)

- **Axis**: Spec (`code-review` Spec axis + independent `pr-risk`)
- **Verdict**: `passed`
- **Issue Spec**: `ZWkang/nodebraid#320` (archived `current.md`, digest `0722bfdd1480ce653d52fb61d46f4beb14583d861310eabe544a27560ae4f3ce`; no issue comments recorded at archive time)

### Revision Identity (Verified)
- **Base / Merge-base**: `192c5c85979d10d313048ac7d7791d838c16ba49`
- **Head**: `78bb6a40e256c5752ef6829b9f3302767914d1c1` (`fix(plugin-session): harden subscriber/abort disposal, final-frame cleanup, and interpolation`)
- **Tree**: `44b244e24c89c650fe006e4736cfb28c4836601e`
- **Canonical Binary Patch SHA-256**: `8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95` (exact match via canonical `patchDiffArgs` git flags)
- **Working Tree**: clean (`git status --short --untracked-files=all` empty; `git diff --check` clean)
- **Changed Files**:
  - `M packages/plugin-session/src/session-plugin.ts`
  - `M packages/plugin-session/src/viewport-transition.ts`
  - `A packages/plugin-session/tests/lifecycle-hardening.test.ts`
- **Existing Tests Integrity**: Zero existing test files were modified or weakened.

### Acceptance Criteria Verification
- **AC 1** (`enqueueTransition` checks active flag & disposal/abort state before invoking each listener): **Passed**
  - `session-plugin.ts:64-91` guards `enqueueTransition` entry (`if (isClosed()) return;`), loop iteration (`if (isClosed()) break;`), post-transition snapshot assignment (`if (!nextSnapshot || isClosed()) continue;`), and per-listener dispatch over `Array.from(subscriptions)` with `if (isClosed()) break;` and `if (!registration.active) continue;`.
  - Covered by `lifecycle-hardening.test.ts:25-58` (exact S-1 repro for mid-notification unsubscribe + mid-notification `host.dispose()` with zero downstream calls and zero diagnostic faults).
- **AC 2** (`sessionPlugin` closes synchronously on `context.signal` abort incl. already-aborted signals; `setViewport()`/`transitionViewport()` guard disposal during `cancelActiveTransition()`; `ActiveViewportTransition.start()` settles `completion` cleanly on disposal before start): **Passed**
  - `session-plugin.ts:44-53, 263-285` introduces `isClosed = () => disposed || context.signal.aborted` and `close()` (marking `disposed = true`, deactivating/clearing `subscriptions`, clearing `transitions`, and draining `pendingDiscards`), handles already-aborted `context.signal`, binds `{ once: true }` `'abort'` listener, and detaches it in `context.own` while retaining `cancelActiveTransition()` error aggregation during disposal.
  - `setViewport()` (`session-plugin.ts:191-201`) gates fallback publication in `catch` with `if (!isClosed())` and calls `assertActive()` after `cancelActiveTransition()`.
  - `transitionViewport()` (`session-plugin.ts:202-261`) re-checks `assertActive()` after `captureTransitionOptions()`, `cancelActiveTransition()`, and `resolvedOptions.signal?.aborted`, and tracks reentrant `durationMs === 0` and `durationMs > 0` transitions in `pendingDiscards` so disposal mid-queue settles cleanly to `false` without publishing or hanging.
  - `viewport-transition.ts:179-188, 191-207, 235-239, 255-259, 289-294, 324-328` routes disposal checks in `start()` and `runFrame()` through `cancelForDispose()`, guaranteeing `completion` always settles cleanly without hanging or scheduling further frames.
  - Covered by `lifecycle-hardening.test.ts:60-448` (exact S-2 repro, `setViewport`/`transitionViewport` animated & immediate guards, reentrant BFS & mid-queue disposal, post-validation `signal.aborted` getter disposal, and gated-disposal `cancelForDispose` before `context.own` runs).
- **AC 3** (Final-frame `rawProgress >= 1` cleanup failures do not falsely resolve `true` without publishing `target` or leak uncaught errors out of frame callback): **Passed**
  - `viewport-transition.ts:209-226` catches `cleanup()` errors into `rejectCompletion(error)` and returns before `publishViewport(target)`, checks `if (isDisposed()) { resolveCompletion(false); return; }` when cleanup disposes the activation, and only publishes `target` + resolves `true` when cleanup succeeds while active.
  - `fail()` (`viewport-transition.ts:168-177`) and `start()`'s equal-viewport early completion (`viewport-transition.ts:300-309`) consistently isolate `cleanup()` failures (using `AggregateError([error, cleanupError], ...)` in `fail()`, aligned with ADR-0029).
  - Covered by `lifecycle-hardening.test.ts:450-527` (exact S-3 repro for throwing `removeEventListener` at `rawProgress >= 1`, plus cleanup-triggered disposal resolving `false` with zero notifications).
- **AC 4** (Viewport interpolation avoids spurious `(target - start)` overflow on large finite endpoints when mathematically finite): **Passed**
  - `viewport-transition.ts:245-247, 344-348` adds `interpolateNumber(start, target, eased)`: uses `start + (target - start) * eased` when finite (preserving existing behavior bit-for-bit) and falls back to `start * (1 - eased) + target * eased` on non-finite intermediate overflow. Verified mathematically and via probe across `[-1e308, 1e308]` and `[-Number.MAX_VALUE, Number.MAX_VALUE]` for all `eased ∈ [0, 1]` (yielding exact endpoints at `0`/`1` and `0` at `0.5`) while genuine overflow (`eased = 2`) still yields `±Infinity` and rejects with `SessionError('INVALID_TRANSITION')`.
  - Covered by `lifecycle-hardening.test.ts:529-574` (exact S-4 repro + genuine overshoot overflow rejection).
- **AC 5** (Regression tests in `packages/plugin-session/tests/` cover all four defects, and full `bun run check` passes): **Passed (with verification boundary noted)**
  - All four defects and reproductions S-1 through S-4 have dedicated regression tests in `packages/plugin-session/tests/lifecycle-hardening.test.ts`.
  - Read-only test check executed at HEAD (`78bb6a40e256c5752ef6829b9f3302767914d1c1`, with `packages/plugin-session/dist/` matching HEAD): `bun test packages/plugin-session/tests/ packages/plugin-interaction/tests/` -> **560 pass, 0 fail, 5154 expect() calls across 31 files (1.67s)**.
  - Full `bun run check` was not run inside this read-only subagent and remains for managed `agents:run verify`.

### Findings
- **(a) Missing or partial spec requirements**: None.
- **(b) Unrequested behavior / scope creep**: None. Minor supporting hardening in `fail()` (`AggregateError` on simultaneous failure + cleanup error) and reentrant `durationMs === 0` `pendingDiscards` settlement directly uphold ACs 2–3 and ADR-0022/ADR-0029 without expanding public surface area.
- **(c) Apparently wrong implementations**: None.

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime lifecycle, context.signal abort closing, subscriber notification reentrancy, viewport transition cleanup error isolation, and coordinate interpolation in packages/plugin-session/src/session-plugin.ts and packages/plugin-session/src/viewport-transition.ts (matching both the packages/*/src/ medium floor and medium behavioral scope for Runtime lifecycle and resource ownership). No public contract breaks, destructive state changes, or workflow/build/policy changes are present, and all existing tests remain untouched.",
  "evidence": "Verified commit 78bb6a40e256c5752ef6829b9f3302767914d1c1 (tree 44b244e24c89c650fe006e4736cfb28c4836601e, canonical binary patch SHA-256 8387d2a6d9cefc8f2bad3fbc86950285879238fa725f8d8d50c01bbada556f95) against base 192c5c85979d10d313048ac7d7791d838c16ba49 across packages/plugin-session/src/session-plugin.ts, packages/plugin-session/src/viewport-transition.ts, and packages/plugin-session/tests/lifecycle-hardening.test.ts, plus connected callers in plugin-interaction, plugin-renderer, and adapter-react. Executed read-only bun test packages/plugin-session/tests/ packages/plugin-interaction/tests/ at HEAD: 560 pass, 0 fail (5154 expect() calls across 31 files, 1.67s). Full bun run check remains to be verified by managed agents:run verify.",
  "rollback": "Revert commit 78bb6a40e256c5752ef6829b9f3302767914d1c1 (standard git revert on the two packages/plugin-session/src/ files and deletion of the added regression test file packages/plugin-session/tests/lifecycle-hardening.test.ts). Rollback is self-contained with no persistent data, schema, or irreversible side effects; reverting restores the prior plugin-session behavior and re-exposes Issue #320 defects S-1 through S-4."
}
```