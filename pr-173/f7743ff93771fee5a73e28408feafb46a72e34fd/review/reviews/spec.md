## Spec Review (Issue #162, 03e33ab...f7743ff)

(a) Missing or partial requirements: None. Selected Edges project inset source/target endpoint handles (HitResult.type = 'edge-endpoint') supporting Port and node-level Anchor reconnection on either end without blocking Port-initiated connections; reconnectEdgeCommand commits via one synchronous edges.replace Transaction preserving id, type, opaque data (label), and untouched endpoint with 1-step Undo; Escape, blank drop, original-endpoint drop, pointer.cancel, and stale invalidation preserve Document/History; connectionRule receives reconnectingEdgeId for capacity/cycle exclusion and surfaces rejection reasons via connectionFeedbackService; Interaction/Command public-seam and Chromium allow/reject/cancel suites are covered.

(b) Unrequested behaviour (scope creep): None.

(c) Implemented but looks wrong: None. Both prior Spec findings (directed ConnectionFeedbackSnapshot roles + endpoint; nearest Port/Anchor scan + unified showsEdgeEndpoints during box-selection) are cleanly resolved with regression coverage.

Verdict: passed