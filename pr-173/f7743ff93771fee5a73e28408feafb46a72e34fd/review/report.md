# Verification report

Run: 20261130-issue-162 · ZWkang/nodebraid · issue #162

## Reviewed and published source

- Review base: `03e33ab643731da0b7d3a642bf035cf1fbcccd71`
- Independently prepared append parent: `03e33ab643731da0b7d3a642bf035cf1fbcccd71`
- Published head: `f7743ff93771fee5a73e28408feafb46a72e34fd`
- Reviewed local head: `f7743ff93771fee5a73e28408feafb46a72e34fd`
- Tree: `3ac249f855df8b8567cc5d06c70a3af1b3fd5a15`
- Complete binary patch SHA-256: `416a124b8b331ba8ae5cd71c4920f2c8001aaf91c6c649bc3eade4950bacbeca`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: high. Route: full-human.

- standards: high — Mandatory high path floor triggered by edits to .agents/skills/control-nodebraid/references/capabilities.md, .agents/skills/verify-nodebraid/features/port-connection.md, and declaration checks in packages/{core,interaction-api,plugin-interaction}/artifacts/check-declarations.ts. Also extends public contracts across interaction-api, renderer-api, plugin-interaction, and renderer-svg (HitResult, InteractionProjection, ConnectionFeedbackSnapshot, ConnectionRuleContext, reconnectEdgeCommand) with non-trivial SVG hit-test arbitration and gesture-lifecycle changes.
- spec: high — Mandatory high-risk path floors under pr-risk apply to Agent skill updates (.agents/skills/control-nodebraid/references/capabilities.md, .agents/skills/verify-nodebraid/features/port-connection.md) and declaration validation tools (packages/core/artifacts/check-declarations.ts, packages/interaction-api/artifacts/check-declarations.ts, packages/plugin-interaction/artifacts/check-declarations.ts). Also extends public contracts across @nodebraid/interaction-api, @nodebraid/renderer-api, @nodebraid/plugin-interaction, and @nodebraid/renderer-svg (HitResult, InteractionProjection, ConnectionFeedbackSnapshot, ConnectionRuleContext, reconnectEdgeCommand) and modifies SVG hit-test priority; both prior Spec defects are fixed cleanly, but full human review remains required by policy.
- .agents/skills/control-nodebraid/references/capabilities.md: minimum high risk.
- .agents/skills/verify-nodebraid/features/port-connection.md: minimum high risk.
- packages/core/artifacts/check-declarations.ts: minimum high risk.
- packages/interaction-api/artifacts/check-declarations.ts: minimum high risk.
- packages/interaction-api/src/contracts.ts: minimum medium risk.
- packages/interaction-api/src/index.ts: minimum medium risk.
- packages/plugin-interaction/artifacts/check-declarations.ts: minimum high risk.
- packages/plugin-interaction/src/connection-feedback.ts: minimum medium risk.
- packages/plugin-interaction/src/connection-rule.ts: minimum medium risk.
- packages/plugin-interaction/src/contracts.ts: minimum medium risk.
- packages/plugin-interaction/src/index.ts: minimum medium risk.
- packages/plugin-interaction/src/interaction-runtime.ts: minimum medium risk.
- packages/plugin-interaction/src/reconnect-edge-command.ts: minimum medium risk.
- packages/plugin-interaction/src/selection-transition.ts: minimum medium risk.
- packages/renderer-api/src/contracts.ts: minimum medium risk.
- packages/renderer-svg/src/edge-geometry.ts: minimum medium risk.
- packages/renderer-svg/src/hit-test.ts: minimum medium risk.
- packages/renderer-svg/src/interaction-projection.ts: minimum medium risk.
- packages/renderer-svg/src/svg-projection.ts: minimum medium risk.
- packages/renderer-svg/src/svg-renderer.ts: minimum medium risk.

### standards risk: high

