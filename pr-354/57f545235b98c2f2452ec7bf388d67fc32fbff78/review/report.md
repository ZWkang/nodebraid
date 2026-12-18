# Verification report

Run: issue-253-m4 · ZWkang/nodebraid · issue #253

## Reviewed and published source

- Review base: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- Independently prepared append parent: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- Published head: `57f545235b98c2f2452ec7bf388d67fc32fbff78`
- Reviewed local head: `57f545235b98c2f2452ec7bf388d67fc32fbff78`
- Tree: `ee492429ce565d2deb1af1f505bde0323612512f`
- Complete binary patch SHA-256: `bbf0208524ceaebffd75970f249c4dcc28503a3bf4cfccc45d9f7577bb9957c9`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: high. Route: full-human.

- standards: high — Minimum path floor is high under pr-risk because the patch updates declaration validation scripts in packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts (packages/*/artifacts/*). Independently, the production implementation in packages/plugin-interaction/src/* and packages/preset-basic/src/* is medium risk: it adds opt-in InteractionConfig fields (autoPan, boxSelection), live Shift axis-lock state on node-drag, and frame-scheduled viewport mutation ownership (requestAnimationFrame/setTimeout) inside select-mode gesture lifecycles while keeping default behavior 100% backward compatible.
- spec: high — Under .agents/skills/pr-risk/SKILL.md, changes to declaration validation tools under packages/*/artifacts/ (packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts) carry a mandatory high path floor, routing this PR to full human review and merge. Those declaration checks are strictly additive assert.match assertions for the new exported types. The behavioral core in packages/plugin-interaction/src/ and packages/preset-basic/src/ is medium-scope: it introduces opt-in, backward-compatible InteractionConfig fields (autoPan, boxSelection), live node-drag Shift axis locking, an rAF/setTimeout auto-pan loop driving session.setViewport, and selective box-selection viewport-baseline advancement.
- packages/core/artifacts/check-declarations.ts: minimum high risk.
- packages/plugin-interaction/artifacts/check-declarations.ts: minimum high risk.
- packages/plugin-interaction/src/auto-pan.ts: minimum medium risk.
- packages/plugin-interaction/src/box-selection.ts: minimum medium risk.
- packages/plugin-interaction/src/contracts.ts: minimum medium risk.
- packages/plugin-interaction/src/index.ts: minimum medium risk.
- packages/plugin-interaction/src/interaction-config.ts: minimum medium risk.
- packages/plugin-interaction/src/select-connection-helpers.ts: minimum medium risk.
- packages/plugin-interaction/src/select-mode.ts: minimum medium risk.
- packages/preset-basic/src/preset-basic-plugin.ts: minimum medium risk.

### standards risk: high

Impact and reasoning: Minimum path floor is high under pr-risk because the patch updates declaration validation scripts in packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts (packages/*/artifacts/*). Independently, the production implementation in packages/plugin-interaction/src/* and packages/preset-basic/src/* is medium risk: it adds opt-in InteractionConfig fields (autoPan, boxSelection), live Shift axis-lock state on node-drag, and frame-scheduled viewport mutation ownership (requestAnimationFrame/setTimeout) inside select-mode gesture lifecycles while keeping default behavior 100% backward compatible.

Evidence: Read-only Standards and Ponytail inspection of exact commit 57f545235b98c2f2452ec7bf388d67fc32fbff78 against base d98ec1a132973b51b1973faab1df89d13780d8f8 (verified tree ee492429ce565d2deb1af1f505bde0323612512f and binary full-index patch SHA-256 bbf0208524ceaebffd75970f249c4dcc28503a3bf4cfccc45d9f7577bb9957c9 across all 32 changed files). Inspected full surrounding code in packages/plugin-interaction/src/{auto-pan,box-selection,contracts,index,interaction-config,interaction-plugin,interaction-runtime,select-connection-helpers,select-mode,grid-snap,move-nodes-command,diagnostic-events,shortcut-runtime}.ts, packages/preset-basic/src/preset-basic-plugin.ts, packages/plugin-session/src/{session-plugin,viewport-transition}.ts, packages/plugin-renderer/src/renderer-plugin.ts, packages/renderer-{svg,canvas2d}/src/input-normalization.ts, packages/{core,plugin-interaction}/artifacts/check-declarations.ts, CONTEXT.md, docs/adr/0122-add-auto-pan-shift-axis-lock-and-box-selection-modes.md, website/*, and unit/config/boundary-read/Chromium browser tests. Confirmed clean git diff --check, DOM-free purity in plugin-interaction and preset-basic, and zero privacy-redline hits across the diff and commit message. Runtime execution evidence is provided by agents:run verify.

Rollback: Revert commit 57f545235b98c2f2452ec7bf388d67fc32fbff78 cleanly with git revert. All new capabilities are additive and opt-in (autoPan defaults to disabled, boxSelection defaults to ADR-0071 intersect/nodes-only) with no Document serialization, Kernel schema, or SessionSnapshot format changes, so rollback has no destructive or irreversible state impact.

### spec risk: high

Impact and reasoning: Under .agents/skills/pr-risk/SKILL.md, changes to declaration validation tools under packages/*/artifacts/ (packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts) carry a mandatory high path floor, routing this PR to full human review and merge. Those declaration checks are strictly additive assert.match assertions for the new exported types. The behavioral core in packages/plugin-interaction/src/ and packages/preset-basic/src/ is medium-scope: it introduces opt-in, backward-compatible InteractionConfig fields (autoPan, boxSelection), live node-drag Shift axis locking, an rAF/setTimeout auto-pan loop driving session.setViewport, and selective box-selection viewport-baseline advancement.

Evidence: Read-only static Spec review pinned to head 57f545235b98c2f2452ec7bf388d67fc32fbff78, base d98ec1a132973b51b1973faab1df89d13780d8f8, tree ee492429ce565d2deb1af1f505bde0323612512f, and binary full-index patch sha256 bbf0208524ceaebffd75970f249c4dcc28503a3bf4cfccc45d9f7577bb9957c9 across all 32 changed files, connected runtime modules (packages/plugin-interaction/src/interaction-plugin.ts, interaction-runtime.ts, grid-snap.ts; packages/plugin-session/src/contracts.ts, session-plugin.ts; packages/core/src/index.ts), Issue #253 and its confirmed scope comment, ADR-0071/0112/0116/0121/0122, CONTEXT.md, unit/boundary/preset tests, and Chromium acceptance tests. Runtime test execution is verified separately by agents:run verify.

Rollback: Revert commit 57f545235b98c2f2452ec7bf388d67fc32fbff78 with a single git revert. All new capabilities (InteractionConfig.autoPan, InteractionConfig.boxSelection) are opt-in and preserve ADR-0071 defaults with zero persisted document schema, storage, or wire-format migrations; reverting cleanly restores prior behavior with no destructive side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Implement Issue #253: opt-in autoPan, node-drag Shift axis lock, and boxSelection modes/includeEdges (ADR-0122), preset-basic forwarding, docs, unit tests, and Chromium acceptance tests.

### adr-and-domain-docs

Create ADR-0122 extending ADR-0071 opt-in and update CONTEXT.md terminology.

Dependencies: none

### interaction-and-preset-implementation

Implement AutoPanConfig, Shift axis lock, BoxSelectionConfig (intersect/contain/directional + includeEdges) in @nodebraid/plugin-interaction, forward snapshots in @nodebraid/preset-basic, and update declaration checks and docs.

Dependencies: adr-and-domain-docs

### unit-boundary-and-browser-tests

Add comprehensive unit tests (including nested descendant drag + autoPan/Shift regression), boundary-read tests, and real Chromium agent-browser acceptance tests.

Dependencies: interaction-and-preset-implementation

### dual-review-and-managed-verify

Pass independent Standards and Spec reviews with pr-risk assessments on the pinned rebased commit and pass bun run agents:run verify.

Dependencies: unit-boundary-and-browser-tests

### push-evidence-and-open-pr

Push feat/issue-253, record publication, collect privacy-clean preview + report evidence, and open one non-draft PR targeting main with Refs #253.

Dependencies: dual-review-and-managed-verify

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Review — Issue #253

- **Verdict**: `passed`
- **Pinned identity**: base `d98ec1a132973b51b1973faab1df89d13780d8f8` → head `57f545235b98c2f2452ec7bf388d67fc32fbff78` (`tree ee492429ce565d2deb1af1f505bde0323612512f`, `patch bbf0208524ceaebffd75970f249c4dcc28503a3bf4cfccc45d9f7577bb9957c9`)
- **Risk**: `high` (path floor on `packages/core/artifacts/check-declarations.ts` and `packages/plugin-interaction/artifacts/check-declarations.ts`; behavioral changes in `packages/plugin-interaction/src/` and `packages/preset-basic/src/` are opt-in, backward-compatible `medium` scope)

### Missing or Partial Requirements
None. Every approved requirement from Issue #253, its owner confirmation comment, and ADR-0122 is implemented:
1. **ADR-0122 & Domain Docs**: `docs/adr/0122-add-auto-pan-shift-axis-lock-and-box-selection-modes.md` extends ADR-0071 opt-in; `CONTEXT.md` adds `Auto-Pan`, `Axis Lock`, `Box Selection Mode` and updates `Projection Baseline` while preserving all #192 and #264 additions.
2. **Opt-in `InteractionConfig.autoPan`**: `AutoPanConfig` (`enabled`, `edgeMargin` default `36`, `maxSpeed` default `640`, default disabled) is exported via `@nodebraid/plugin-interaction` and `@nodebraid/core`, single-read validated with `InteractionError('INVALID_CONFIG')` (rejecting unknown keys before getter reads), and snapshot-forwarded by `@nodebraid/preset-basic`. `packages/plugin-interaction/src/auto-pan.ts` and `select-mode.ts` smoothly pan via `session.setViewport` (obeying `translateExtent`, clamping `dt` to `50ms`, guarding non-positive/non-finite `targetSize`, using `requestAnimationFrame` with `setTimeout` fallback) across active `node-drag`, `box-selection`, `connection`, and `edge-reconnection`, recomputing world coordinates/projections/hits, avoiding false stale cancellation on internal `box-selection` auto-pan while preserving external/re-entrant stale cancellation, and stopping cleanly on `pointer.up`, `pointer.cancel`, `Escape`, `focus.lost`, `'read-only'`, tool switch, stale cancel, leaving edge margin, and `dispose()`.
3. **Node Drag `Shift` Axis Lock**: Live tracking across `pointer.move` and `ShiftLeft`/`ShiftRight` `key.down`/`key.up` (ignoring IME composition), locking Y when `|rawDx| >= |rawDy|` else X, restoring 2D on release, preserving exact `basePosition` without `gridSnap` drift on the locked axis, and working cleanly with #192 nested descendant closure.
4. **Opt-in `InteractionConfig.boxSelection`**: `BoxSelectionMode` (`'intersect' | 'contain' | 'directional'`) and `includeEdges` (default `{ mode: 'intersect', includeEdges: false }` for ADR-0071 parity), strict single-read validation, directional L→R `contain` / R→L `intersect`, backend-neutral node-center/`edge.waypoints` polyline matching, canonical ID sorting, and additive `Shift` merge.
5. **Verification, Docs & Hygiene**: Declaration checks, `tests/boundary-reads.test.ts`, package READMEs, ZH/EN `website/` docs (preserving #192/#264 updates in `status.md`), unit tests, and Chromium `agent-browser` tests are all in place; commit message uses `Refs #253` (not `Fixes #253`) with zero PII or local paths.

### Scope Creep
None. `Alt/Option`-drag duplicate remains explicitly deferred out of this PR.

### Incorrect Implementations
None found. Non-blocking notes: ADR-0122 intentionally reuses `session.setViewport` (as `SessionService` has no `panViewport`); `connection`/`edge-reconnection` engage auto-pan on `pointer.move` rather than `pointer.down` to avoid accidental panning on clicks near edges.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
