## Round 2 Independent Standards + Ponytail + PR Risk Review — Issue #405

**Verdict: `PASSED`**

### 1. Immutable Identity & Cleanliness Verification

Verified independently on branch `feat/issue-405` with a clean working tree (`git status --short --untracked-files=all` empty before and after all read-only checks):

- **Base SHA (merge-base)**: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (exact match)
- **Head SHA**: `3fc7ee046eb54f7de557c8ab47a3b3e299a53a46` (exact match)
- **Tree SHA**: `fa3ae5e69ec5c34085e20900eb0e8c37f0837354` (exact match)
- **Binary Patch SHA-256** (`git diff --binary --full-index 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD | shasum -a 256`): `d4074f9e46790dde931c4f65ce57c4b18cc6d1cf2e1bb5001814977229842934` (exact match)
- **Changed Files (14 total)**:
  - `packages/renderer-canvas2d/src/canvas2d-paint.ts` (M)
  - `packages/renderer-canvas2d/src/canvas2d-renderer.ts` (M)
  - `packages/renderer-canvas2d/src/hit-test.ts` (M)
  - `packages/renderer-canvas2d/src/input-normalization.ts` (M)
  - `packages/renderer-canvas2d/src/interaction-projection.ts` (M)
  - `packages/renderer-canvas2d/src/overlay-geometry.ts` (M)
  - `packages/renderer-canvas2d/src/renderer-state.ts` (M)
  - `packages/renderer-canvas2d/tests/overflow-wheel-and-validation.test.ts` (A)
  - `packages/renderer-svg/src/hit-test.ts` (M)
  - `packages/renderer-svg/src/input-normalization.ts` (M)
  - `packages/renderer-svg/src/interaction-projection.ts` (M)
  - `packages/renderer-svg/src/overlay-geometry.ts` (M)
  - `packages/renderer-svg/src/renderer-state.ts` (M)
  - `packages/renderer-svg/tests/overlay-wheel-and-validation.test.ts` (A)

---

### 2. Ponytail + Standards Review

**What this change does:** Fixes five math-overflow, cross-realm, and input-validation defects across `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg`: clamps Canvas2D HiDPI backing dimensions to safe 32-bit positive integers and clears in backing pixels on both normal paint and initial-paint failure rollback; bounds Canvas2D viewport transforms and inverse-zoom stroke/dash values against `Infinity`/`NaN`; replaces clamped-rect overlay visibility checks with overflow- and absorption-safe axis projection comparisons in both renderers; resolves `WheelEvent` delta-mode constants from `target.ownerDocument?.defaultView?.WheelEvent` with W3C fallback constants; and rejects arrays in `isRecord` across `hit-test.ts`, `renderer-state.ts`, and `interaction-projection.ts` in both packages.

**Looks good. Ship.**

#### Round 1 Must-Fix Verification

1. **Overlay visibility math (`packages/renderer-canvas2d/src/overlay-geometry.ts:L343-394`, `packages/renderer-svg/src/overlay-geometry.ts:L317-368`) — Verified resolved & sound:**
   - Byte-for-byte identical implementation confirmed across both packages (`diff -u` on lines 343–394 vs. lines 317–368 returned zero differences).
   - `compareSumToTarget`:
     - Handles `left + right` overflow via `(left / 2 + right / 2)` vs. `target / 2` (exact sign for all finite inputs).
     - Exploits monotonic IEEE-754 rounding when `sum !== target`.
     - Uses FastTwoSum (`Math.abs(left) >= Math.abs(right) ? right - (sum - left) : left - (sum - right)`) when `sum === target` to recover the exact rounding residual without underflow loss under IEEE-754 gradual underflow.
     - Independently stress-tested against arbitrary-precision `BigInt` dyadic rational arithmetic across 42,875 combinations covering subnormals (`Number.MIN_VALUE`), `800 ± 2^-43`, `2^969..2^971`, `±2^1023`, and `±Number.MAX_VALUE`: **0 mismatches**.
   - `compareProjectedPoint`:
     - Exact `offset === target` fast path returns `compareNumbers(coord, 0)` (since `zoom > 0`), preventing float64 absorption (`800 + 1e-14 === 800`) and subnormal product underflow (`-0.1 * Number.MIN_VALUE === -0`) at screen boundaries.
     - When `offset !== target` and `coord * zoom` underflows to `0`, `|coord * zoom| <= 2^-1075 < 2^-1074 <= |target - offset|`, so `compareSumToTarget(0, offset, target)` is mathematically exact.
     - Overflow path halves the larger magnitude operand (`Math.abs(coord) >= zoom ? (coord / 2) * zoom : coord * (zoom / 2)`), handles double overflow via `coord < 0 ? -1 : 1`, compares against `target / 2`, and preserves strict `< target` via `if (cmp === 0 && halfTarget === 0 && target > 0) return -1` when `target` is a subnormal whose half underflows to `0`.
   - `isIntervalVisibleOnAxis`:
     - Checks `compareProjectedPoint(worldStart, zoom, offset, screenExtent) > 0` first.
     - When `worldStart + worldExtent` overflows (`+Infinity`, since `worldExtent >= 0`), `halfEnd = worldStart / 2 + worldExtent / 2 >= 2^1023`, so `halfScaled = halfEnd * zoom >= 2^-51` never underflows; returns `true` when `!Number.isFinite(halfScaled) || offset >= 0`, and otherwise `halfScaled + offset / 2 >= 0` (exact sign for opposite-sign float64 values because `|offset|` in the competitive range is far above subnormals so `offset / 2` is exact, and `fl(a - b) >= 0 <=> a >= b`).
   - BigInt stress-testing of `compareProjectedPoint` (42,336 combinations) and `isIntervalVisibleOnAxis` (75,264 combinations) showed zero overflow/absorption sign bugs; the only discrepancies against infinite-precision rational math were irreducible 0.5-ULP single-operation rounding ties of `coord * zoom` or `worldStart + worldExtent` (consistent with `screenRect` float64 precision).