Impact and reasoning: Mandatory high path floor triggered by edits to .agents/skills/control-nodebraid/references/capabilities.md, .agents/skills/verify-nodebraid/features/port-connection.md, and declaration checks in packages/{core,interaction-api,plugin-interaction}/artifacts/check-declarations.ts. Also extends public contracts across interaction-api, renderer-api, plugin-interaction, and renderer-svg (HitResult, InteractionProjection, ConnectionFeedbackSnapshot, ConnectionRuleContext, reconnectEdgeCommand) with non-trivial SVG hit-test arbitration and gesture-lifecycle changes.

Evidence: Reviewed updated immutable commit f7743ff93771fee5a73e28408feafb46a72e34fd (base 03e33ab643731da0b7d3a642bf035cf1fbcccd71, tree 3ac249f855df8b8567cc5d06c70a3af1b3fd5a15, patch sha256 416a124b8b331ba8ae5cd71c4920f2c8001aaf91c6c649bc3eade4950bacbeca) and all connected callers. Verified resolution of nearest Port/Anchor hit arbitration, unified showsEdgeEndpoints visibility, directed ConnectionFeedbackSnapshot with endpoint, Port Contribution disposal tests, and cycle-exclusion assertions. Observed reported RED->GREEN verification: lint, format:check, builds + declaration isolation checks, tsgo across touched packages + examples/app, 513 Bun tests, and renderer-svg Chromium browser suite; formal full agents:run verify remains pending post-review.

Rollback: Single-commit git revert f7743ff93771fee5a73e28408feafb46a72e34fd cleanly restores all 41 files with no persistent storage or Document format migration (reconnection uses existing Kernel edges.replace and transient SVG/Interaction projections); any downstream callers adopting reconnectEdgeCommand, edge-endpoint, edge-reconnection, reconnectingEdgeId, or ConnectionFeedbackSnapshot.endpoint must revert with it.

### spec risk: high

Impact and reasoning: Mandatory high-risk path floors under pr-risk apply to Agent skill updates (.agents/skills/control-nodebraid/references/capabilities.md, .agents/skills/verify-nodebraid/features/port-connection.md) and declaration validation tools (packages/core/artifacts/check-declarations.ts, packages/interaction-api/artifacts/check-declarations.ts, packages/plugin-interaction/artifacts/check-declarations.ts). Also extends public contracts across @nodebraid/interaction-api, @nodebraid/renderer-api, @nodebraid/plugin-interaction, and @nodebraid/renderer-svg (HitResult, InteractionProjection, ConnectionFeedbackSnapshot, ConnectionRuleContext, reconnectEdgeCommand) and modifies SVG hit-test priority; both prior Spec defects are fixed cleanly, but full human review remains required by policy.

Evidence: Re-reviewed immutable commit f7743ff93771fee5a73e28408feafb46a72e34fd against base 03e33ab643731da0b7d3a642bf035cf1fbcccd71 (tree 3ac249f855df8b8567cc5d06c70a3af1b3fd5a15, patch SHA-256 416a124b8b331ba8ae5cd71c4920f2c8001aaf91c6c649bc3eade4950bacbeca), updated committed files, CONTEXT.md, and ADR 0091. Verified directed ConnectionFeedbackSnapshot roles + endpoint equality (interaction-runtime.ts:203-225, :1004-1048; connection-feedback.ts:75), nearest Port/Anchor scan + unified showsEdgeEndpoints (hit-test.ts:31-94; svg-projection.ts:186-201; svg-renderer.ts:710), and added tests (reconnect-edge.test.ts, types.test.ts, connection-values.test.ts, connection-rule.test.ts, edge-presentation.entry.ts). Observed reported checks at f7743ff: RED/GREEN regression logs, lint, format:check, builds + declaration isolation, tsgo, 513 Bun tests, and renderer-svg Chromium suite passed; full formal agents:run verify will run after both reviews pass.

Rollback: Revert single commit f7743ff93771fee5a73e28408feafb46a72e34fd via git revert f7743ff93771fee5a73e28408feafb46a72e34fd (no persisted schema migration or destructive state changes; pre-merge PR), then re-run bun run check and bun run agents:check.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #162: spec: 将已有连线改接到其他端口 (confirmed 2026-11-26 #issuecomment-7187153962; prerequisite #154 delivered in PR #155)

### contracts-and-reconnect-command

