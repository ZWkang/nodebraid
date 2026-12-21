## Standards Code Review (Round 1) — Issue #380

**Verdict:** `PASSED`

### Verified Revision Identity
- **Base SHA (`HEAD^`):** `bc6130d81d84902496d9aff73f89cfd82c53ac13`
- **Head SHA (`HEAD`):** `e11b7317bc308c6988efc2ff2c03e33d34d412b6`
- **Tree SHA (`HEAD^{tree}`):** `024a92e16aea2a8787c77de752ce84e4175a57cb`
- **Binary Patch SHA-256 (`git diff --binary --full-index HEAD^..HEAD`):** `ec0454b11ee68add1539d5181144dd770d4f5b9ab8700b51ccf9b751f4caf486`
- **Working Tree:** clean (`git status --short` empty, `git diff --check` clean)
- **Changed Files:** `packages/session-api/src/geometry.ts`, `packages/session-api/tests/geometry.test.ts`

### What This Change Does
Extracts two module-private IEEE-754 helpers in `packages/session-api/src/geometry.ts`—`screenToWorldAxis` (used by `screenToWorld`) and `scaledOffsetSum` (used by `worldToScreen`, `centerViewportOnPoint`, and `computeFitViewport` for `fitViewportToRect`/`fitViewport`)—that preserve the existing finite fast paths bit-for-bit and fall back to overflow-avoiding algebraic forms when intermediate `screen - offset` or `factor * scale` overflows while the final coordinate remains representable. Adds corresponding regression tests in `packages/session-api/tests/geometry.test.ts`.

### Standards & Ponytail Assessment
- **Documented standards & contracts (`AGENTS.md`, `CONTEXT.md`, ADR-0018, ADR-0112):** Public exports in `packages/session-api/src/index.ts`, TypeScript signatures, single-read input capture, `Object.freeze` return invariants, `-0` -> `0` normalization via `assertFinite`, and `TypeError`/`RangeError` rejection semantics are all preserved. Connected callers (`packages/renderer-svg/src/overlay-geometry.ts`, `packages/renderer-canvas2d/src/overlay-geometry.ts`) remain compatible because they only call `worldToScreen` when direct `point * zoom + offset` is already finite.
- **Principles applied:** `principle-fix-root-causes`, `principle-laziness-protocol`, `principle-boundary-discipline`, `principle-test-behavior-not-implementation`, `principle-prove-it-works`.
- **IEEE-754 arithmetic correctness:**
  - `scaledOffsetSum`: Fast path is bit-for-bit identical to prior formulas (`(-a) * b + c === c - a * b` in IEEE-754; `-0` normalized by `assertFinite`). On the overflow fallback (`!Number.isFinite(factor * scale)`), finite `factor` and `scale > 0` imply both `|factor| > 1` and `scale > 1`, so halving is an exact exponent decrement, `halfProduct + offset / 2` never produces `NaN` (`offset` is finite), and `(halfProduct + offset / 2) * 2` is bit-for-bit identical to extended-exponent `rn(rn(factor * scale) + offset)` across all 52,992 `worldToScreen` and 11,040 `centerViewportOnPoint` adversarial combinations tested (`0` mismatches).
  - `screenToWorldAxis`: Fast path is unchanged. On the overflow fallback (`!Number.isFinite(screen - offset)`), `screen` and `offset` strictly have opposite signs with `max(|screen|, |offset|) >= 2^1023` and `min(|screen|, |offset|) >= 2^970`, so `screen / zoom` and `-offset / zoom` share the same sign (never `Infinity - Infinity = NaN`), never underflow into subnormals (`> 2^-54`), and stay within `<= 1 ULP` of exact `(screen - offset) / zoom` across 48,668 structured + 70,000 random adversarial cases.

### Findings

#### Blocking
None.

#### Non-blocking
1. **Redundant branch in `scaledOffsetSum` (Lean / judgement call)** (`packages/session-api/src/geometry.ts:L240`)
   - **What this is:** `const halfProduct = Math.abs(factor) >= scale ? (factor / 2) * scale : factor * (scale / 2);` chooses which operand to halve on the product-overflow path.
   - **Observation:** Because `factor` and `scale > 0` are finite and `|factor * scale| >= 2^1024 - 2^970 > Number.MAX_VALUE`, both `|factor| > 1` and `scale > 1` hold unconditionally on this branch. Dividing either operand by `2` is always an exact exponent decrement, so `(factor / 2) * scale` and `factor * (scale / 2)` are bit-for-bit identical in every reachable case (verified across 52,992 adversarial combinations: `0` differences).
   - **Possible cleanup:** `(factor / 2) * scale` alone suffices (1 expression simpler, no behavioral change); harmless to keep as-is for reader clarity.

