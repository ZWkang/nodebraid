## Spec Compliance + PR Risk Review (Round 3) — Issue #387

**Status:** `PASSED`

**Verified Review Identity:**
- Base: `849ee4fd7f6c71a82e0646e150824155a0cb1478`
- Head: `d87b12544fdd51c134c6124d8748f75623da67f9`
- Tree: `40d4608ba357718c58a50916612c4eac4963fe82`
- Patch SHA-256 (`git diff --binary --full-index`): `42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb`
- Changed files:
  - `examples/app/src/example-runtime/align-distribute.ts`
  - `examples/app/src/example-runtime/svg-export.ts`
  - `examples/app/tests/align-distribute.test.ts`
  - `examples/app/tests/svg-export.test.ts`

### Per-AC Verification Matrix

| AC | Spec Requirement | Verdict | Evidence |
| --- | --- | --- | --- |
| AC1 | "`planSelectionArrange` (and `arrangeSelectedNodes`) always emits finite, ordered, idempotent move targets (`!Number.isNaN`, `Number.isFinite`, normalized `+0`) across spanning coordinates (`±1e308`), overflowing trailing edges (`position + size === Infinity`), and overflowing `nonLastExtent`, without collapsing middle nodes to `maxEnd` or emitting `Infinity`." | **PASS** | `examples/app/src/example-runtime/align-distribute.ts` tracks both `maxEnd` and `halfMaxEnd`, resolves `lastTarget` via `resolveLastTarget`/`fitWithinBound` (half-scaled when `maxEnd` is infinite, stepped down if rounding exceeds bound), computes exact BigInt dyadic targets (`buildExactDistribution`, `computeExactTarget`, `dyadicRatioToNumber`) when fast-path gap/span/extent/target overflows, uses exact `compareAxisEnd` for negative-gap strict ordering, uses half-scaled interpolation in the overflow fallback, and guards ULP-boundary tie-break swaps via `maxTargetBeforeNext`/`minTargetAfterPrev`. Independently verified: (1) all Issue #387 reproductions (`infEnd`, `spanning`, `fallbackSpan`) match expected targets and are idempotent; (2) `dyadicRatioToNumber` had `0 / 50,025` bit-for-bit mismatches against an independent BigInt IEEE-754 binary64 bit-packing oracle across subnormal, normal, tie-to-even, carry-out, and overflow boundaries; (3) `exactCancel3Nodes`, `exactCancel4Nodes`, and `exactHalfGapCases[3]` match exact rational expectations bit-for-bit; (4) `150,000` random extreme/ULP-adjacent fuzz trials had `0` non-finite, `-0`, ordering, or idempotency failures; (5) analytical + computational verification confirmed `fitWithinBound` cannot reach `-Infinity` near `-Number.MAX_VALUE` (`matchesMaxEnd` always holds and `gap < 0`). |
| AC2 | "Equal-position tie-breaking in `planSelectionArrange` compares extents directly without adding `position`, avoiding float64 absorption at large coordinates (`1e20`) and `Infinity - Infinity` `NaN` overflow." | **PASS** | `examples/app/src/example-runtime/align-distribute.ts:52-57` sorts via `compareFiniteNumber(left.position[axis], right.position[axis]) || compareFiniteNumber(extentOf(left), extentOf(right)) || compareCanonicalId(left.id, right.id)`. Covered by `tieAbsorbNodes` (`1e20`, widths `200` vs `100`) and `tieOverflowNodes` (`1e308` with overflowing trailing edges) in `examples/app/tests/align-distribute.test.ts:771-789`. |
| AC3 | "`parseSvgPathBounds` / `cubicAxisExtrema` normalizes cubic coordinates by scale (handling both large `1e155`/`1e308` curves and small `1e-13`/`1e-160` curves without overflow or hardcoded `1e-12` drop-offs) and evaluates the curve without intermediate overflow, matching normal-scale results tightly." | **PASS** | `examples/app/src/example-runtime/svg-export.ts:365-417` computes control differences `d0, d1, d2` (half-scaling if any overflows), normalizes by `scale = max(|d0|, |d1|, |d2|)` so `u0, u1, u2 ∈ [-1, 1]` and `1e-12` thresholds are scale-invariant, solves the quadratic with the cancellation-resistant Citardauq form (`q = -0.5 * (b + sign(b) * root)`), and evaluates candidate roots via clamped De Casteljau interpolation (`evaluateCubicAxis`) to prevent intermediate overflow. Independently verified across `1e155`, `1e308` symmetric/asymmetric, `1e-13`, `1e-160`, `±Number.MAX_VALUE` spanning/S-curves, subnormals (`1e-320`, `4 * Number.MIN_VALUE`), and large-offset small arches, all matching analytic extrema within `< 1e-12` relative error. |
| AC4 | "Regression unit tests in `examples/app/tests/align-distribute.test.ts` and `examples/app/tests/svg-export.test.ts` cover all reproduced cases, and `bun run check` passes." | **PASS (unit coverage verified; full `bun run check` pending `agents:run verify`)** | Every reproduction from Issue #387 (1A `infEnd` including real `arrangeSelectedNodes` + `moveNodesCommand`, 1B `spanning` and `fallbackSpan`, 1C `tieAbsorb` and `1e308` overflow tie-break, 2 `1e155` asymmetric, `1e308` symmetric/asymmetric, `1e-13`, `1e-160`, plus spanning-cancellation exact value assertions and horizontal/vertical ULP-clamping checks) is tested. Ran `bun test examples/app/tests/align-distribute.test.ts examples/app/tests/svg-export.test.ts` at head `d87b12544fdd51c134c6124d8748f75623da67f9`: `22 pass, 0 fail, 316 expect() calls`; `git diff --check` clean. Full `bun run check` was not executed by this read-only reviewer and remains required in `agents:run verify`. |