renderer-api, interaction-api, and plugin-interaction define edge-endpoint HitResult, EdgeReconnectionInteractionProjection, reconnectingEdgeId rule context, and reconnectEdgeCommand preserving Edge ID, untouched endpoint, and edge data/label in one Kernel Transaction with stale guard and single-read boundary validation.

Dependencies: none

### svg-handles-and-interaction-gesture

renderer-svg projects inset reconnect handles on selected edges with Port-priority hit arbitration and atomic reconnection preview; plugin-interaction drives source/target reconnection gestures with live rule feedback, rejection reporting, and clean cancellation.

Dependencies: contracts-and-reconnect-command

### examples-and-browser-tests

Basic SVG connection rule excludes reconnectingEdgeId, styles handles/reconnecting edge, and Chromium + public-seam suites verify allowed (target & source + 1-step undo), rule-rejected (graph/history preserved + reason shown), and cancelled paths.

Dependencies: svg-handles-and-interaction-gesture

### independent-two-axis-review

Independent Standards (with ponytail-review and pr-risk) and Spec (with pr-risk) reviews both pass at the pinned head/tree/patch.

Dependencies: examples-and-browser-tests

### verify-publish-and-evidence

agents:run verify passes bun run check cleanly, feat/issue-162 is pushed with publication verified, non-draft [local-agent] PR opened targeting main, and preview + report evidence published and read back on the current head.

Dependencies: independent-two-axis-review

### post-merge-main-acceptance

Requires human review/merge to main and post-merge main CI verification before closing #162.

Dependencies: verify-publish-and-evidence

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards Re-Review — Issue #162 (f7743ff)

What this change does: Adds selected-edge endpoint reconnection handles in @nodebraid/renderer-svg, an edge-reconnection projection/gesture and reconnectEdgeCommand (interaction.edge.reconnect) in @nodebraid/plugin-interaction, directed ConnectionFeedbackSnapshot fields (edgeId, endpoint), reconnectingEdgeId on ConnectionRuleContext, and Basic SVG example/tests.

### (a) Hard Violations / Must Fix
None. All prior Must-Fix findings are resolved cleanly at f7743ff:
- Fixed — Nearest Port/Anchor scan (hit-test.ts:31-94): Removed early breaks and compared distance <= connectionAnchorHitTolerance && distance < bestHandleDistance across all Ports/Anchors before scanning selected edge-endpoint handles, preserving reverse-ID tie-breaks and exact Port/Anchor priority. Verified by multi-port low-zoom Chromium regression in edge-presentation.entry.ts:809-844.
- Fixed — Unified handle visibility (svg-projection.ts:186-201, svg-renderer.ts:710): Shared showsEdgeEndpoints(interaction) keeps DOM projection and hitTest synchronized during box-selection and previews, verified in edge-presentation.entry.ts:794-805.
- Fixed — Directed ConnectionFeedbackSnapshot + test gaps (contracts.ts:25-41, connection-feedback.ts:75, interaction-runtime.ts:203-225): Both preview and rejected always report directed source/target roles plus endpoint, equality compares edgeId/endpoint, live Port Contribution disposal is covered in reconnect-edge.test.ts:835-906, and cycle exclusion is asserted in connection-rule.test.ts:82-121.

### (b) Judgement Calls (Non-Blocking Smells)
1. Duplicated Code (judgement call): pointer.up terminal handling in interaction-runtime.ts mirrors connection; captureEndpoint/captureConnectionAnchor in reconnect-edge-command.ts mirror create-edge-command.ts. Acceptable local repetition; no contract risk.

