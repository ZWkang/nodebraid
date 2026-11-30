# Verification report

Run: 20261130-issue-158 · ZWkang/nodebraid · issue #158

## Reviewed and published source

- Review base: `03e33ab643731da0b7d3a642bf035cf1fbcccd71`
- Independently prepared append parent: `03e33ab643731da0b7d3a642bf035cf1fbcccd71`
- Published head: `3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0`
- Reviewed local head: `3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0`
- Tree: `f83feb0c7c7c9ed22c0f2e4eb7b1a7833713fe23`
- Complete binary patch SHA-256: `bd0c47a7647f6c2307727c75f81e90b1975536ba2c3d7746489fb2b3a69f6ca7`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: high. Route: full-human.

- standards: high — Modifies declaration validation tools under packages/*/artifacts/ (packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts), which carry a mandatory high path floor under pr-risk, and introduces a new public Runtime Service (gridSnapService), InteractionConfig.gridSnap, Node Drag snapping/Escape cancellation in @nodebraid/plugin-interaction, and config snapshotting in @nodebraid/preset-basic.
- spec: high — Modifies declaration validation tools in packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts, enforcing a high path floor under pr-risk. Also adds compatible public APIs (gridSnapService, GridSnap, GridSnapService, InteractionConfig.gridSnap, error codes, gridSnapFault), changes Node Drag snapping and Escape cancellation in packages/plugin-interaction/src/ and gridSnap config snapshotting in packages/preset-basic/src/, and adds a Basic SVG toolbar control.
- packages/core/artifacts/check-declarations.ts: minimum high risk.
- packages/plugin-interaction/artifacts/check-declarations.ts: minimum high risk.
- packages/plugin-interaction/src/contracts.ts: minimum medium risk.
- packages/plugin-interaction/src/diagnostic-events.ts: minimum medium risk.
- packages/plugin-interaction/src/grid-snap.ts: minimum medium risk.
- packages/plugin-interaction/src/index.ts: minimum medium risk.
- packages/plugin-interaction/src/interaction-config.ts: minimum medium risk.
- packages/plugin-interaction/src/interaction-error.ts: minimum medium risk.
- packages/plugin-interaction/src/interaction-plugin.ts: minimum medium risk.
- packages/plugin-interaction/src/interaction-runtime.ts: minimum medium risk.
- packages/preset-basic/src/preset-basic-plugin.ts: minimum medium risk.

### standards risk: high

Impact and reasoning: Modifies declaration validation tools under packages/*/artifacts/ (packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts), which carry a mandatory high path floor under pr-risk, and introduces a new public Runtime Service (gridSnapService), InteractionConfig.gridSnap, Node Drag snapping/Escape cancellation in @nodebraid/plugin-interaction, and config snapshotting in @nodebraid/preset-basic.

