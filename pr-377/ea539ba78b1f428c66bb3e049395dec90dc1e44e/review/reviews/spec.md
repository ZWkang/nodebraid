## Independent Spec Review (Round 2) — Issue #370

### 1. Verdict

**PASSED**

No missing requirements, no incorrect implementations, and no scope creep. Round 1's blocking fast-path absorption finding is fully resolved across all `<= 1e5` cases, and the dyadic fallback matches an independent exact rational BigInt oracle to 0 ULP across all tested extreme IEEE-754 float64 boundaries.

---

### 2. Verified Revision Identity

Verified in the clean reviewed worktree (all digests match expected values):

- **base**: `597eb290b24e776db71e92463fc0dc65f1c4b496` (matches `git merge-base`)
- **parent**: `597eb290b24e776db71e92463fc0dc65f1c4b496`
- **head**: `ea539ba78b1f428c66bb3e049395dec90dc1e44e`
- **tree**: `982d85887c0428cee3ea3a69389850187fab7857`
- **patch (SHA-256 of `git diff --binary <base>..HEAD`)**: `d8ca31de93ce4686ad23c7dd736c92e4b6b1b61737b95b7e618d1bea20515a81`
- **working tree**: clean (`git status --short` empty; `git diff --check` clean)
- **changed files**: `packages/edge-routing/src/geometry.ts`, `packages/edge-routing/tests/index.test.ts` (2 files, +296 / -20 lines)

---

### 3. Criterion-by-Criterion Compliance Checklist

| Criterion / Check | Status | Verification Summary |
| --- | --- | --- |
| **AC 1**: Replace absorption-prone float64 projection in `distanceToSegment` (`packages/edge-routing/src/geometry.ts`) with overflow- and absorption-safe implementation accurate across all finite IEEE-754 float64 inputs | **PASS** | `distanceToSegment` uses a guarded float64 fast path (`maxCoord <= 1e5`, `squaredLength >= 1e-12`, and `distance >= maxCoord * 1e-3 && distance > 0`) and falls back to `exactDistanceToSegment` (exact IEEE-754 bit-unpacking to `Dyadic`, exact BigInt dot/cross products, 80-bit `dyadicNorm` + 160-bit `detScaled` quotient, round-to-nearest-even `roundBigIntToNumber`). |
| **Round 1 Blocking Finding**: Fast-path absorption & asymmetry across `<= 1e5` cases | **PASS** | Guard `distance >= maxCoord * 1e-3 && distance > 0` routes all small-distance, collinear, and endpoint-adjacent cases within `<= 1e5` to `exactDistanceToSegment`. Verified exact results and `fwd === rev` symmetry on: `(-1e5,-1e5)->(1e5,1e5)` at `(1e-12,-1e-12)` (`1.414213562373095e-12`), `(-1e5,-1e5)->(0,0)` at `(1e-12,1e-12)` (`1.414213562373095e-12`), `(-5e4,-1e5)->(0,0)` at `(-5e-11,-1e-10)` (`0`), and `(0,0)<->(1e-6,1e-6)` at `(1e-23,-1e-23)` (`1.414213562373095e-23`, identical forward/reverse). Across 1,500 adversarial `<= 1e5` cases (including `distance ≈ maxCoord * 1e-3` threshold and `L = 1e-6` tiny segments at `1e5`), worst relative error vs. exact rational oracle is `3.23e-13` (0 failures). |
| **Boundary Exactness**: `Number.MAX_VALUE`, subnormals, zero-length, non-finite inputs | **PASS** | Verified exact `Number.MAX_VALUE` on `(-1e307,-MAX)->(1e308,-MAX)` at `(-1e16,0)` and `(0, 2**969)`, exact `Infinity` at `(0, 2**970)` (round-to-nearest-even overflow tie), exact `Number.MAX_VALUE` even when segment delta exceeds 80 bits (`(-1e250,-MAX)->(1e308,-MAX)` at `(0,0)`). Verified subnormals (`1e-320`, `Number.MIN_VALUE`, subnormal-to-normal `2^-1022`, mixed `MAX_VALUE`/`MIN_VALUE`), zero-length segments (`0`, `-0`, `1e5`, `1e200`, `MAX_VALUE`), and `NaN`/`±Infinity` across all 6 coordinates returning `Infinity`. Across 1,500 extreme-range adversarial cases (`2^-1074` to `2^1023`), `maxExactUlp = 0`. |
| **AC 2**: Preserve exact normal-range behavior, zero-length/degenerate handling, and public contracts of `distanceToEdgeRoute` | **PASS** | Public exports (`packages/edge-routing/src/index.ts`, `contracts.ts`) and `distanceToEdgeRoute` single-read snapshot semantics are untouched. All 14 pre-existing `@nodebraid/edge-routing` tests pass alongside the new test. `orthogonal` routes and `distanceToTriangle` edge fallbacks automatically benefit via `distanceToSegment`. |
| **AC 3**: Add regression tests in `packages/edge-routing/tests/index.test.ts` covering spanning diagonals, endpoint-anchored extreme diagonals (on/off-segment), large-offset segments, and subnormal/degenerate segments | **PASS** | Lines 1049–1171 add comprehensive regression coverage for Issue #370 reproductions (`(-4e307,-8e307)->(4e307,8e307)` and `(-1e308,-1e308)->(0,0)` on-segment, off-segment, past-endpoint), large-offset (`1e12`) and `1e16` spanning diagonals, all four Round 1 `<= 1e5` fast-path/symmetry cases, subnormal (`2e-320`), zero-length (`1e200`), non-finite (`NaN`), and `Number.MAX_VALUE` boundary cases. |
| **AC 4**: Full `bun run check` passes | **PENDING (outside read-only reviewer scope)** | Not executed by this read-only reviewer (would write build artifacts); delegated to `agents:run verify` and CI. Read-only package unit tests and `--noEmit` typecheck pass on the exact reviewed head. |
| **Scope Creep Check** | **PASS** | Diff is strictly confined to `distanceToSegment` (+ private dyadic helpers) in `packages/edge-routing/src/geometry.ts` and its regression test in `packages/edge-routing/tests/index.test.ts`. |