Verdict: passed.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Review (Issue #162, 03e33ab...f7743ff)

(a) Missing or partial requirements: None. Selected Edges project inset source/target endpoint handles (HitResult.type = 'edge-endpoint') supporting Port and node-level Anchor reconnection on either end without blocking Port-initiated connections; reconnectEdgeCommand commits via one synchronous edges.replace Transaction preserving id, type, opaque data (label), and untouched endpoint with 1-step Undo; Escape, blank drop, original-endpoint drop, pointer.cancel, and stale invalidation preserve Document/History; connectionRule receives reconnectingEdgeId for capacity/cycle exclusion and surfaces rejection reasons via connectionFeedbackService; Interaction/Command public-seam and Chromium allow/reject/cancel suites are covered.

(b) Unrequested behaviour (scope creep): None.

(c) Implemented but looks wrong: None. Both prior Spec findings (directed ConnectionFeedbackSnapshot roles + endpoint; nearest Port/Anchor scan + unified showsEdgeEndpoints during box-selection) are cleanly resolved with regression coverage.

Verdict: passed

## Behavior evidence

### slice1-red-reconnect-command

red — passed; exit 1; expected exit 1.

Red phase before implementing reconnectEdgeCommand and reconnection contracts.

Command: `bun test packages/plugin-interaction/tests/reconnect-edge.test.ts`

[Original command output](logs/behavior-1.log)

### slice1-green-reconnect-command

green — passed; exit 0; expected exit 0.

Green phase: reconnectEdgeCommand, contracts, and boundary-reads tests pass (427 pass).

Command: `bun test packages/interaction-api/tests packages/renderer-api/tests packages/plugin-interaction/tests tests/boundary-reads.test.ts`

[Original command output](logs/behavior-2.log)

### slice2-red-interaction-gesture

red — passed; exit 1; expected exit 1.

Red phase before wiring EdgeReconnectionGesture and feedback in interaction-runtime.

Command: `bun test packages/plugin-interaction/tests/reconnect-edge.test.ts`

[Original command output](logs/behavior-3.log)

### slice2-green-interaction-gesture

green — passed; exit 0; expected exit 0.

Green phase: source/target reconnection gesture, rule feedback, cancellation, stale handling, and 1-step undo pass (410 pass).

Command: `bun test packages/plugin-interaction/tests`

[Original command output](logs/behavior-4.log)

### slice3-red-svg-handles

red — passed; exit 1; expected exit 1.

Red phase before projecting selected-edge endpoint handles and reconnection preview in renderer-svg.

Command: `bun run --filter '@nodebraid/renderer-svg' test:browser`

[Original command output](logs/behavior-5.log)

### slice3-green-svg-handles

green — passed; exit 0; expected exit 0.

Green phase: renderer-svg Chromium suite verifies selected-edge handles, hit arbitration, and atomic reconnection preview.

Command: `bun run --filter '@nodebraid/renderer-svg' test:browser`

[Original command output](logs/behavior-6.log)

### slice4-red-example-rule

red — passed; exit 1; expected exit 1.

Red phase before excluding reconnectingEdgeId in Basic SVG connection rule.

Command: `bun test examples/app/tests/connection-rule.test.ts`

[Original command output](logs/behavior-7.log)

### slice4-green-example-browser

green — passed; exit 0; expected exit 0.

Green phase: Basic SVG connection rule and all 4 Chromium suites verify allowed, rule-rejected, and cancelled reconnection paths.

Command: `bun test examples/app/tests/connection-rule.test.ts && bun run example:check`

[Original command output](logs/behavior-8.log)

### review-fix-red

red — passed; exit 1; expected exit 1.

Red phase reproducing inverted source-end ConnectionFeedbackSnapshot preview roles and box-selection handle hit mismatch.

Command: `bun test packages/plugin-interaction/tests/reconnect-edge.test.ts && bun run --filter '@nodebraid/renderer-svg' test:browser`

[Original command output](logs/behavior-9.log)

### review-fix-green

green — passed; exit 0; expected exit 0.

Green phase verifying directed ConnectionFeedbackSnapshot + endpoint, nearest Port/Anchor hit scan, unified showsEdgeEndpoints, live Port Contribution disposal, and cycle exclusion (513 Bun tests + renderer-svg Chromium pass).

Command: `bun test packages/renderer-api/tests packages/interaction-api/tests packages/plugin-interaction/tests packages/preset-basic/tests examples/app/tests/connection-rule.test.ts tests/boundary-reads.test.ts && bun run --filter '@nodebraid/renderer-svg' test:browser`

[Original command output](logs/behavior-10.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