2. **Expected 1-ULP rounding boundary at `±Number.MAX_VALUE` in `screenToWorldAxis` (Informational note)** (`packages/session-api/src/geometry.ts:L232`)
   - **Observation:** In `screen / zoom - offset / zoom`, double rounding can round up 1 ULP to `±Infinity` on inputs whose exact rational equals `±Number.MAX_VALUE` (e.g. `screen = Number.MAX_VALUE / 2`, `offset = -Number.MAX_VALUE`, `zoom = 1.5`). The half-scaled alternative `(screen / 2 - offset / 2) / (zoom / 2)` has the symmetric 1-ULP tradeoff on other `MAX_VALUE`-boundary inputs (e.g. `screen = 1.2583851944036209e+308`, `offset = -7.190772539449266e+307`, `zoom = 1.1`). Keeping `screen / zoom - offset / zoom` is lean and consistent with JS float64 arithmetic without arbitrary-precision overhead.

### Verification Commands & Observed Results (at `e11b7317bc308c6988efc2ff2c03e33d34d412b6`)
- `git rev-parse HEAD HEAD^ 'HEAD^{tree}'`, `git status --short`, `git diff --check HEAD^..HEAD`, `git diff --binary --full-index HEAD^..HEAD | shasum -a 256` — all matched expected revision identity; clean tree and diff.
- `bun test packages/session-api/tests` — **PASS** (`19 pass, 0 fail, 248 expect() calls` across 2 files).
- `bunx tsgo --noEmit -p packages/session-api/tsconfig.json` — **PASS** (exit 0, no diagnostics).
- `bunx oxlint packages/session-api/src/geometry.ts packages/session-api/tests/geometry.test.ts` — **PASS** (`0 warnings, 0 errors`).
- `bunx prettier --check packages/session-api/src/geometry.ts packages/session-api/tests/geometry.test.ts` — **PASS** (all matched files formatted).
- Independent read-only adversarial `bun -e` checks:
  - Exact `BigInt`-rational comparison on `worldToScreen` (52,992 cases) and `centerViewportOnPoint` (11,040 cases): `0` mismatches against extended-exponent `rn(rn(factor * scale) + offset)`, `0` `-0` leaks, `0` differences between halving `factor` vs `scale`.
  - Exact `BigInt`-rational comparison on `screenToWorld` (48,668 structured + 70,000 random cases): max error `<= 1 ULP`, `0` `-0` leaks, `0` `NaN` results.
  - Proxy single-read getter checks, subnormal `Number.MIN_VALUE` `targetSize`/zoom checks, and non-finite input `RangeError` checks across all 5 exported functions: **PASS**.
- **Not checked (read-only worktree limit):** Cross-package tests (`tests/boundary-reads.test.ts`, `packages/core/tests/index.test.ts`) could not run without built workspace `dist/` artifacts in this read-only worktree; full repository `bun run check` remains for `agents:run verify`.

### PR Risk Assessment

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework coordinate-transform implementation under packages/session-api/src/geometry.ts (which carries a mandatory medium path floor under pr-risk). Changes behavior only on extreme inputs where intermediate subtraction or multiplication previously overflowed to Infinity while the true output is finite; preserves public TypeScript contracts, finite fast paths, single-read capture, -0 normalization, frozen outputs, and RangeError rejection for genuinely overflowing results.",
    "evidence": "Inspected full diff and connected callers (packages/session-api/src/geometry.ts, packages/session-api/src/index.ts, packages/session-api/tests/geometry.test.ts, packages/renderer-svg/src/overlay-geometry.ts, packages/renderer-canvas2d/src/overlay-geometry.ts) at head e11b7317bc308c6988efc2ff2c03e33d34d412b6. Verified bun test packages/session-api/tests (19 pass, 248 expect), tsgo --noEmit, oxlint (0 warnings/0 errors), prettier --check, and independent exact-rational plus Proxy single-read adversarial checks via bun -e. Cross-package tests require workspace build during agents:run verify.",
    "rollback": "Revert commit e11b7317bc308c6988efc2ff2c03e33d34d412b6 (git revert) to restore the direct arithmetic expressions in packages/session-api/src/geometry.ts and remove the added regression test in packages/session-api/tests/geometry.test.ts; pure stateless functions with no schema, persistence, or migration side effects."
  }
}
```