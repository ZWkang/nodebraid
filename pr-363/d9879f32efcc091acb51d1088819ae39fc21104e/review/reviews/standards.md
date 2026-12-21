## Standards Code Review (Round 1) — Issue #361

**Verdict:** `passed`

### 1. Verified Revision Identity
- **Branch:** `feat/issue-361`
- **Base (`origin/main` / `HEAD~1`):** `1e75fee0d1a5d3872f1dbce39e3bbc1498945ff3` (note: local `main` ref in worktree is older at `a2ee12a62ebc1f580f2f7801704de912a2c9e7a9`; comparison against `1e75fee0d1a5d3872f1dbce39e3bbc1498945ff3` matches)
- **Head:** `d9879f32efcc091acb51d1088819ae39fc21104e`
- **Tree:** `0b4cd234cb6ce78a903060cbc6f685ac672f9c16`
- **Binary patch digest (`git diff --binary --full-index 1e75fee0d1a5d3872f1dbce39e3bbc1498945ff3..HEAD`):** `3dcba357610e8ecd0f49fd6639cba207044c557f1e064d3290bfc081974bc44c`
- **Working tree:** clean (`git status --short` empty; `git diff --check` clean)
- **Changed files (3):**
  - `packages/renderer-svg/src/svg-background.ts`
  - `packages/renderer-svg/src/edge-geometry.ts`
  - `packages/renderer-svg/tests/decorations-background-edge-style.test.ts`

### 2. What This Change Does & Code Audit
Hardens two `@internal` numerical helpers in `@nodebraid/renderer-svg` against IEEE-754 overflow and subnormal underflow/rounding distortion without changing public exports (`packages/renderer-svg/src/index.ts`), error contracts, or ADR-0123 semantics:

- **`computeAdaptiveBackgroundStep` (`packages/renderer-svg/src/svg-background.ts:L21-62`):**
  - Replaces `minScreenGap / (gap * zoom)` + `2 ** exponent` with log-space exponent estimation (`Math.log2(minScreenGap) - Math.log2(gap) - Math.log2(zoom)`) and chunked scaling (`chunk = Math.min(remaining, 1023)`), handling subnormal `gap`/`zoom` and `remaining > 1023` in at most 4 iterations.
  - Saturation branch (`else`, lines 42–52) is only entered when `step >= 2` (so `maxStepExp = Math.max(0, 1023 - Math.floor(Math.log2(step)))` stays in `[0, 1022]`), reaching the largest finite power-of-2 multiple of `gap` in O(1) before the 0–1 step `while (Number.isFinite(step * 2))` finish.
  - Post-loop halving/doubling refinement (lines 55–60) corrects any `Math.log2` rounding against exact `step * zoom >= minScreenGap` while preserving exact power-of-2 multiples of `gap` (including subnormal `gap`).
  - Guards `!Number.isFinite(minScreenGap) || minScreenGap <= 0` alongside `gap`/`zoom` so `Infinity` returns `gap` instead of saturating.
  - **Caller (`updateBackgroundLayer`, `packages/renderer-svg/src/svg-background.ts:L121-159`):** `half = step / 2` and `worldSize = Math.min(config.size / zoom, half)` stay finite even when `step` saturates and `config.size / zoom` overflows `Infinity`; coverage rect coordinates pass through `clampFiniteCoordinate`. Public `SvgRendererConfig.background` validation remains owned at `normalizeBackgroundConfig` (`packages/renderer-svg/src/svg-config.ts`).

- **`computeStartArrow` (`packages/renderer-svg/src/edge-geometry.ts:L480-555`):**
  - Extracts `tryVector(dx, dy)` scaling by `Math.max(Math.abs(dx), Math.abs(dy))` before `Math.hypot(nx, ny)`, eliminating both `Infinity` overflow on large coordinates (`~1.5e308`) and subnormal rounding distortion (`Math.hypot(Number.MIN_VALUE, Number.MIN_VALUE)` previously rounded to `Number.MIN_VALUE`, yielding a `sqrt(2)`-length direction vector).
  - `tryDirection(from, to)` half-scales **both** `dx` and `dy` together (`from.x / 2 - to.x / 2`, `from.y / 2 - to.y / 2`) whenever either raw difference is non-finite, preserving exact direction for symmetric and asymmetric spanning segments across `[-Number.MAX_VALUE, Number.MAX_VALUE]`.
  - Preserves cubic tangent fallback order (`control1` -> `control2` -> `end`) and routes `-sourceNormal` fallback through `tryVector` (normalizing non-unit/extreme normals before falling back to `(-1, 0)`).
  - **Callers (`createEdgeGeometry`, `createEdgeGeometryForEdge`, `packages/renderer-svg/src/svg-projection.ts`):** `createEdgeGeometry` still maps `null` to `RendererError(errorCode, ..., { issue: 'NON_FINITE_EDGE_GEOMETRY' })` and folds `startArrow` into `bounds` and `distanceToEdge`. (Out-of-scope note: `computeRouteArrow` in `packages/edge-routing/src/geometry.ts:L52-98` still uses unscaled `Math.hypot(dx, dy)` for end arrows; intentionally untouched here per `principle-fix-root-causes` scope discipline.)