Evidence: Reviewed immutable patch bd0c47a7647f6c2307727c75f81e90b1975536ba2c3d7746489fb2b3a69f6ca7 at head 3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0 (tree f83feb0c7c7c9ed22c0f2e4eb7b1a7833713fe23) across all 21 changed files and connected callers. All prior Standards findings (#1-#3) are fixed with targeted RED->GREEN regressions; observed 512 Bun tests, package builds/declaration checks, tsgo, lint, and format:check passed at the amended head (full browser suite + formal agents:run verify still pending after review approval).

Rollback: Revert commit 3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0 cleanly with no persisted Document schema migration or destructive state changes; any callers adopting gridSnapService or InteractionConfig.gridSnap must be reverted together.

### spec risk: high

Impact and reasoning: Modifies declaration validation tools in packages/core/artifacts/check-declarations.ts and packages/plugin-interaction/artifacts/check-declarations.ts, enforcing a high path floor under pr-risk. Also adds compatible public APIs (gridSnapService, GridSnap, GridSnapService, InteractionConfig.gridSnap, error codes, gridSnapFault), changes Node Drag snapping and Escape cancellation in packages/plugin-interaction/src/ and gridSnap config snapshotting in packages/preset-basic/src/, and adds a Basic SVG toolbar control.

Evidence: Reviewed amended immutable diff 03e33ab643731da0b7d3a642bf035cf1fbcccd71..3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0 (tree f83feb0c7c7c9ed22c0f2e4eb7b1a7833713fe23, patch sha256 bd0c47a7647f6c2307727c75f81e90b1975536ba2c3d7746489fb2b3a69f6ca7), all updated committed files (grid-snap.ts, preset-basic-plugin.ts, grid-snap.test.ts, numeric-policy.test.ts), and CONTEXT.md against Issue #158 and Comment 1. Observed checks at 3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0: builds, declaration checks, 512 Bun tests (plugin-interaction, preset-basic, boundary-reads), tsgo, lint, and format:check exited 0; full bun run check including Chromium browser suites runs in formal agents:run verify after both reviews pass.

Rollback: Revert commit 3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0 cleanly to 03e33ab643731da0b7d3a642bf035cf1fbcccd71. No persistent document schema, migration, or irreversible state changes exist; node positions remain standard world coordinates and grid snap is ephemeral runtime state (any downstream caller adopting gridSnapService or InteractionConfig.gridSnap post-merge would also need reverting).

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #158: spec: 拖动节点时按网格吸附 (confirmed 2026-11-27 #issuecomment-7208603042: Basic SVG toolbar toggle off by default, step 16 world units, multi-select anchor on dragged node preserving relative positions)

### interaction-grid-snap-contract

Interaction plugin exposes live grid snap configuration/service with strict boundary validation, world-coordinate snapping across zoom/pan, clicked-node multi-select anchor preserving relative positions, single-transaction Move Nodes commit, and Escape/cancel restoration.

Dependencies: none

### basic-svg-toolbar-and-tests

Basic SVG toolbar provides an initial-off Snap to grid toggle (step 16), and public-seam + Chromium browser tests verify zoomed/panned preview-to-commit alignment, multi-select relative preservation, single Undo, cancel, and free drag when disabled.

Dependencies: interaction-grid-snap-contract

### independent-two-axis-review

Independent Standards (with ponytail-review and pr-risk) and Spec (with pr-risk) reviews both pass at the pinned head/tree/patch.

Dependencies: basic-svg-toolbar-and-tests

### verify-publish-and-evidence

agents:run verify passes bun run check cleanly, feat/issue-158 is pushed with publication verified, non-draft [local-agent] PR opened targeting main, and preview + report evidence published and read back on the current head.

Dependencies: independent-two-axis-review

### post-merge-main-acceptance

Requires human review/merge to main and post-merge main CI verification before closing #158.

Dependencies: verify-publish-and-evidence

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

What this change does: Adds world-coordinate gridSnap config and live gridSnapService to @nodebraid/plugin-interaction, snaps multi-select Node Drag around the dragged anchor with Escape cancellation, snapshots gridSnap in @nodebraid/preset-basic, and wires a Basic SVG toolbar toggle.

### Re-review Verification (3e5861c)
- #1 Resolved (packages/plugin-interaction/src/grid-snap.ts:48-65): snapCoordinate guards non-finite value, overflowed/>= 2**53 quotient, and rounding overflow (Math.trunc / inward fallback) while normalizing -0. Verified by regression cases (1e-308, 1e308, 0.1 at +-1e308) in packages/plugin-interaction/tests/grid-snap.test.ts:329-389 with zero faults and matching preview/commit.
- #2 Resolved (packages/preset-basic/src/preset-basic-plugin.ts:78-96): snapshotGridSnap inspects Reflect.ownKeys first (preserving unknown enumerable/non-enumerable/symbol keys via { [key]: undefined } without invoking getters), reads enabled once, and reads step only when enabled === true (preserving own step: undefined otherwise). Verified in packages/preset-basic/tests/numeric-policy.test.ts:184-225 and tests/boundary-reads.test.ts.
- #3 Resolved (packages/plugin-interaction/tests/grid-snap.test.ts:391-437): Added tests for breadth-first reentrant gridSnap.set() delivery and independent duplicate listener unsubscriptions.

### Hard Violations / Must Fix
None. Checked connected callers (plugin-renderer, renderer-svg, core, adapter-react, kernel, plugin-session), single-read contracts, Escape/capture/focus interactions, useSyncExternalStore snapshot stability, ADR-0026/0028 diagnostics & boundaries, and declaration exports.

### Judgement Calls (Smell Baseline — non-blocking)
1. Possible Duplicated Code (grid-snap.ts:68-130 vs connection-feedback.ts:15-66; grid-snap.ts:56 vs interaction-runtime.ts:1077-1079): Both services share the same abort-guarded listener/queue/fault loop, and zero-normalization repeats in interaction-runtime.ts. Acceptable at two sites.

Verdict: passed.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

### Spec Review — Issue #158 (3e5861c vs 03e33ab)

Re-reviewed the amended commit (3e5861cd33c2f13eaa0ee62ba3fa812b3440d4f0) against Issue #158 and confirmed Comment 1. The four amended files harden numeric/boundary behavior with no spec regression or new scope creep.

(a) Missing or partial requirements: None. World-coordinate snapping & zoom/pan preview-commit parity, dragged-node multi-select anchor preserving relative positions & 1-step undo, Escape/pointer.cancel cancellation & disabled free drag, and Basic SVG toolbar toggle (default off, step 16) are all implemented and verified at both Interaction public-seam and Basic SVG Chromium seams.

(b) Unrequested behaviour (scope creep): Minor, non-blocking: also supports optional initial InteractionConfig.gridSnap with snapshotGridSnap in preset-basic (defaults to disabled, matches InteractionConfig conventions).

(c) Implemented but looks wrong: None. Updated snapCoordinate overflow guards preserve exact finite snapping on normal and extreme inputs, and snapshotGridSnap preserves single-read, non-enumerable own-key, and lazy-getter parity with captureGridSnap.

Verdict: passed

## Behavior evidence

### slice1-red-grid-snap-service

red — passed; exit 1; expected exit 1.

Red phase before implementing gridSnapService and world-coordinate snapping.

Command: `bun test packages/plugin-interaction/tests/grid-snap.test.ts packages/plugin-interaction/tests/config.test.ts packages/plugin-interaction/tests/diagnostic-events.test.ts`

[Original command output](logs/behavior-1.log)

### slice1-green-grid-snap-service

green — passed; exit 0; expected exit 0.

Green phase: gridSnapService, boundary validation, zoomed/panned single-node snapping, and free drag pass.

Command: `bun test packages/plugin-interaction/tests/grid-snap.test.ts packages/plugin-interaction/tests/config.test.ts packages/plugin-interaction/tests/diagnostic-events.test.ts`

[Original command output](logs/behavior-2.log)

### slice2-red-multiselect-anchor

red — passed; exit 1; expected exit 1.

Red phase: independent snapping broke multi-select relative offsets.

Command: `bun test packages/plugin-interaction/tests/grid-snap.test.ts`

[Original command output](logs/behavior-3.log)

### slice2-green-multiselect-anchor

green — passed; exit 0; expected exit 0.

Green phase: dragged-node anchor preserves off-grid relative offsets, single-step Undo/Redo, and Escape/pointer.cancel cancel.

Command: `bun test packages/plugin-interaction/tests/`

[Original command output](logs/behavior-4.log)

### slice3-red-preset-boundary

red — passed; exit 1; expected exit 1.

Red phase: preset-basic did not eagerly snapshot nested gridSnap fields.

Command: `bun test packages/preset-basic/tests/numeric-policy.test.ts tests/boundary-reads.test.ts`

[Original command output](logs/behavior-5.log)

### slice3-green-preset-boundary

green — passed; exit 0; expected exit 0.

Green phase: preset-basic single-read config capture and boundary-reads tests pass.

Command: `bun run --filter '@nodebraid/core' build && bun test packages/preset-basic/tests/ tests/boundary-reads.test.ts`

[Original command output](logs/behavior-6.log)

### slice4-red-basic-svg-browser

red — passed; exit 1; expected exit 1.

Red phase: Basic SVG toolbar lacked Snap to grid toggle.

Command: `bun run example:build && bun run examples/app/browser-tests/basic-svg.browser.ts`

[Original command output](logs/behavior-7.log)

### slice4-green-basic-svg-browser

green — passed; exit 0; expected exit 0.

Green phase: Basic SVG Chromium suite verifies toggle off by default, step 16 under zoom/pan, multi-select anchor relative offsets, single undo, Escape cancel, and free drag.

Command: `bun run example:build && bun run examples/app/browser-tests/basic-svg.browser.ts`

[Original command output](logs/behavior-8.log)

### review-fix-red

red — passed; exit 1; expected exit 1.

Red phase reproducing extreme step/coordinate overflow and preset-basic non-enumerable/lazy-getter mismatch.

Command: `bun test packages/plugin-interaction/tests/grid-snap.test.ts packages/preset-basic/tests/numeric-policy.test.ts`

[Original command output](logs/behavior-9.log)

### review-fix-green

green — passed; exit 0; expected exit 0.

Green phase verifying overflow-safe snapCoordinate, own-key lazy-getter snapshotGridSnap, and reentrant subscriber tests (512 pass).

Command: `bun test packages/plugin-interaction/tests/ packages/preset-basic/tests/ tests/boundary-reads.test.ts`

[Original command output](logs/behavior-10.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