### Findings

- **Blocking:** None.
- **Non-blocking:** None.
- **Scope check:** Strictly confined to the four `@nodebraid/examples` files named in Issue #387; no public exports, signatures, framework packages (`src/`, `packages/*`), or workflow/build configs were modified.

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Although all four changed files are confined to the private @nodebraid/examples package (no public framework packages, no API signature changes, and no path-floor triggers), the diff introduces substantive behavioral and algorithmic logic (+303/-21 in align-distribute.ts with manual Float64Array/BigUint64Array bit unpacking, BigInt dyadic rounding, and ULP-boundary clamping; +49/-13 in svg-export.ts rewriting cubic root-finding and De Casteljau evaluation). Per pr-risk policy, non-trivial runtime behavior changes in private modules do not automatically qualify as low risk and warrant focused human review of the numerical boundaries, especially while full bun run check (including Examples browser suites) still awaits agents:run verify.",
  "evidence": "Verified exact diff 849ee4fd7f6c71a82e0646e150824155a0cb1478..d87b12544fdd51c134c6124d8748f75623da67f9 (tree 40d4608ba357718c58a50916612c4eac4963fe82, patch sha256 42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb) and connected callers (examples/app/src/components/selection-arrange.tsx, examples/app/src/components/example-canvas-page.tsx). Executed bun test examples/app/tests/align-distribute.test.ts examples/app/tests/svg-export.test.ts at head (22 pass, 0 fail, 316 expect() calls), git diff --check (clean), a 50,025-case bit-exact IEEE-754 oracle check of dyadicRatioToNumber (0 mismatches), a 150,000-trial extreme/ULP-adjacent fuzz run for planSelectionArrange (0 failures), and extreme/subnormal/S-curve analytic checks for parseSvgPathBounds (all passing). Full bun run check and Examples browser tests remain to be observed in agents:run verify.",
  "rollback": "Revert commit d87b12544fdd51c134c6124d8748f75623da67f9 cleanly via git revert. The change is purely in-memory geometry/arithmetic logic and unit tests inside @nodebraid/examples with no persisted state, schema, dependency, or public API side effects."
}
```