2. **Initial-paint failure rollback & dead-field cleanup (`packages/renderer-canvas2d/src/canvas2d-renderer.ts:L291-300, L396-418`, `packages/renderer-canvas2d/src/canvas2d-paint.ts:L75-95`) — Verified resolved & lean:**
   - `paintCandidateWithRollback` now resets to identity and clears in backing pixels (`activeCtx.setTransform(1, 0, 0, 1, 0, 0); activeCtx.clearRect(0, 0, surface.backingSize.width, surface.backingSize.height);`), matching `paintCanvas2dScene` and avoiding both extreme-DPR `setTransform` overflow and tiny-DPR partial clears.
   - `canvasCssSize` is completely removed from `Canvas2dSurfaceMetrics` and `syncSurfaceMetrics` (verified 0 remaining references across both renderer packages).

#### Remaining Issue #405 Changes & Standards Checks

- **HiDPI backing clamping (`packages/renderer-canvas2d/src/canvas2d-renderer.ts:L264-265, L1706-1712`)**: `computeBackingDimension` clamps `cssSize * dpr` to `[1, 0x7fffffff]`, returning `0x7fffffff` on non-finite overflow. Prevents WebIDL `unsigned long` wrap to `0` and eliminates perpetual `canvas.width !== backingWidth` reset/repaint loops while keeping positive finite backing dimensions at tiny DPR (`1e-10` -> `1`).
- **Canvas2D CTM & inverse-zoom stroke/dash guards (`packages/renderer-canvas2d/src/canvas2d-paint.ts:L99-102, L144, L537, L546-547, L655-680`)**:
  - `composeFinitePositiveProduct(dpr, effectiveViewport.zoom)` preserves exact `dpr * zoom` in normal ranges, clamps overflow to `Number.MAX_VALUE`, and guards underflow to `Number.MIN_VALUE` (preventing singular zero-scale CTM).
  - `composeFiniteScaledSum(offset, viewportOffset, dpr)` matches the prior matrix composition `(offset + viewportOffset) * dpr`, avoids transient sum overflow when `dpr < 1` via half-scaling, normalizes `-0` to `0`, and clamps overflow to `±Number.MAX_VALUE`.
  - `finiteInverseScale(cssPixels, zoom)` guards all 5 inverse-zoom stroke/dash sites (`0.75 / zoom`, `1.5 / zoom`, `2 / zoom`, `[6 / zoom, 4 / zoom]`); for all `cssPixels >= 0.75` and finite positive `zoom <= Number.MAX_VALUE`, the quotient is strictly positive (`>= 4.17e-309`) and finite (overflow clamped to `Number.MAX_VALUE`).
  - Audited all `setTransform`, `clearRect`, `ctx.translate`, `ctx.scale`, `lineWidth`, `setLineDash`, `/ zoom`, and `dpr` sites in `packages/renderer-canvas2d/src`: no unguarded overflow sites remain.