---

### 4. Blocking Findings and Non-Blocking Notes

- **Blocking findings**: None.
- **Non-blocking notes**:
  1. For `maxCoord <= 1e5` cases that satisfy `distance >= maxCoord * 1e-3 && distance > 0` (taking the float64 fast path), endpoint reversal (`start <-> end`) can differ by up to `~1e-13` relative (e.g. `8.4e-14` at `scale = 1e-3, ratio = 1e-3`), and distance error relative to exact math is bounded by `~3.2e-13` (well above hit-test precision requirements and faithful to a guarded float64 fast path).
  2. Non-finite inputs (`NaN`, `±Infinity`) in `distanceToSegment` now consistently return `Number.POSITIVE_INFINITY` (matching `distanceToCubic`), whereas the prior implementation could return `NaN` for `NaN` coordinates. This is safer for `Math.min` aggregation in `distanceToEdgeRoute` and tested directly.
  3. Full `bun run check` (AC 4) remains to be verified by `agents:run verify` (including downstream consumers `@nodebraid/core`, `@nodebraid/renderer-svg`, `@nodebraid/renderer-canvas2d`, `@nodebraid/examples`, and docs checks reported by `check:affected --plan`).

---

### 5. Exact Commands Run and Observed Results

All commands were executed read-only inside the clean reviewed worktree at head `ea539ba78b1f428c66bb3e049395dec90dc1e44e`:

1. `git rev-parse HEAD`, `git rev-parse HEAD^`, `git rev-parse HEAD^{tree}`, `git merge-base 597eb290b24e776db71e92463fc0dc65f1c4b496 HEAD`, `git diff --binary 597eb290b24e776db71e92463fc0dc65f1c4b496..HEAD | shasum -a 256`, `git status --short`, `git diff --stat 597eb290b24e776db71e92463fc0dc65f1c4b496..HEAD`
   - **Result**: Exit 0; all revision hashes matched expected identity; working tree clean; 2 files changed (`+296 / -20`).
2. `bun test packages/edge-routing/tests/index.test.ts`
   - **Result**: Exit 0; `15 pass, 0 fail, 443 expect() calls` across 1 file.
3. `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json && git diff --check 597eb290b24e776db71e92463fc0dc65f1c4b496..HEAD && git status --short`
   - **Result**: Exit 0; zero type errors, zero whitespace/conflict issues, clean working tree.
4. `bun run check:affected --base 597eb290b24e776db71e92463fc0dc65f1c4b496 --plan`
   - **Result**: Exit 0; affected packages: `@nodebraid/core`, `@nodebraid/edge-routing`, `@nodebraid/examples`, `@nodebraid/renderer-canvas2d`, `@nodebraid/renderer-svg`; affected tests: `tests/boundary-reads.test.ts`, `tests/layout-providers.test.ts`, `tests/perf-baseline.test.ts`; browser suites: `@nodebraid/examples`, `@nodebraid/renderer-canvas2d`, `@nodebraid/renderer-svg`; `docs: true`.
5. Read-only inline `bun -e` independent exact rational BigInt oracle verification (42 structured boundary/repro/non-finite cases + 3,000 randomized adversarial cases across `<= 1e5` fast-path thresholds and `2^-1074..2^1023` extreme scales, tested forward and reversed, plus 1,000x worst-case 4090-bit shift latency check and public `distanceToEdgeRoute` / `orthogonal` / `distanceToTriangle` checks)
   - **Result**: Exit 0; `failures=0` on all 42 structured + 18 non-finite cases (`maxRel=6.61e-14`); `badCount=0` across all 3,000 fuzz cases (6,000 directional checks), `worstFastRel=3.23e-13`, `maxExactUlp=0` on all 1,500 extreme cases; 1,000 worst-case mixed `MAX_VALUE`/`MIN_VALUE` calls completed in `6.72 ms`.

---

### 6. PR Risk Assessment

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (medium path floor under pr-risk) affecting segment hit-distance calculations consumed by distanceToEdgeRoute and distanceToTriangle across both SVG and Canvas 2D renderers. Public API contracts remain compatible and normal-range behavior is preserved, while extreme/near-segment cases now transition from float64 projection to exact BigInt dyadic arithmetic and non-finite inputs consistently return Infinity.",
    "evidence": "Verified at head ea539ba78b1f428c66bb3e049395dec90dc1e44e (tree 982d85887c0428cee3ea3a69389850187fab7857, patch d8ca31de93ce4686ad23c7dd736c92e4b6b1b61737b95b7e618d1bea20515a81): bun test packages/edge-routing/tests/index.test.ts passed (15 pass, 0 fail, 443 expect() calls); bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json passed; independent exact rational BigInt oracle checks passed across 42 structured edge cases, 18 non-finite coordinate cases, and 3,000 adversarial fuzz cases (0 failures, 0 ULP max error on exact path, 3.23e-13 max relative error on guarded fast path). Full bun run check remains required via agents:run verify.",
    "rollback": "Revert single commit ea539ba78b1f428c66bb3e049395dec90dc1e44e on packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts; pure computational change with no persisted state, schema, or external contract side effects."
  }
}
```