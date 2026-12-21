# Verification report

Run: issue-376-r1-20261221 · ZWkang/nodebraid · issue #376

## Reviewed and published source

- Review base: `07bd7d7420e4a2e6554fc5ebebd5fddee1817285`
- Independently prepared append parent: `07bd7d7420e4a2e6554fc5ebebd5fddee1817285`
- Published head: `4bcb173922859fc4c9d006b5ceeddbe4afb431be`
- Reviewed local head: `4bcb173922859fc4c9d006b5ceeddbe4afb431be`
- Tree: `ac9a530395e93fc57e2f6c2fb1658d2d11525dc1`
- Complete binary patch SHA-256: `b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework runtime implementation under packages/plugin-interaction/src/ (path floor: medium per pr-risk policy) across core interaction gestures (wheel zoom, touch pinch, pan, node drag, auto-pan) and moveNodesCommand waypoint translation using custom IEEE-754 exponent-normalized arithmetic. Public APIs, exports, and error boundaries remain compatible, with no permission, persistence, build, or policy changes.
- spec: medium — Modifies public framework implementation under packages/plugin-interaction/src/ (path floor: medium), changing core floating-point coordinate and viewport arithmetic for moveNodesCommand, wheel zoom, touch pinch zoom, viewport pan, node drag, and auto-pan screen-to-world projection. Public API signatures, exported types, and error contracts (InteractionError('INVALID_MOVE'), SessionError('INVALID_VIEWPORT')) remain backward-compatible, with no permission, build, dependency, or agent-policy changes, so focused human review of the arithmetic helpers and gesture boundaries is appropriate.
- packages/plugin-interaction/src/move-nodes-command.ts: minimum medium risk.
- packages/plugin-interaction/src/select-mode.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework runtime implementation under packages/plugin-interaction/src/ (path floor: medium per pr-risk policy) across core interaction gestures (wheel zoom, touch pinch, pan, node drag, auto-pan) and moveNodesCommand waypoint translation using custom IEEE-754 exponent-normalized arithmetic. Public APIs, exports, and error boundaries remain compatible, with no permission, persistence, build, or policy changes.

Evidence: Verified at head 4bcb173922859fc4c9d006b5ceeddbe4afb431be (tree ac9a530395e93fc57e2f6c2fb1658d2d11525dc1, patch sha256 b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f): bun test packages/plugin-interaction/tests (542 pass, 0 fail across 27 files), bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json (exit 0), bunx oxlint (0 warnings, 0 errors), bunx prettier --check (clean), git diff --check (clean), plus independent BigInt exact-rational oracle fuzzing over >1.4M extreme-value combinations (0 defects found). Full monorepo check and browser suites were not run in this read-only review.

Rollback: Revert commit 4bcb173922859fc4c9d006b5ceeddbe4afb431be cleanly via git revert; changes are strictly in-memory runtime arithmetic and unit tests with no persisted schema, migration, or irreversible state effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/plugin-interaction/src/ (path floor: medium), changing core floating-point coordinate and viewport arithmetic for moveNodesCommand, wheel zoom, touch pinch zoom, viewport pan, node drag, and auto-pan screen-to-world projection. Public API signatures, exported types, and error contracts (InteractionError('INVALID_MOVE'), SessionError('INVALID_VIEWPORT')) remain backward-compatible, with no permission, build, dependency, or agent-policy changes, so focused human review of the arithmetic helpers and gesture boundaries is appropriate.

Evidence: Reviewed complete diff at head 4bcb173922859fc4c9d006b5ceeddbe4afb431be (tree ac9a530395e93fc57e2f6c2fb1658d2d11525dc1, binary patch sha256 b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f) across packages/plugin-interaction/src/move-nodes-command.ts, packages/plugin-interaction/src/select-mode.ts, and packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts; verified bun test packages/plugin-interaction/tests (542 pass, 0 fail), bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json (0 errors), and BigInt exact-oracle adversarial checks across 16,938 extreme wheel/pinch/pan/move-nodes cases; full bun run check remains for the managed verify gate.

Rollback: Revert commit 4bcb173922859fc4c9d006b5ceeddbe4afb431be (single self-contained commit touching only packages/plugin-interaction/src/move-nodes-command.ts, packages/plugin-interaction/src/select-mode.ts, and packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts). No persisted data, document schema, or external state changes exist, so rollback is clean and fully reversible.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #376: avoid intermediate coordinate and viewport overflow/underflow in move-nodes and select-mode gestures

### fix-plugin-interaction-overflow

Make waypoint translation in move-nodes-command.ts and wheel zoom, pinch zoom, viewport pan, and node drag math in select-mode.ts avoid intermediate overflow/underflow/NaN while preserving exact normal-range behavior, -0 normalization, and explicit failures on true non-finite outputs, with regression tests and passing full bun run check.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards Review (Round 2) — Issue #376

**Verdict: `PASSED`**

### Verified Revision Identity
- **Base SHA (`HEAD^`)**: `07bd7d7420e4a2e6554fc5ebebd5fddee1817285`
- **Head SHA (`HEAD`)**: `4bcb173922859fc4c9d006b5ceeddbe4afb431be`
- **Tree SHA (`HEAD^{tree}`)**: `ac9a530395e93fc57e2f6c2fb1658d2d11525dc1`
- **Binary patch SHA-256**: `b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f`
- **Worktree hygiene**: `git status --short` clean; `git diff --check` clean (0 issues)
- **Changed files**:
  - `packages/plugin-interaction/src/move-nodes-command.ts`
  - `packages/plugin-interaction/src/select-mode.ts`
  - `packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts`

### What This Change Does
Avoids spurious IEEE-754 intermediate overflow, underflow, and subnormal precision loss across `moveNodesCommand` dual-endpoint waypoint translation and `select-mode` gesture math (wheel zoom, touch pinch zoom, viewport pan, node drag with Shift axis-lock and grid-snap, and auto-pan screen-to-world updates). All fast paths for ordinary coordinates are preserved, truly non-finite results continue failing at the existing `InteractionError('INVALID_MOVE')` and `SessionError('INVALID_VIEWPORT')` boundaries, and public exports remain unchanged.

### Findings

#### Blocking
None.

#### Non-blocking (Judgement Calls / Lean & Smell Notes)
1. **Duplicated `-0` normalization at `zoomAxisOffset` callers** (`packages/plugin-interaction/src/select-mode.ts:L864-865`, `L1253-1269`, `L1941-1984`) — _Fowler: Duplicated Code / ponytail lean_.
   - **What this is:** Every call site of `zoomAxisOffset` (4 sites across wheel zoom and touch pinch zoom) wraps the return value in `normalizeZero(...)`, whereas sibling axis helpers `applyPointDeltaAxis` (`L1909-1922`) and `screenToWorldAxis` (`L1933-1939`) normalize `-0` internally.
   - **Problem:** A future caller of `zoomAxisOffset` could omit `normalizeZero` and leak `-0` into a `Viewport`, while current callers repeat the same wrapper 4 times.
   - **Fix:** Normalize `-0` inside `zoomAxisOffset` and remove the 4 caller wrappers (also note `computePinchZoom` at `L1885` omits `baseZoom <= 0` compared to `computeWheelZoom` at `L1865` and `zoomAxisOffset` at `L1948`; safe today because `baseViewport.zoom` is `Session`-validated `> 0`).
   - **If we skip it:** No current bug; every existing caller already normalizes `-0`.

2. **Minor draft comment inaccuracy in pinch test** (`packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts:L493-494`).
   - **What this is:** Comment for sub-case 4a describes the pointer setup and expected zoom.
   - **Problem:** Says `current distance=2e308` and leaves draft phrasing `(clamped to MAX_VALUE? wait: ...)`, whereas pointers at `y=-5e307` and `y=5e307` have actual current distance `1e308` (matching the assertion `zoom: 1e308`).
   - **Fix:** Tighten the comment to state `current distance=1e308 -> nextZoom=1e308`.
   - **If we skip it:** Comment-only noise; assertions are accurate.

3. **Self-referential expected expression in large-exponent wheel test** (`packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts:L413`, `L424`) — _`principle-test-behavior-not-implementation`_.
   - **What this is:** Tolerance checks for `1e-300 * 2^1100` and `1e300 * 2^-1100` compare against `Math.exp(Math.log(...) ± 1100 * Math.LN2)`, which mirrors `computeWheelZoom`'s fallback expression (`select-mode.ts:L1874`).
   - **Problem:** If both shared a formula error, the tight tolerance check alone would agree with itself; however, adjacent independent bracket assertions (`1e30..2e31` at `L411-412`, `7e-32..8e-32` at `L422-423`) still independently constrain the values.
   - **Fix:** Replace the repeated formula with precomputed independent constants (`1.298074214633707e+31` and `7.703719777548943e-32`).
   - **If we skip it:** Independent magnitude bounds already guard gross regressions.

### Arithmetic & Standards Audit Summary
- **IEEE-754 correctness verified against exact BigInt dyadic/rational oracles:**
  - `scaleByPowerOfTwo` / `normalizePositive`: `normalizePositive` maps every positive finite float64 (`5e-324`..`MAX_VALUE`) into `[2^-256, 2^256]`, keeping intermediate `(a * b) / c` strictly in `[2^-768, 2^768]` (no overflow, no subnormal bit loss). For any non-zero float64 result, `scaleByPowerOfTwo` executes `remaining < -1022` at most once (leaving `result >= 2^-768`, still normal), preventing subnormal double rounding; 0 bit-level mismatches across 79,800 `(mantissa, exp)` pairs.
  - `zoomAxisOffset`: 0 finiteness/NaN or scaled-tolerance errors across 1,352,000 extreme combinations (including subnormal diffs, subnormal zooms, `ratio < MIN_NORMAL_NUMBER`, spanning `start - current`, and `halfScaled` cancellation up to `|scaled| = 2 * MAX_VALUE`).
  - `computePinchZoom` + `measurePointDistance`: 0 issues across 2,448 extreme `(baseZoom, startDistance, currentDistance)` combinations spanning `scale: 1 | 4` and subnormals.
  - `computeWheelZoom`: 0 issues across extreme zooms (`5e-324`..`MAX_VALUE`) and exponents (`-Infinity`, `-1e308`..`+1e308`, `+Infinity`, `NaN`, `-0`); preserves clamping and `NaN` rejection semantics.
  - `applyPointDeltaAxis` & `screenToWorldAxis` & `midpointAxis`: 0 issues across all tested grids; `-0` properly normalized; opposite-sign overflow proofs hold.
  - `move-nodes-command.ts` (`computeWaypointAxisDelta` / `applyWaypointAxisDelta`): 0 non-boundary issues; `split` parts always share sign so opposite-sign `value + first` cannot overflow while true sum is finite (only expected 0.5-ULP rounding cliff at exact `±MAX_VALUE`).
- **Connected code checked:** `auto-pan.ts`, `grid-snap.ts`, `box-selection.ts`, `interaction-config.ts`, `interaction-runtime.ts`, `select-connection-helpers.ts`, `projection-capture.ts`, `packages/session-api/src/geometry.ts`, and `isBelowDragThreshold` / `isPlacementClick` (verified `Math.hypot` overflow to `Infinity` always yields `false` for `< finite threshold`).
- **Repo standards (`AGENTS.md`, `CONTEXT.md`, `docs/agents/principles.md`, `docs/agents/pr-evidence.md`):** Naming, formatting, linting, typing, domain terminology, boundary error semantics (ADR-0028), and privacy redlines all satisfied.

### Verification Commands & Observed Results (Read-Only, at Head `4bcb173922859fc4c9d006b5ceeddbe4afb431be`)
- `git rev-parse HEAD HEAD^ 'HEAD^{tree}'`, `git status --short`, `git diff --check 07bd7d7420e4a2e6554fc5ebebd5fddee1817285..HEAD`, `git diff --binary --full-index 07bd7d7420e4a2e6554fc5ebebd5fddee1817285..HEAD | shasum -a 256`: **PASS** (exact revision identity match, clean tree, 0 whitespace/conflict issues).
- `bun test packages/plugin-interaction/tests`: **PASS** (`542 pass`, `0 fail`, `5083 expect() calls` across 27 files).
- `bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json`: **PASS** (exit 0).
- `bunx oxlint packages/plugin-interaction/src/move-nodes-command.ts packages/plugin-interaction/src/select-mode.ts packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts`: **PASS** (0 warnings, 0 errors across 96 rules).
- `bunx prettier --check packages/plugin-interaction/src/move-nodes-command.ts packages/plugin-interaction/src/select-mode.ts packages/plugin-interaction/tests/extreme-coordinate-arithmetic.test.ts`: **PASS** (all matched files formatted).
- Independent adversarial `bun -e` BigInt exact-rational oracle & edge checks: **PASS** (`scaleByPowerOfTwo`: 0/79,800 mismatches; `zoomAxisOffset`: 0/1,352,000 finiteness/NaN or tolerance mismatches; `applyPointDeltaAxis`: 0 mismatches; `screenToWorldAxis`: 0 mismatches; `midpointAxis`: 0 mismatches; `computePinchZoom`: 0/2,448 mismatches; `computeWheelZoom`: 0 mismatches; `computeWaypointAxisDelta`/`applyWaypointAxisDelta`: 0 non-`±MAX_VALUE`-cliff mismatches; targeted `NaN`/`Infinity`/`-0`/`MAX_VALUE` boundary checks: 14/14 pass).
- **Not checked (read-only review scope):** Full monorepo `bun run check`, workspace builds, and browser suites.

### Risk Assessment
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework runtime implementation under packages/plugin-interaction/src/ (path floor: medium per pr-risk policy) across core interaction gestures (wheel zoom, touch pinch, pan, node drag, auto-pan) and moveNodesCommand waypoint translation using custom IEEE-754 exponent-normalized arithmetic. Public APIs, exports, and error boundaries remain compatible, with no permission, persistence, build, or policy changes.",
    "evidence": "Verified at head 4bcb173922859fc4c9d006b5ceeddbe4afb431be (tree ac9a530395e93fc57e2f6c2fb1658d2d11525dc1, patch sha256 b0c9c45268bf33763411ce88b1c72840fea637064f38fa3dcb643ce847e7331f): bun test packages/plugin-interaction/tests (542 pass, 0 fail across 27 files), bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json (exit 0), bunx oxlint (0 warnings, 0 errors), bunx prettier --check (clean), git diff --check (clean), plus independent BigInt exact-rational oracle fuzzing over >1.4M extreme-value combinations (0 defects found). Full monorepo check and browser suites were not run in this read-only review.",
    "rollback": "Revert commit 4bcb173922859fc4c9d006b5ceeddbe4afb431be cleanly via git revert; changes are strictly in-memory runtime arithmetic and unit tests with no persisted schema, migration, or irreversible state effects."
  }
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
