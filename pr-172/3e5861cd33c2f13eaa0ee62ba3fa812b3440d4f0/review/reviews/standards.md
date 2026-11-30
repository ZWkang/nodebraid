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