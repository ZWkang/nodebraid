# Independent Standards Code Review (Commit `57f545235b98c2f2452ec7bf388d67fc32fbff78`)

- **Pinned Identity**: base `d98ec1a132973b51b1973faab1df89d13780d8f8` .. head `57f545235b98c2f2452ec7bf388d67fc32fbff78` | tree `ee492429ce565d2deb1af1f505bde0323612512f` | patch `bbf0208524ceaebffd75970f249c4dcc28503a3bf4cfccc45d9f7577bb9957c9`
- **Verdict**: `passed` (0 blocking findings, 2 non-blocking observations)
- **Risk**: `high` (path floor from `packages/core/artifacts/check-declarations.ts` and `packages/plugin-interaction/artifacts/check-declarations.ts`; production source changes independently assess as `medium`)

## What this change does

Adds three opt-in/compatible interaction capabilities to `@nodebraid/plugin-interaction` (re-exported by `@nodebraid/core` and snapshot-forwarded by `@nodebraid/preset-basic`) per `docs/adr/0122-add-auto-pan-shift-axis-lock-and-box-selection-modes.md`: edge auto-pan during active `node-drag`, `box-selection`, `connection`, and `edge-reconnection` gestures; live `Shift` dominant-axis locking during `node-drag` compatible with `gridSnap` and nested descendant expansion; and configurable box-selection modes (`intersect`, `contain`, `directional`) with optional `includeEdges` polyline matching.

## Standards & Quality Assessment

### 1. Logic, Edge Cases, Re-entrancy, and Lifecycle Safety
- **Auto-pan math & frame loop (`packages/plugin-interaction/src/auto-pan.ts`)**: `computeAutoPanVelocity` guards `!config.enabled`, non-finite/non-positive `targetSize`, and non-finite `screenPoint`; clamps `effectiveMargin = Math.min(margin, extent / 2)` so narrow viewports never produce overlapping opposite trigger zones; clamps `ratio` to `1` outside viewport bounds; and normalizes `-0` on negative velocity. `createAutoPanController` uses `frameToken` + `fired` guards (mirroring `packages/plugin-session/src/viewport-transition.ts`) to stay safe under synchronous frame callbacks, re-entrant `stop()`/`start()`, and throwing `onTick` or `scheduleFrame`, and clamps frame delta to `50ms` (`dtSeconds <= 0.05`) using a single clock (`performance.now` / `Date.now`).
- **Cleanup & disposal (`packages/plugin-interaction/src/select-mode.ts`)**: `autoPan.stop()` is called and error-aggregated on every termination path (`pointer.up`, `pointer.cancel`, `Escape`, `focus.lost`, `cancelGesture`, `cancelEditingForReadOnly`, `cancelForToolSwitch`, `viewport-pinch` handoff, `pointer.down` failure cleanup, and `dispose()`). No rAF/timer leak path was found.
- **Re-entrancy & `box-selection` stale baseline (`packages/plugin-interaction/src/select-mode.ts:271-276, 682-688`)**: `autoPanPendingViewportUpdate` is always cleared in `finally` (including when `session.setViewport` is a clamped no-op) and consumed on the first `onSessionChanged` notification so `gesture.baseViewport` advances only for auto-pan's own transition. Verified against `packages/plugin-session/src/session-plugin.ts:64-91` that any re-entrant external `session.setViewport` runs as a queued transition after `autoPanPendingViewportUpdate` is already `false`, reliably cancelling `box-selection` as stale regardless of subscriber registration order.
- **Shift axis lock & #192 nested descendant interoperability (`packages/plugin-interaction/src/select-mode.ts:634-651, 747-757, 1149-1188, 1702-1745`)**: Preserves `baseParentId`, `nodeIdSet`, `getNodeDescendants` closure deduplication, and `onKernelCommit` hierarchy stale checks (`basePosition`, `baseParentId`, `getChildren`), stopping auto-pan on stale cancellation. `ShiftLeft`/`ShiftRight` live toggle ignores IME composition (`isComposing === true`), handles dual-Shift release via `input.modifiers.shift`, applies the exact snapped or raw delta uniformly across expanded descendants, keeps exact `basePosition` on the locked axis with zero grid-snap drift, and normalizes `-0` to `0`.
- **Box selection geometry (`packages/plugin-interaction/src/box-selection.ts`)**: Pure world-coordinate evaluation preserving ADR-0071 defaults (`intersect`, `includeEdges: false`, unsized nodes excluded from node matching). Slab segment-rectangle intersection handles axis-aligned, degenerate zero-width/zero-height rectangles, self-loops, waypoints, and unsized edge endpoints cleanly, with canonical ID sorting and deduplicated additive merges.

