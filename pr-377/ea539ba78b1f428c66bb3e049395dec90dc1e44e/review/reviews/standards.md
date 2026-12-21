## Independent Standards Review (Round 2) — Issue #370

### 1. Verdict
**PASSED** (0 blocking findings; 2 non-blocking notes).

### 2. Verified Revision Identity
- **base / merge-base**: `597eb290b24e776db71e92463fc0dc65f1c4b496`
- **parent**: `597eb290b24e776db71e92463fc0dc65f1c4b496`
- **head**: `ea539ba78b1f428c66bb3e049395dec90dc1e44e`
- **tree**: `982d85887c0428cee3ea3a69389850187fab7857`
- **patch (SHA-256 of `git diff --binary <base>..HEAD`)**: `d8ca31de93ce4686ad23c7dd736c92e4b6b1b61737b95b7e618d1bea20515a81`
- **working tree**: clean (`git status --short` and `git diff --check` both empty)
- **changed files**: `packages/edge-routing/src/geometry.ts`, `packages/edge-routing/tests/index.test.ts` (296 insertions, 20 deletions)

### 3. Standards, Ponytail Review & Round 2 Verification

**What this change does:** Replaces the float64-only projection in `distanceToSegment` (`packages/edge-routing/src/geometry.ts`) with a guarded float64 fast path for well-conditioned segments (`maxCoord <= 1e5`, `squaredLength >= 1e-12`, `distance >= maxCoord * 1e-3 && distance > 0`) and an exact dyadic + 80-bit BigInt fallback (`exactDistanceToSegment`) with single-step IEEE 754 round-to-nearest-even conversion, plus public-seam regression tests via `distanceToEdgeRoute`.

**Round 2 fixes verified:**
1. **Fast-path guard (`packages/edge-routing/src/geometry.ts:L673-689`)**: For `maxCoord <= 1e5` and `squaredLength >= 1e-12`, worst-case float64 foot/distance error is bounded by `O(eps) * maxCoord (~4e-15 * maxCoord)` regardless of aspect ratio (`delta_t * ||d|| = O(eps) * ||p||`). Requiring `distance >= maxCoord * 1e-3 && distance > 0` leaves an 11-order-of-magnitude margin against false hits/misses, prevents float64 absorption on normal-range spanning/endpoint-anchored diagonals, and routes near-segment asymmetric cases (`smallFwd`/`smallRev`) to the bit-for-bit symmetric BigInt path. Zero-length fast path (`Math.hypot`) is accurate to `< 1 ULP` across normal and subnormal coordinates.
2. **80-bit BigInt exact path (`packages/edge-routing/src/geometry.ts:L518-652`)**: `numberToDyadic` decodes IEEE 754 normals, subnormals, and signed zeros cleanly (synchronous shared `Float64Array`/`BigUint64Array` scratch buffer, endianness-safe, no reentrancy). Exact Voronoi sign tests (`dotStart`, `dotEnd`) and exact collinearity (`det`) avoid rounding errors. `scaleDyadicMagnitude` / `dyadicNorm` at `EXACT_PRECISION_BITS = 80` and 160-bit `detScaled` keep relative error `< 2^-78 << 2^-54 (0.5 ULP)`, eliminating spurious `Number.MAX_VALUE -> Infinity` rounding (even with >80-bit segment delta) and eliminating deep-subnormal double-rounding via single-step round-to-nearest-even in `roundBigIntToNumber` + exact `scaleByPowerOfTwo`. Non-finite coordinates in all 6 slots consistently return `Number.POSITIVE_INFINITY` (matching `distanceToCubic`).
3. **Naming consistency & tests**: `Dyadic`, `ScaledMagnitude`, and `roundBigIntToNumber` consistently use `mantissa`/`exp`, matching existing `SpanLength` (`geometry.ts:L104-107`). Tests in `packages/edge-routing/tests/index.test.ts:L1049-1171` verify observable behavior through the public `distanceToEdgeRoute` seam without coupling to internal helpers.
4. **Assumed load & performance**: Interactive canvas hit-testing filters via spatial index to a small set of candidate edges per pointer probe. Measured in-memory: fast path ~75 ns/call (100k calls in 7.49 ms); exact BigInt path ~0.6–1.3 µs/call (100k close calls at 10k coords in 129.25 ms; 10k extreme `MAX_VALUE`/`MIN_VALUE` calls in 6.25 ms). Holds under expected load.

**Blocking findings:** None.

