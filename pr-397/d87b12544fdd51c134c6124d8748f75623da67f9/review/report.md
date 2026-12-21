# Verification report

Run: issue-387-r1-20261221 · ZWkang/nodebraid · issue #387

## Reviewed and published source

- Review base: `849ee4fd7f6c71a82e0646e150824155a0cb1478`
- Independently prepared append parent: `849ee4fd7f6c71a82e0646e150824155a0cb1478`
- Published head: `d87b12544fdd51c134c6124d8748f75623da67f9`
- Reviewed local head: `d87b12544fdd51c134c6124d8748f75623da67f9`
- Tree: `40d4608ba357718c58a50916612c4eac4963fe82`
- Complete binary patch SHA-256: `42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — The patch is confined to two internal runtime modules and their unit tests inside the private @nodebraid/examples workspace, with no public framework package (src/ or packages/*/src/), API contract, dependency, build, or workflow changes. However, it introduces substantial non-trivial numerical behavior changes—custom IEEE-754 bit-level BigInt dyadic rounding, ULP neighbor stepping, dual-bound clamping in align-distribute.ts, and a replacement cubic extrema solver/evaluator applied to all cubic SVG paths in svg-export.ts—which directly affect user-facing arrangement and export behavior and warrant focused human review rather than automatic merge.
- spec: medium — Although all four changed files are confined to the private @nodebraid/examples package (no public framework packages, no API signature changes, and no path-floor triggers), the diff introduces substantive behavioral and algorithmic logic (+303/-21 in align-distribute.ts with manual Float64Array/BigUint64Array bit unpacking, BigInt dyadic rounding, and ULP-boundary clamping; +49/-13 in svg-export.ts rewriting cubic root-finding and De Casteljau evaluation). Per pr-risk policy, non-trivial runtime behavior changes in private modules do not automatically qualify as low risk and warrant focused human review of the numerical boundaries, especially while full bun run check (including Examples browser suites) still awaits agents:run verify.

### standards risk: medium

Impact and reasoning: The patch is confined to two internal runtime modules and their unit tests inside the private @nodebraid/examples workspace, with no public framework package (src/ or packages/*/src/), API contract, dependency, build, or workflow changes. However, it introduces substantial non-trivial numerical behavior changes—custom IEEE-754 bit-level BigInt dyadic rounding, ULP neighbor stepping, dual-bound clamping in align-distribute.ts, and a replacement cubic extrema solver/evaluator applied to all cubic SVG paths in svg-export.ts—which directly affect user-facing arrangement and export behavior and warrant focused human review rather than automatic merge.

Evidence: Verified commit d87b12544fdd51c134c6124d8748f75623da67f9 (tree 40d4608ba357718c58a50916612c4eac4963fe82, patch SHA-256 42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb) across all 4 changed files and connected callers (examples/app/src/components/selection-arrange.tsx, examples/app/src/components/example-canvas-page.tsx). Observed passing: bun test examples/app/tests/align-distribute.test.ts examples/app/tests/svg-export.test.ts (22 pass, 0 fail, 316 expects), oxlint (0 warnings, 0 errors), prettier --check, tsgo --noEmit -p examples/app/tsconfig.json, git diff --check, exact BigInt rounding oracle for dyadicRatioToNumber, extreme cubic curve checks (subnormals through MAX_VALUE S-curves), 130,000 randomized extreme-coordinate fuzz trials (0 non-finite/negative-zero/non-idempotent cases), and a 500-node slow-path latency check (~1.5-4 ms). Full bun run check and Chromium browser suites remain to be confirmed by agents:run verify.

Rollback: Revert commit d87b12544fdd51c134c6124d8748f75623da67f9 cleanly via git revert; the change only modifies pure runtime geometry calculations and unit tests in @nodebraid/examples with no persisted state, schema, or external side effects.

### spec risk: medium

Impact and reasoning: Although all four changed files are confined to the private @nodebraid/examples package (no public framework packages, no API signature changes, and no path-floor triggers), the diff introduces substantive behavioral and algorithmic logic (+303/-21 in align-distribute.ts with manual Float64Array/BigUint64Array bit unpacking, BigInt dyadic rounding, and ULP-boundary clamping; +49/-13 in svg-export.ts rewriting cubic root-finding and De Casteljau evaluation). Per pr-risk policy, non-trivial runtime behavior changes in private modules do not automatically qualify as low risk and warrant focused human review of the numerical boundaries, especially while full bun run check (including Examples browser suites) still awaits agents:run verify.

Evidence: Verified exact diff 849ee4fd7f6c71a82e0646e150824155a0cb1478..d87b12544fdd51c134c6124d8748f75623da67f9 (tree 40d4608ba357718c58a50916612c4eac4963fe82, patch sha256 42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb) and connected callers (examples/app/src/components/selection-arrange.tsx, examples/app/src/components/example-canvas-page.tsx). Executed bun test examples/app/tests/align-distribute.test.ts examples/app/tests/svg-export.test.ts at head (22 pass, 0 fail, 316 expect() calls), git diff --check (clean), a 50,025-case bit-exact IEEE-754 oracle check of dyadicRatioToNumber (0 mismatches), a 150,000-trial extreme/ULP-adjacent fuzz run for planSelectionArrange (0 failures), and extreme/subnormal/S-curve analytic checks for parseSvgPathBounds (all passing). Full bun run check and Examples browser tests remain to be observed in agents:run verify.

Rollback: Revert commit d87b12544fdd51c134c6124d8748f75623da67f9 cleanly via git revert. The change is purely in-memory geometry/arithmetic logic and unit tests inside @nodebraid/examples with no persisted state, schema, dependency, or public API side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #387: fix(examples): avoid extreme-coordinate overflow/underflow in align-distribute and svg-export cubic bounds

### fix-align-distribute-and-svg-export

planSelectionArrange emits finite, ordered, idempotent moves across spanning coordinates, overflowing position+size, overflowing nonLastExtent, and exact extent tie-breaking; parseSvgPathBounds/cubicAxisExtrema scale-normalizes cubic curves without overflow or hardcoded 1e-12 drop-offs.

Dependencies: none

### add-regression-tests

Regression tests in examples/app/tests/align-distribute.test.ts and examples/app/tests/svg-export.test.ts cover all reproduced cases and pass.

Dependencies: fix-align-distribute-and-svg-export

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

### Independent Standards + Ponytail + PR Risk Review (Round 3) — Issue #387

**Status:** `PASSED`

**Verified Immutable Identity:**
- Base: `849ee4fd7f6c71a82e0646e150824155a0cb1478`
- Head: `d87b12544fdd51c134c6124d8748f75623da67f9`
- Tree: `40d4608ba357718c58a50916612c4eac4963fe82`
- Patch SHA-256 (`git diff --no-ext-diff --binary --full-index`): `42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb`
- Changed files: `examples/app/src/example-runtime/align-distribute.ts`, `examples/app/src/example-runtime/svg-export.ts`, `examples/app/tests/align-distribute.test.ts`, `examples/app/tests/svg-export.test.ts`

---

### Summary

**What this change does:** Fixes extreme-coordinate overflow, underflow, absorption, and tie-breaking defects in `@nodebraid/examples`. `align-distribute.ts` tracks half-scaled trailing bounds (`halfMaxEnd`) through a unified `fitWithinBound`, compares equal-position extents directly, separates wider clamped neighbors by 1 ULP to prevent repeat-pass swaps, and computes overflowing distribution targets via exact BigInt dyadic rationals with IEEE-754 round-to-nearest-even (`buildExactDistribution` + `computeExactTarget` + `dyadicRatioToNumber`). `svg-export.ts` normalizes cubic Bézier derivative differences by scale (with half-scaling on span overflow), uses Citardauq's cancellation-free quadratic formula, and evaluates extrema with clamped De Casteljau `lerp`.

**Round 2 resolution check:**
1. **(Blocking resolved)** `buildExactDistribution`, `computeExactTarget`, and `dyadicRatioToNumber` (`examples/app/src/example-runtime/align-distribute.ts:L118-L151, L247-L347`) eliminate float64 absorption and multi-node drift on the slow/overflow path. Verified mathematically and against an exact BigInt rounding oracle across normal, subnormal, subnormal-to-normal, carry (`2^53 - 1 -> 2^53`), negative-zero, and `Number.MAX_VALUE` overflow tie boundaries, plus 130,000 randomized extreme-coordinate fuzz trials (0 non-finite targets, 0 `-0`, 0 non-idempotent repeats) and a 500-node worst-case `minExp = -1074` timing check (~1.5–4 ms, idempotent). Value-level target assertions for 3-node/4-node spanning cancellation and `exactHalfGapCases[3]` are present and exact (`examples/app/tests/align-distribute.test.ts:L818-L860`).
2. **(Non-blocking resolved)** `fitWithinMaxEnd` and `fitWithinHalfMaxEnd` are cleanly merged into `fitWithinBound` (`examples/app/src/example-runtime/align-distribute.ts:L405-L429`), and the `halfStart >= Number.MAX_VALUE / 2` early return is mathematically guaranteed not to violate `exceedsMaxEnd` because `halfMaxEnd >= 2^1023` whenever `maxEnd === Infinity`.

---

### Findings

#### Blocking
None.

#### Non-blocking (Judgement Calls / Nice to Have)

1. **Stale test comments referencing pre-refactor helper/variable names** (`examples/app/tests/align-distribute.test.ts:L756, L791, L817`)
   - **What this is:** Three test comments still refer to `fitWithinMaxEnd`, `exactHalfGap`, and `extentOf(prev) / 2` from earlier rounds (`principle-test-behavior-not-implementation` hygiene).
   - **Problem:** Those symbols were renamed/replaced by `fitWithinBound` and exact dyadic target computation, so the comments slightly lag the current code.
   - **Fix:** Update the three comments if touching this file again; no behavioral or test-assertion issue.
   - **If we skip it:** Tests still verify the public contract accurately; only minor reader friction.

2. **Minor unused default parameter / return field** (`examples/app/src/example-runtime/align-distribute.ts:L254, L289`) — possible *Speculative Generality* (Fowler smell baseline, judgement call)
   - **What this is:** `dyadicRatioToNumber(mantissa, exp, divisor = 1)` defaults `divisor = 1` though both call sites (`L125`, `L144`) pass `intervals`; `sumDyadicValues` returns `{ mantissa, exp }` though its sole caller `compareAxisEnd` (`L401`) only reads `.mantissa`.
   - **Problem:** Two tiny unused bits of internal signature surface; negligible overhead (~0 lines to 1 line).
   - **Fix:** Optional cleanup if revisiting the module; not worth reopening a clean patch.
   - **If we skip it:** Zero runtime or correctness impact.

---

### Standards & Ponytail Checklist
- **Documented standards (`AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`):** Conforms. Scoped cleanly inside private `@nodebraid/examples`; no public package contracts or exports altered; domain terms and naming conventions match; Prettier, `oxlint` (0 warnings, 0 errors), `tsgo --noEmit -p examples/app/tsconfig.json`, and `git diff --check` all pass.
- **Principles (`principle-fix-root-causes`, `principle-boundary-discipline`, `principle-laziness-protocol`, `principle-test-behavior-not-implementation`):** Root causes fixed without masking; pure geometry stays decoupled from `arrangeSelectedNodes` / React UI callers (`examples/app/src/components/selection-arrange.tsx`, `examples/app/src/components/example-canvas-page.tsx` checked—no signature or behavior breakage); private math helpers in `packages/edge-routing/src/geometry.ts` are intentionally not exported across workspace boundaries; tests drive public functions plus real `arrangeSelectedNodes` -> `moveNodesCommand` runtime commits.
- **Expected load assumed:** Interactive client-side canvas selections (tens to hundreds of nodes) and SVG path exports; normal-scale coordinates remain on the O(n) float64 fast path, and worst-case 500-node spanning BigInt slow path completes in <5 ms.
- **Verdict:** `Ship.` (Ponytail / Standards: `PASSED`).
- **Not checked:** Full `bun run check` and real Chromium browser suites (`align-distribute.browser.ts`, `svg-export.browser.ts`) were not run in this read-only review pass (owned by `agents:run verify`).

---

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "The patch is confined to two internal runtime modules and their unit tests inside the private @nodebraid/examples workspace, with no public framework package (src/ or packages/*/src/), API contract, dependency, build, or workflow changes. However, it introduces substantial non-trivial numerical behavior changes—custom IEEE-754 bit-level BigInt dyadic rounding, ULP neighbor stepping, dual-bound clamping in align-distribute.ts, and a replacement cubic extrema solver/evaluator applied to all cubic SVG paths in svg-export.ts—which directly affect user-facing arrangement and export behavior and warrant focused human review rather than automatic merge.",
  "evidence": "Verified commit d87b12544fdd51c134c6124d8748f75623da67f9 (tree 40d4608ba357718c58a50916612c4eac4963fe82, patch SHA-256 42018fae3943754726280f3d92d22674a71ffa66936326cd0fa1dfc852e1affb) across all 4 changed files and connected callers (examples/app/src/components/selection-arrange.tsx, examples/app/src/components/example-canvas-page.tsx). Observed passing: bun test examples/app/tests/align-distribute.test.ts examples/app/tests/svg-export.test.ts (22 pass, 0 fail, 316 expects), oxlint (0 warnings, 0 errors), prettier --check, tsgo --noEmit -p examples/app/tsconfig.json, git diff --check, exact BigInt rounding oracle for dyadicRatioToNumber, extreme cubic curve checks (subnormals through MAX_VALUE S-curves), 130,000 randomized extreme-coordinate fuzz trials (0 non-finite/negative-zero/non-idempotent cases), and a 500-node slow-path latency check (~1.5-4 ms). Full bun run check and Chromium browser suites remain to be confirmed by agents:run verify.",
  "rollback": "Revert commit d87b12544fdd51c134c6124d8748f75623da67f9 cleanly via git revert; the change only modifies pure runtime geometry calculations and unit tests in @nodebraid/examples with no persisted state, schema, or external side effects."
}
```

*(Operational note: an untracked 0-byte file named `=` appeared in `git status --short` in the worktree during the parallel review window; it is not in committed tree `40d4608ba357718c58a50916612c4eac4963fe82`, so please remove it before running `agents:run verify` or `agents:preview`.)*

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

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

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