### 2. Boundary Discipline & Purity
- **Single-read & unknown/symbol key validation (`packages/plugin-interaction/src/interaction-config.ts`, `packages/preset-basic/src/preset-basic-plugin.ts`)**: Both layers validate `Reflect.ownKeys` before reading any known property getter via `Reflect.get`, reject unknown string/Symbol keys without invoking getters, enforce finite positive numbers and strict booleans/enums without coercion, and freeze resolved/forwarded snapshots. Verified by `tests/boundary-reads.test.ts`, `packages/plugin-interaction/tests/config.test.ts`, and `packages/preset-basic/tests/numeric-policy.test.ts`.
- **DOM-free purity**: No DOM globals, element types, or DOM event classes appear in `packages/plugin-interaction/src/` or `packages/preset-basic/src/`. Frame scheduling uses `globalThis` feature detection with `setTimeout`/`clearTimeout` fallback.
- **Domain docs & privacy redline**: `CONTEXT.md`, `docs/adr/0122-add-auto-pan-shift-axis-lock-and-box-selection-modes.md`, package READMEs, and bilingual `website/` docs are updated consistently. `git diff --check` is clean and a full diff/commit-message scan confirmed zero local filesystem paths, OS usernames, hostnames, emails, credentials, or local agent state paths.

### 3. Ponytail & Smell Check (Judgement Calls)
- Code is well-scoped and lean: pure auto-pan math/loop (`auto-pan.ts`) and box-selection geometry (`box-selection.ts`) are isolated from gesture wiring (`select-mode.ts`) without speculative abstractions or new `SessionService` surface.
- Note on minor duplication: `auto-pan.ts:129-146` repeats the 15-line rAF/setTimeout fallback pattern from `packages/plugin-session/src/viewport-transition.ts:30-52`; keeping this internal rather than expanding `@nodebraid/plugin-session`'s public exports is the right boundary tradeoff.
- Tests drive behavior through public plugin/renderer seams (including real Chromium SVG acceptance scenarios in `packages/renderer-svg/browser-tests/renderer-contract.browser.ts`) rather than asserting internal helpers.

## Findings

### Non-blocking / Nice to have

1. **Auto-pan tick fault-reporting and loop-halt branch has no direct unit test** (`packages/plugin-interaction/src/select-mode.ts:290-298`, `packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts:735,809`)
   - **What this is**: The auto-pan frame callback catches unexpected errors from `session.setViewport`, `renderer.hitTest`, or `projection.update`, reports them via `diagnostics.reportFault(..., { name: interactionDiagnosticEvents.commandFault })`, and returns `false` to stop further frames.
   - **Problem**: The unit test fixture captures `faults` but never asserts on `f.faults` or triggers an error inside an auto-pan tick, leaving that failure-isolation path unverified by regression tests.
   - **Fix**: Add a short test with a throwing renderer/session during an auto-pan tick asserting one reported fault and `clock.pendingCount() === 0`.
   - **If we skip it**: A future refactor removing the `try/catch` or returning `true` on error could leak an unhandled rejection loop without failing unit tests.

2. **Symbol unknown-key forwarding case omitted in `preset-basic` test** (`packages/preset-basic/tests/numeric-policy.test.ts:547-569`)
   - **What this is**: `numeric-policy.test.ts` checks unknown-key preservation before getter reads for `autoPan` and `boxSelection` using string keys.
   - **Problem**: Unlike `packages/plugin-interaction/tests/config.test.ts:199,218`, it does not include a Symbol unknown key case for `preset-basic` forwarding (though `Reflect.ownKeys` in `preset-basic-plugin.ts:280,300` already handles Symbols).
   - **Fix**: Add Symbol-key entries to `invalidConfigs` in `packages/preset-basic/tests/numeric-policy.test.ts`.
   - **If we skip it**: Low impact today since `Reflect.ownKeys` is already used, only guards against a future accidental switch to `Object.keys`.

## Verdict

- **Standards Verdict**: `passed` (Ship; items 1–2 are optional non-blocking test hardening).
- **Risk**: `high` (`full-human` route) due to `packages/*/artifacts/` declaration validation tool edits (`packages/core/artifacts/check-declarations.ts`, `packages/plugin-interaction/artifacts/check-declarations.ts`).
- **Not checked**: Build, typecheck, unit test, and Chromium browser suite execution (read-only review subagent; verified via `agents:run verify`).