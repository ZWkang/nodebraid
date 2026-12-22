**What this change does:** Clamps Canvas 2D HiDPI backing dimensions (`[1, 0x7fffffff]`), guards extreme viewport CTM/stroke/dash values and initial-paint rollback clears against overflow, fixes overlay visibility math under tiny zoom/extreme extents in both Canvas 2D and SVG renderers, avoids bare global `WheelEvent` in cross-realm input normalization, and rejects arrays in `isRecord` validators.

**Hard violations / bugs / conflict-resolution defects:** None.
- Verified `canvas2d-paint.ts` and `canvas2d-renderer.ts` merge resolution (`8193c08`): PR #409's `shouldAbortPaint` checks and `needsRepaint` handling remain intact alongside PR #410's `backingSize` metric, `computeBackingDimension`, finite CTM/inverse-scale helpers, and backing-pixel rollback clear.
- Checked IEEE 754 edge cases across all arithmetic helpers.

**Judgement calls (non-blocking):**
1. Mirrored visibility math / wheel-constant / `isRecord` helpers across peer packages `renderer-canvas2d` and `renderer-svg` are acceptable because the two renderers are independent peers.

**Verdict:** Ship.