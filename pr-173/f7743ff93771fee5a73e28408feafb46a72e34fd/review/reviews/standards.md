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