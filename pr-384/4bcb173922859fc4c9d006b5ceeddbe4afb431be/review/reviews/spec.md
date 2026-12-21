## Spec Review (Round 2) — Issue #376

**Verdict:** `PASSED`

### Verified Revision Identity
- **Base SHA (`HEAD^`):** `07bd7d7420e4a2e6554fc5ebebd5fddee1817285`
- **Head SHA (`HEAD`):** `4bcb173922859fc4c9d006b5ceeddbe4afb431be`
- **Tree SHA (`HEAD^{tree}`):** `ac9a530395e93fc57e2f6c2fb1658d2d11525dc1`
- **Binary patch SHA-256 (`git diff --binary --full-index 07bd7d7420e4a2e6554fc5ebebd5fddee1817285..HEAD`):** `b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f`
- **Working tree / whitespace hygiene:** `git status --short` clean; `git diff --check` clean.
- **Changed files (3):**
  - `packages/plugin-interaction/src/move-nodes-command.ts`
  - `packages/plugin-interaction/src/select-mode.ts`
  - `packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts`

### Requirement-by-Requirement Traceability Matrix (Issue #376)

| Spec Requirement / Defect | Implementation & Coverage | Status |
| --- | --- | --- |
| **Defect 1 & AC 1:** "`moveNodesCommand` waypoint translation ... overflow-safe for equal-delta spanning moves and opposite-delta cancellations while still rejecting genuinely non-finite translated waypoints with `InteractionError('INVALID_MOVE')`" | `packages/plugin-interaction/src/move-nodes-command.ts` (`computeWaypointAxisDelta`, `applyWaypointAxisDelta`) splits overflowing same-sign halves (`kind: 'split'`) and combines cancelling/finite halves (`kind: 'single'`), preserves exact normal-range formula, normalizes `-0`, skips zero-delta edges, and throws `InteractionError('INVALID_MOVE')` atomically when translated waypoints are non-finite. Covered in `packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts` (including undo). | Satisfied |
| **Defect 2 & AC 2 (Pinch zoom):** "Touch pinch zoom ... midpoint, distance ratio, and ratio-based viewport offset ... avoid intermediate overflow/underflow/NaN while preserving exact normal-range behavior, `-0` normalization, and explicit failure" | `packages/plugin-interaction/src/select-mode.ts` replaces `startWorldMidpoint` / raw `startDistance` with `startMidpoint` (`midpointAxis`/`midpointOf`) and `ScaledDistance` (`measurePointDistance` with `scale: 1 \| 4`), adds `computePinchZoom` + `normalizePositive`/`scaleByPowerOfTwo`, and computes offset via `normalizeZero(zoomAxisOffset(...))` with `halfScaled` cancellation fallback. Covered across small zoom, `scale=1 -> 4`, same-sign midpoint, subnormal ratios, and truly non-finite `SessionError('INVALID_VIEWPORT')`. | Satisfied |
| **Defect 3 & AC 2 (Wheel zoom):** "Wheel zoom ... Computing `input.screenPoint - input.worldPoint * zoom` suffers from intermediate world-coordinate underflow/overflow ... preserve exact normal-range behavior, `-0` normalization, and explicit failure" | `packages/plugin-interaction/src/select-mode.ts` adds `computeWheelZoom` (log-space fallback for `Math.exp` overflow/underflow + `±Infinity` exponent clamps) and computes viewport offset via `normalizeZero(zoomAxisOffset(input.screenPoint.*, input.screenPoint.*, current.*, current.zoom, zoom))`, avoiding underflowed/overflowed `input.worldPoint` while rejecting truly non-finite results with `SessionError('INVALID_VIEWPORT')`. | Satisfied |
| **Defect 4 & AC 2 (Viewport pan):** "Viewport pan ... Panning `{ x: -1e308, y: 0, zoom: 1 }` from `-1e308` to `1e308` overflows `deltaX = Infinity`" | `packages/plugin-interaction/src/select-mode.ts` updates `viewport-pan` to use `applyPointDeltaAxis(baseViewport.*, startScreenPoint.*, input.screenPoint.*)` (handles `base === start`, finite `delta`, and reassociated `(base - start) + current`, normalizes `-0`, preserves `SessionError('INVALID_VIEWPORT')` on true overflow). | Satisfied |
| **Defect 5 & AC 2 (Node drag):** "Node drag ... including grid-snap delta and Shift axis lock ... avoid intermediate overflow/underflow/NaN" + Summary world-coordinate projection `(screen - viewport) / zoom` | `packages/plugin-interaction/src/select-mode.ts` updates `computeNodeDragMoves` to use `isHorizontalDominantDelta` (halved fallback when `deltaX`/`deltaY` overflows) and `applyPointDeltaAxis` for plain drag, snapped anchor, and snapped siblings; updates `updateGestureAfterAutoPan` to use `screenToWorldAxis` (in-scope per Issue #376 Summary). Truly non-finite drags still fail with `InteractionError('INVALID_MOVE')`. | Satisfied |
| **AC 3:** "Add public-seam regression tests in `packages/plugin-interaction/tests/` covering all five reproduced scenarios." | `packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts` exercises all five paths + auto-pan through public `CommandService`, `CanvasRenderer`, `SessionService`, `KernelService`, and diagnostics `faultReporter` seams. | Satisfied |
| **AC 4:** "Full `bun run check` passes." | Package test & typecheck pass at reviewed `HEAD`; full repo `bun run check` remains pending for the managed `agents:run verify` gate. | Pending verify gate |

### Findings

- **Blocking findings:** None.
  - **(a) Missing/partial requirements:** None (aside from AC 4 full `bun run check`, which is executed by the managed verify step).
  - **(b) Scope creep:** None. Only the two targeted source files and one new regression test file changed; no exported API signatures or error contracts were altered. `screenToWorldAxis` in `updateGestureAfterAutoPan` directly addresses the `(screen - viewport) / zoom` world-coordinate projection noted in Issue #376's Summary.
  - **(c) Wrong implementation:** None. Note that wheel zoom now derives the anchor offset from `input.screenPoint` and current `viewport` rather than `input.worldPoint`, which is explicitly mandated by Issue #376 Defect 3 (where renderer-computed `worldPoint` underflows to `0` at `zoom: 1e308`).

- **Non-blocking findings:**
  1. **1-ULP boundary rounding at exact `±Number.MAX_VALUE` in `packages/plugin-interaction/src/move-nodes-command.ts` (`computeWaypointAxisDelta` / `applyWaypointAxisDelta`):** When an equal-delta spanning move lands *exactly* on `±Number.MAX_VALUE` from a non-symmetric base (e.g., `sourceBase = targetBase = waypoint = -1e308`, `sourcePosition = targetPosition = Number.MAX_VALUE`), `half = Number.MAX_VALUE / 2 - (-1e308) / 2` rounds up by 0.5 ULP, so `(waypoint + half) + half` exceeds `Number.MAX_VALUE` by 1 ULP and rejects with `InteractionError('INVALID_MOVE')` (atomic rollback, no state corruption). Even 1 ULP below `Number.MAX_VALUE` (`1.7976931348623155e308`), all 9,705 non-`±MAX_VALUE` oracle cases pass with 0 mismatches; this is standard IEEE-754 rounding without double-double arithmetic and does not violate Issue #376.

### Verification Commands & Observed Results (at `4bcb173922859fc4c9d006b5ceeddbe4afb431be`)
1. `bun test packages/plugin-interaction/tests` -> **PASS** (`542 pass, 0 fail, 5083 expect() calls` across 27 files).
2. `bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json` -> **PASS** (exit 0, no diagnostics).
3. Independent adversarial `bun -e` checks through public seams:
   - Targeted edge suite (diagonal `±Number.MAX_VALUE` pinch, coincident pinch start/collapse, scale `4 -> 1` extreme ratio `5e-301`, `moveNodesCommand` multi-waypoint atomic rollback, `2^971` asymmetric split-delta, multi-node grid-snap sibling `base != anchor` + mid-drag Shift toggle + tie-break + sibling-only overflow, `-0` normalization): **PASS**.
   - Exact `BigInt` rational oracle matrices:
     - Wheel zoom (`3,900` cases: `2,922` finite, `978` non-finite): **0 mismatches**.
     - Viewport pan (`294` cases: `182` finite, `112` non-finite): **0 mismatches**.
     - Touch pinch zoom (`3,024` cases: `2,016` finite, `1,008` non-finite): **0 mismatches**.
     - `moveNodesCommand` (`9,720` cases): **9,705/9,720 exact matches**; the only 15 rejections are the exact `±Number.MAX_VALUE` 0.5-ULP rounding cases noted above.

### Risk Assessment (`pr-risk`)
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation under packages/plugin-interaction/src/ (path floor: medium), changing core floating-point coordinate and viewport arithmetic for moveNodesCommand, wheel zoom, touch pinch zoom, viewport pan, node drag, and auto-pan screen-to-world projection. Public API signatures, exported types, and error contracts (InteractionError('INVALID_MOVE'), SessionError('INVALID_VIEWPORT')) remain backward-compatible, with no permission, build, dependency, or agent-policy changes, so focused human review of the arithmetic helpers and gesture boundaries is appropriate.",
    "evidence": "Reviewed complete diff at head 4bcb173922859fc4c9d006b5ceeddbe4afb431be (tree ac9a530395e93fc57e2f6c2fb1658d2d11525dc1, binary patch sha256 b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f) across packages/plugin-interaction/src/move-nodes-command.ts, packages/plugin-interaction/src/select-mode.ts, and packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts; verified bun test packages/plugin-interaction/tests (542 pass, 0 fail), bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json (0 errors), and BigInt exact-oracle adversarial checks across 16,938 extreme wheel/pinch/pan/move-nodes cases; full bun run check remains for the managed verify gate.",
    "rollback": "Revert commit 4bcb173922859fc4c9d006b5ceeddbe4afb431be (single self-contained commit touching only packages/plugin-interaction/src/move-nodes-command.ts, packages/plugin-interaction/src/select-mode.ts, and packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts). No persisted data, document schema, or external state changes exist, so rollback is clean and fully reversible."
  }
}
```