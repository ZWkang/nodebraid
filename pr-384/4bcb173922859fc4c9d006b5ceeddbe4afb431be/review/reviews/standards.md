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