**Non-blocking notes (judgement calls):**
1. **Identical internal interface (`packages/edge-routing/src/geometry.ts:L518-526`, minor lean note)**: `ScaledMagnitude` duplicates the exact structural shape of `Dyadic` (`{ readonly mantissa: bigint; readonly exp: number }`). Because TypeScript is structurally typed, it does not enforce non-negativity or bit-width at compile time; a type alias or single interface with a brief invariant comment would save ~4 lines. Non-blocking; current form documents unsigned-scaled vs signed-exact intent clearly.
2. **Connected-code observation (out of scope for Issue #370)**: `packages/renderer-canvas2d/src/hit-test.ts:L273` and `packages/renderer-svg/src/hit-test.ts:L293` contain private screen-space `distanceToSegment` helpers for non-default-routed edge fallbacks (default routed edges call `@nodebraid/edge-routing`'s `distanceToEdgeRoute`). Noted for awareness only; intentionally outside this leaf-package fix.

**Not checked (read-only review limit):** Full workspace build and downstream consumer tests (`@nodebraid/core`, `@nodebraid/renderer-svg`, `@nodebraid/renderer-canvas2d`, `tests/boundary-reads.test.ts`, browser suites, docs) require building sibling `dist/` artifacts and remain for `agents:run verify` / CI.

### 4. Exact Commands Run and Observed Results
All commands ran read-only at commit `ea539ba78b1f428c66bb3e049395dec90dc1e44e`:
- `git rev-parse HEAD`, `git rev-parse HEAD^`, `git rev-parse 'HEAD^{tree}'`, `git merge-base 597eb290b24e776db71e92463fc0dc65f1c4b496 HEAD`, `git diff --binary 597eb290b24e776db71e92463fc0dc65f1c4b496..HEAD | shasum -a 256`, `git status --short`, `git diff --check 597eb290b24e776db71e92463fc0dc65f1c4b496..HEAD` -> all matched expected identity; clean tree, 0 whitespace/conflict issues.
- `bunx oxlint packages/edge-routing/src/geometry.ts packages/edge-routing/tests/index.test.ts` -> exit 0 (`Found 0 warnings and 0 errors`).
- `bunx prettier --check packages/edge-routing/src/geometry.ts packages/edge-routing/tests/index.test.ts` -> exit 0 (`All matched files use Prettier code style!`).
- `bunx tsgo --noEmit -p packages/edge-routing/tsconfig.json` -> exit 0.
- `bun run packages/edge-routing/artifacts/check-declarations.ts` -> exit 0 (zero runtime/DOM dependency declaration isolation verified against existing `dist/`).
- `bun test packages/edge-routing/tests` -> exit 0 (`16 pass, 0 fail, 449 expect() calls`).
- In-memory `bun -e` adversarial verification against an independent exact BigInt rational squared-distance oracle: 5,000 randomized fuzz cases across fast-path, fast-path guard boundary, tiny-segment-at-`1e5`, extreme exponent (`2^-315`..`2^307`), and spanning diagonals all passed (`max relErr: 5.602e-14`); verified exact `Number.MAX_VALUE` (including >80-bit `ux`, below/above half-ULP overflow boundary), exact ties-to-even (`1 + 2^-53 -> 1`, `1 + 3*2^-53 -> 1 + 2^-51`), deep subnormal rounding (`8/17*MIN -> 0`, `9/17*MIN -> MIN`, `25/17*MIN -> MIN`, `26/17*MIN -> 2*MIN`, largest subnormal, subnormal-to-normal carry), all 18 non-finite coordinate slots -> `+Infinity`, and `+0` (no `-0`) outputs.

### 5. Risk Assessment (`pr-risk`)
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework geometry implementation in packages/edge-routing/src/geometry.ts (minimum path floor: medium) affecting distanceToEdgeRoute hit-testing across line segments and arrow triangle edges. Introduces a guarded float64 fast path and an 80-bit BigInt dyadic exact fallback with custom IEEE 754 round-to-nearest-even conversion; no public API signature or dependency changes, but numerical boundary and hot-path hit-testing behavior warrant focused human review.",
    "evidence": "Verified at head ea539ba78b1f428c66bb3e049395dec90dc1e44e (tree 982d85887c0428cee3ea3a69389850187fab7857, patch d8ca31de93ce4686ad23c7dd736c92e4b6b1b61737b95b7e618d1bea20515a81). oxlint (0 warnings/errors), prettier --check, tsgo --noEmit, packages/edge-routing/artifacts/check-declarations.ts, and bun test packages/edge-routing/tests (16 pass, 449 expect() calls) all passed, alongside an independent 5,000-case BigInt rational fuzz and IEEE 754 boundary check (max relErr 5.602e-14). Full workspace build and downstream renderer/browser verification were not executed in this read-only review and remain for agents:run verify.",
    "rollback": "Clean single-commit git revert of ea539ba78b1f428c66bb3e049395dec90dc1e44e restores the previous float64 distanceToSegment implementation across packages/edge-routing/src/geometry.ts and packages/edge-routing/tests/index.test.ts with no persistent state, schema, or breaking public contract side effects."
  }
}
```