- **Cross-realm `WheelEvent` (`packages/renderer-canvas2d/src/input-normalization.ts:L101-119`, `packages/renderer-svg/src/input-normalization.ts:L101-119`)**: Identical resolution via `target.ownerDocument?.defaultView?.WheelEvent` with W3C fallback constants `1` (`DOM_DELTA_LINE`) and `2` (`DOM_DELTA_PAGE`). Zero remaining bare global DOM constructor references in `input-normalization.ts`.
- **Array rejection in `isRecord` (6 files across both packages)**: `hit-test.ts`, `renderer-state.ts`, and `interaction-projection.ts` in both packages reject arrays (`!Array.isArray(value)`), and redundant `|| Array.isArray(...)` checks at call sites in `renderer-state.ts` and `interaction-projection.ts` were cleanly removed. Verified every `isRecord` call site expects a plain record (array fields continue to use `Array.isArray`).
- **ADR & Principle Alignment**:
  - Respects ADR-0120 and ADR-0098: zero new dependencies, `@nodebraid/renderer-api` and `@nodebraid/core` untouched, strict provider ownership preserved.
  - `principle-fix-root-causes`, `principle-boundary-discipline`, `principle-laziness-protocol`: each guard is placed at the owning validation or projection boundary with minimal footprint; symmetric helpers stay local to each renderer package rather than introducing unnecessary cross-package abstractions.
  - `principle-test-behavior-not-implementation`: new regression tests in `packages/renderer-canvas2d/tests/overflow-wheel-and-validation.test.ts` (6 tests) and `packages/renderer-svg/tests/overlay-wheel-and-validation.test.ts` (3 tests) assert observable contracts across all 5 defect areas plus both Round 1 fix boundaries (initial-paint rollback clear at `dpr = 1e308` and `1e-10`; float64 absorption & subnormal underflow cases including `800 - 2^-43`, `1e-14`, `1e290 * 1e-307`, and `Number.MIN_VALUE` zoom).
- **Expected Load**: Assumed interactive desktop/web graph rendering (60fps pan/zoom/drag, up to thousands of nodes/edges per ADR-0120). All added guards are O(1) scalar arithmetic with zero allocations in the paint or visibility hot paths.

#### Checks Run (Read-Only at Head `3fc7ee046eb54f7de557c8ab47a3b3e299a53a46`)

- `bun test packages/renderer-canvas2d/tests` — **16 pass, 0 fail** (396 expect calls across 5 files)
- `bun test packages/renderer-svg/tests` — **32 pass, 0 fail** (466 expect calls across 7 files)
- `bun run --cwd packages/renderer-canvas2d typecheck:self` (`tsgo --noEmit -p tsconfig.json`) — **passed**
- `bun run --cwd packages/renderer-svg typecheck:self` (`tsgo --noEmit -p tsconfig.json`) — **passed**
- `bunx oxlint packages/renderer-canvas2d packages/renderer-svg` — **0 warnings, 0 errors** (74 files)
- `bunx prettier --check packages/renderer-canvas2d packages/renderer-svg` — **all matched files formatted**
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD && git diff --check` — **clean**
- In-memory `BigInt` exact-rational float64 stress test of `compareSumToTarget`, `compareProjectedPoint`, and `isIntervalVisibleOnAxis` — **0 mismatches in `compareSumToTarget` (42,875 cases); no overflow or absorption sign defects**.

**Not checked:** Full `bun run check`, workspace `build`, and real Chromium browser suites (`test:browser`, `example:test`) were intentionally not run in this read-only review pass and remain owned by `agents:run verify` / CI.

---

### 3. Independent PR Risk Classification (`pr-risk`)

```json
{
  "level": "medium",
  "rationale": "Modifies public renderer implementation under packages/renderer-canvas2d/src and packages/renderer-svg/src (minimum path floor: medium), hardening HiDPI backing allocation, Canvas2D transform/stroke arithmetic, overlay visibility projection, cross-realm WheelEvent normalization, and runtime array-as-record rejection. No public API signatures, permissions, build/workflow policies, or dependencies change, and no breaking behavior is introduced for valid callers.",
  "evidence": "Verified exact base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 3fc7ee046eb54f7de557c8ab47a3b3e299a53a46, tree fa3ae5e69ec5c34085e20900eb0e8c37f0837354, binary patch SHA-256 d4074f9e46790dde931c4f65ce57c4b18cc6d1cf2e1bb5001814977229842934 across 14 files in packages/renderer-canvas2d and packages/renderer-svg. Passed read-only checks at head: bun test packages/renderer-canvas2d/tests (16/16), bun test packages/renderer-svg/tests (32/32), typecheck:self in both packages, oxlint (0 warnings/0 errors), prettier --check, git diff --check, and exact BigInt float64 stress testing of compareSumToTarget/compareProjectedPoint/isIntervalVisibleOnAxis; full bun run check and real-browser suites remain to be confirmed by agents:run verify and CI.",
  "rollback": "Revert commit 3fc7ee046eb54f7de557c8ab47a3b3e299a53a46 via a single git revert on main; the change is purely stateless runtime math/validation logic with no schema, persistence, dependency, or configuration migrations and no irreversible side effects."
}
```