## Standards Review (Round 1) — Issue #362

**Verdict:** `passed`

### Verified Revision Identity
- **Branch:** `feat/issue-362`
- **Worktree:** clean (`git status --short` empty; `git diff --check HEAD^ HEAD` clean)
- **Base (`HEAD^`):** `65c68669ac63fb213c387b4c2b99f540fc5883c4`
- **Head:** `e0277e3d73269d106727a21f74a13c5ff936350e`
- **Tree:** `59bc815f958fe29f0b4f8e2bcf0a31c809188828`
- **Canonical binary `patchDigest`:** `47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c` (matched)
- **Changed files:**
  - `packages/plugin-interaction/src/box-selection.ts`
  - `packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts`

### What This Change Does
Replaces float64 Liang-Barsky and direct `x + width` / `position + size / 2` arithmetic in `packages/plugin-interaction/src/box-selection.ts` with deferred `ExactCoord` (`base + offset * 2^offsetShift`), a sound float64 fast-path filter, exact IEEE-754 BigInt dyadic fallback, and 2D SAT closed segment-vs-rectangle intersection, with 9 extreme-coordinate regression scenarios through the public Renderer Input seam.

### Audit Summary
- **Fast float64 filter soundness (`isFastMagnitude`, `isFastCoord`, `coordScale`, `compareCoord`, `orient2dSign`):** Verified mathematically. Restricting non-zero `base`/`offset` to `[1e-100, 1e100]` prevents both overflow (max `det` / `scaleX * scaleY` ≤ `3.6e201`) and subnormal underflow (every fast `coord.value` is a multiple of `2^-386`, so non-zero products are ≥ `2^-772 >> 2^-1022`). Worst-case rounding error is bounded by `~(2u + u^2)(S_L + S_R) ≈ 2.22e-16 (S_L + S_R)` in `compareCoord` (vs `1e-12` filter, ~4500x margin) and `~(12u + O(u^2)) S_X S_Y ≈ 1.33e-15 S_X S_Y` in `orient2dSign` (vs `1e-12` filter, >700x margin). Every read of `coord.value` (which may overflow to `Infinity` for extreme `sumCoord`) is strictly guarded by `isFastCoord`.
- **Exact BigInt dyadic fallback (`numberToDyadic`, `addDyadic`, `subDyadic`, `coordToDyadic`):** Exact IEEE-754 binary64 decoding across `±0`, normal (`rawExp - 1075`), and subnormal (`-1074`) values; shared `Float64Array`/`BigUint64Array` view pair preserves native bit order on both endiannesses and is purely synchronous/non-reentrant with no observable side effects (`"sideEffects": false`, ES2022 target). Zero-mantissa short-circuits in `addDyadic` keep worst-case BigInt shifts bounded (~8.3k bits even for `Number.MAX_VALUE` + `Number.MIN_VALUE`).
- **2D SAT & predicates (`segmentIntersectsRect`, `nodeCenter`, `boundsIntersect`, `boundsContain`, `pointInRect`):** Exact for closed segments and closed rectangles across normal, extreme (`±1e308`, `±Number.MAX_VALUE`), overflowing `nodeCenter`/`nodeBounds`, precision-absorbing sums (`1e20 + 1`), subnormals (`Number.MIN_VALUE`), zero-width/zero-height rects, and degenerate/axis-aligned/self-loop segments.
- **Boundaries, callers & performance:** `computeBoxSelection` remains package-internal (sole caller: `packages/plugin-interaction/src/select-mode.ts` on `pointer.up`), preserving Kernel (`packages/kernel/src/graph-validation.ts`) and `createWorldRect` (`packages/session-api/src/geometry.ts`) finite/non-negative boundary ownership (ADR-0122, `principle-boundary-discipline`). Normal coordinates stay in the zero-BigInt fast path (~9.2ms for 5,000 nodes + 10,000 edges in read-only benchmark).

### Findings
- **Hard violations / Must fix:** None.
- **Non-blocking observations (judgement calls):**
  1. **Untested fallback sub-branches (`packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts:L732-L955`):** The 9 scenarios thoroughly cover extreme overflow (`±1e308`), overflowing `nodeCenter`/`nodeBounds`, and `1e-20` underflow, but no test explicitly hits `numberToDyadic`'s subnormal branch (`rawExp === 0`, e.g., `Number.MIN_VALUE`) or fast-range catastrophic cancellation (`isFastCoord` true with `|det| <= bound`). Both were verified mathematically and against an independent BigInt rational oracle (4,093 cases, 0 mismatches).
  2. **Minor comment clarity (`packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts:L923`):** Comment `#3` mentions `eWideHoriz (y in [5, 205])`, though at `x in [8e307, 9e307]` `eWideHoriz` is at `y ≈ 133.6..140.7` and is rightly excluded in `#3` (tested in `#7`).
  3. **Minor transient spread (`packages/plugin-interaction/src/box-selection.ts:L31`):** `createRectBounds({ ...node.position, ...node.size })` allocates a short-lived spread object per sized node; negligible on `pointer.up`.

### Observed Checks & Limits
- `bun test packages/plugin-interaction/tests/` — **passed** (537 pass, 0 fail, 5004 assertions across 26 files).
- `bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json` — **passed** (0 errors).
- `bunx oxlint packages/plugin-interaction/src/box-selection.ts packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts` — **passed** (0 warnings, 0 errors).
- `bunx prettier --check packages/plugin-interaction/src/box-selection.ts packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts` — **passed**.
- `git diff --check HEAD^ HEAD` — **passed** (clean).
- Read-only in-memory adversarial oracle check (`bun -e`): 4,016 targeted/random tricky cases (`±MAX_VALUE`, `±MIN_VALUE`, `±1e100`, `±1e-100`, `1e15±1`, `1e20+1`, `-0`, zero-size rects, overflowing centers) + 77 near-collinear fast-filter boundary cases — **0 mismatches** vs independent big-endian `DataView` exact rational oracle; 5,000 nodes + 10,000 edges in 9.17ms.
- **Not checked (limits):** Full repository `bun run check`, workspace declaration builds, browser suites (`test:browser`), and cross-package consumers outside `packages/plugin-interaction/tests/`.

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/plugin-interaction/src/box-selection.ts (which carries a medium path floor) by introducing an IEEE-754 bit-decoding BigInt dyadic fallback, float64 error-bound filters, and 2D SAT intersection for node/edge box selection. Public APIs, contracts, lifecycle ownership, and sensitive boundaries are unchanged, and mathematical/test verification is strong, warranting focused human review of the geometric predicate implementation.",
  "evidence": "Verified commit e0277e3d73269d106727a21f74a13c5ff936350e (base 65c68669ac63fb213c387b4c2b99f540fc5883c4, tree 59bc815f958fe29f0b4f8e2bcf0a31c809188828, patchDigest 47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c) touching packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts; audited caller packages/plugin-interaction/src/select-mode.ts and boundary owners packages/session-api/src/geometry.ts and packages/kernel/src/graph-validation.ts; passed bun test packages/plugin-interaction/tests/ (537 pass), tsgo --noEmit, oxlint, prettier --check, git diff --check, and 4,093 independent exact-oracle fuzz cases (0 mismatches).",
  "rollback": "Revert commit e0277e3d73269d106727a21f74a13c5ff936350e cleanly restores prior packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts with no persisted state, schema, or public contract side effects."
}
```