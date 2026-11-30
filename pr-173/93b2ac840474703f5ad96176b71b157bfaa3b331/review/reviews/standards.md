## Standards Review — Issue #162 Main-Sync Merge (93b2ac8)

What this change does: Syncs feat/issue-162 (f7743ff) append-only with origin/main (dffb9ac, containing #160 draft recovery and #158 grid-snap drag) in merge commit 93b2ac8, preserving all #162 edge-reconnection capabilities.

### (a) Hard Violations / Must Fix
None. Audited full diff against dffb9ac and every conflict-resolved/auto-merged file: interaction-runtime.ts preserves #158 gridSnap service, snapped node-drag, normalizeZero, and Escape cancellation for all four gestures alongside #162 reconnection; tests/boundary-reads.test.ts reuses scanRenderer() for reconnectEdgeCommand while keeping all gridSnap single-read cases; basic-svg.browser.ts & basic-svg.tsx retain #160 draft failure/reset, #158 grid snap, and #162 reconnection cleanly; declarations and renderer-svg fixes remain intact.

### (b) Judgement Calls (Non-Blocking Smells)
1. Duplicated Code (judgement call): pointer.up terminal handling in interaction-runtime.ts mirrors connection; captureEndpoint/captureConnectionAnchor mirror create-edge-command.ts. No contract or regression risk.

Verdict: passed.