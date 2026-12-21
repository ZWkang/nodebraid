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