### 3. Findings
- **Hard violations / Must fix:** None. Conforms to `AGENTS.md`, `CONTEXT.md`, ADR-0123, `ponytail-review`, and Fowler smell baseline (no duplication, dead code, speculative generality, or boundary confusion).
- **Judgement calls / Nice to have (non-blocking):**
  1. **Non-discriminating test for the new `minScreenGap` finiteness guard (`packages/renderer-svg/tests/decorations-background-edge-style.test.ts:L108-110`):**
     - **What this is:** Tests the newly added `!Number.isFinite(minScreenGap) || minScreenGap <= 0` guard using `Number.NaN` and `0`.
     - **Problem:** Even if the new `minScreenGap` guard were deleted, `Number.NaN` and `0` would still return `20` (for `0`, `gap * zoom >= 0` returns early; for `NaN`, `Math.max(0, Math.floor(NaN))` is `NaN` so all loops skip). Only `Number.POSITIVE_INFINITY` distinguishes the guard (without it, `computeAdaptiveBackgroundStep(20, 0.1, Number.POSITIVE_INFINITY)` saturates to `20 * 2 ** 1019` instead of `20`).
     - **Fix:** Add `expect(computeAdaptiveBackgroundStep(20, 0.1, Number.POSITIVE_INFINITY)).toBe(20);`.
     - **If we skip it:** Low impact because `normalizeBackgroundConfig` already rejects non-finite/non-positive `minScreenGap` at the public config boundary; only direct internal callers could pass `Infinity`.
  2. **Untested secondary sub-branches in `computeStartArrow` (`packages/renderer-svg/tests/decorations-background-edge-style.test.ts:L279-317`):**
     - **What this is:** Core overflow (`largeDiagonal`, `spanningDiagonal`) and subnormal (`subnormalDiagonal`) cases are strongly discriminating, but asymmetric single-axis spanning overflow (e.g. `start: {-1e308, 0}, end: {1e308, 1e308}`) and extreme/unnormalized `-sourceNormal` fallback are not explicitly asserted.
     - **If we skip it:** Low impact because `createEdgeGeometry` always supplies unit `sideNormal(side)` and the half-scaling branch visibly scales both axes together.

### 4. Observed Read-Only Checks & Verification Limits
Executed against `d9879f32efcc091acb51d1088819ae39fc21104e` (worktree left unmodified):
- `bun test packages/renderer-svg/tests/` — **PASS** (24 pass, 0 fail, 243 `expect()` calls across 4 files).
- `bunx oxlint packages/renderer-svg/src/svg-background.ts packages/renderer-svg/src/edge-geometry.ts packages/renderer-svg/tests/decorations-background-edge-style.test.ts` — **PASS** (0 warnings, 0 errors, 96 rules).
- `bunx prettier --check packages/renderer-svg/src/svg-background.ts packages/renderer-svg/src/edge-geometry.ts packages/renderer-svg/tests/decorations-background-edge-style.test.ts` — **PASS**.
- `git diff --check 1e75fee0d1a5d3872f1dbce39e3bbc1498945ff3..HEAD` — **PASS** (no whitespace/conflict markers).
- `bunx tsgo --noEmit -p packages/renderer-svg/tsconfig.build.json` — **PASS** (0 errors on `src/`).
- Read-only `bun -e` adversarial numerical probe: 5,832 extreme `(gap, zoom, minScreenGap)` combinations (0 invariant failures across finiteness, minimality, saturation, and exact power-of-2 multiple checks) plus 8 `computeStartArrow` edge cases (asymmetric overflow, `MAX_VALUE` spanning, subnormal cubic `control2`/spanning `end` fallbacks, huge/subnormal/zero `sourceNormal` fallbacks — all passed).
- **Not run (read-only reviewer limits):** Full `bun run check`, `bun run --filter '@nodebraid/renderer-svg' test:browser`, and full `packages/renderer-svg/tsconfig.json` typecheck (devDependency `plugin-*` `dist/` outputs required by `browser-tests/` are not built in this worktree).

### 5. Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/renderer-svg/src/ (path floor: medium), changing runtime floating-point behavior for SVG background adaptive grid stepping and start-arrow tangent calculation under extreme/subnormal inputs while keeping public exports, error codes, and normal-range geometry compatible.",
  "evidence": "Verified exact diff on packages/renderer-svg/src/svg-background.ts, packages/renderer-svg/src/edge-geometry.ts, and packages/renderer-svg/tests/decorations-background-edge-style.test.ts plus callers updateBackgroundLayer and createEdgeGeometry. Passed read-only bun test packages/renderer-svg/tests/ (24/24), oxlint (0 issues), prettier --check, git diff --check, tsgo --noEmit -p packages/renderer-svg/tsconfig.build.json, and a 5,832-case numerical invariant probe. Full bun run check and browser suites remain for managed verification.",
  "rollback": "Revert commit d9879f32efcc091acb51d1088819ae39fc21104e on the three files in packages/renderer-svg; purely stateless computation with no persisted state, schema, dependency, or breaking API changes."
}
```