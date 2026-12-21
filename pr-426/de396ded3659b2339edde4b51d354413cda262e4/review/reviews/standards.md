## Standards Code Review R3 — Issue #419 (`feat/issue-419`)

### Review Identity
- **base**: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- **head**: `de396ded3659b2339edde4b51d354413cda262e4`
- **tree**: `8d8f01da190f7585c707b04b8cd29fa0e27892cd`
- **patch (binary SHA-256)**: `8f77903e834dcd498106f7e222cf7f656886957e924af6d979c8dd2c0007279d`
- **changed files**:
  - `packages/edge-routing/src/geometry.ts`
  - `packages/edge-routing/src/route-edge.ts`
  - `packages/edge-routing/tests/index.test.ts`
- **commits**: `384954e6`, `769c02d0`, `de396ded`

### Verdict: `PASSED`

### Ponytail & Standards Summary
**What this change does:** Replaces float64-cancellation-prone cubic Bezier hit-distance computation with an exact BigInt dyadic solver (collinear fold-back extremum projection plus square-free Sturm root isolation and safeguarded Newton/bisection refinement) behind a normal-scale (`maxCoord <= 1e5`) float64 fast path in `packages/edge-routing/src/geometry.ts`, and tightens `parallel.count` / `parallel.index` input validation to `Number.isSafeInteger` in `packages/edge-routing/src/route-edge.ts`.

**Expected load assumed:** Interactive canvas hit-testing via `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts`, where `@nodebraid/spatial-index` broad-phase culls to a handful of candidate edges per pointer event (plus direct `@nodebraid/edge-routing` / `@nodebraid/core` library calls across full finite IEEE-754 coordinate ranges).

**R2 Resolution Verification:**
1. **Collinear extremum precision scaling (`packages/edge-routing/src/geometry.ts:939-1006`, `1244-1287`):** `maxCurvExp` derives from `c2`/`c3` norms and sets `precisionBits = Math.max(EXACT_COLLINEAR_EXTRA_BITS, Math.ceil((maxCurvExp + 1140) / 2))`, threaded through `exactQuadraticUnitRoots` -> `positiveHalfQuadraticRoots` -> `rationalToDyadic`. Keeps `O(||B''|| * dt^2)` below `2^-1137` (>60 bits below `Number.MIN_VALUE`) across degree-1/degree-2 rational (`t* = 1/3, 2/3, 2/5, 3/5`), irrational, horizontal, vertical, diagonal, and extreme asymmetric (`2^1020` / `5e-324`) fold-backs.
2. **Clamped endpoint scale jump (`packages/edge-routing/src/geometry.ts:1083-1119`):** Both `lo === 0n` (`L1089`) and `hi === 1n << BigInt(shift)` (`L1105`) clamp `jumpShift = Math.min(estShift, EXACT_CUBIC_MAX_SHIFT - 1)`, cutting `2^1020` near-orthogonal endpoint root latency to ~1.7–1.9 ms with exact `Number.MIN_VALUE` results.
3. **Adaptive Newton step & cooldown (`packages/edge-routing/src/geometry.ts:1076-1190`):** `newtonStepCap` (starts at `32`, doubles on good gain, resets to `16` with `newtonCooldown = 8` on small/zero gain or `4` when out of bracket) avoids wasted 2600-bit probes in multiple-root/cusp basins (`2^1015` non-dyadic cusp: 3.7 ms on-curve, 12.7 ms at subnormal offset `5e-324`).
4. **Shared `bigIntBitLength` (`packages/edge-routing/src/geometry.ts:934-937`, `940`, `989`, `1036`, `1056`, `1088`, `1104`, `1164`):** Consistently reused across all new bit-length sites, including `dyadicMsbExp` and `isTightEnough`.
5. **Regression tests (`packages/edge-routing/tests/index.test.ts:1409-1758`):** Public-seam behavioral tests cover every R2 finding (11b rational/irrational horizontal & diagonal collinear fold-backs through `2^1000`, 11c forward & reversed near-orthogonal endpoint jumps, 8 dyadic/non-dyadic cusps through `2^1015`/`1e306`, 12 `B''`-dominated minimum, and `routeEdge` safe-integer bounds).

**Findings:** None (0 documented-standard violations, 0 Must fix, 0 Should fix, 0 Nice to have).
- **Documented standards & principles checked:** Naming, formatting, lint, strict types, `CONTEXT.md` terminology, `principle-boundary-discipline` (`route-edge.ts:134-139` boundary validation, `geometry.ts:1316-1324` non-finite guard), `principle-laziness-protocol` / `principle-minimize-reader-load` (every added helper has live callers; keeping exact cubic math inside `geometry.ts` avoids exporting private dyadic primitives; `exactIntPolyDerivative` vs `intPolyDerivative` have distinct required scaling contracts), and `principle-test-behavior-not-implementation` (all assertions go through public exports).
- **Smell baseline checked:** No actionable smells. The two endpoint jump branches (`geometry.ts:1084-1118`) are intentionally kept inline (15 lines each with distinct sign/eval/update semantics) to minimize reader load.

Looks good. Ship.

### Checks Executed (at `de396ded3659b2339edde4b51d354413cda262e4`)
- `bun test packages/edge-routing/tests/`: 19 pass, 0 fail, 603 expects (99 ms).
- `bun run --filter '@nodebraid/edge-routing' typecheck:self`: passed (168 ms).
- `bunx oxlint packages/edge-routing/src/geometry.ts packages/edge-routing/src/route-edge.ts packages/edge-routing/tests/index.test.ts`: 0 warnings, 0 errors.
- `bunx prettier --check packages/edge-routing/src/geometry.ts packages/edge-routing/src/route-edge.ts packages/edge-routing/tests/index.test.ts`: passed.
- `git diff --check 655a38f45e10ef712a43b27cd86a4110e0d58aca..de396ded3659b2339edde4b51d354413cda262e4`: clean.
- Read-only adversarial `bun -e` probes:
  - 3,000-case randomized fast-path vs exact-path (`2^30`-scaled) fuzz across `maxCoord <= 1e5` (general, tiny remote, nearly collinear, sharp fold-backs/loops, degenerate controls): max relative error `3.28e-14`.
  - Extreme latency & accuracy: `2^1015` cusp subnormal offset (12.7 ms, exact `5e-324`), `2^1020` near-orthogonal fwd/rev (1.7–1.9 ms, exact `5e-324`), `2^1020` degree-5 3-close-root bifurcation `~2^-1046` apart (11.9 ms, exact `2^-1021`), `2^1015` nearly collinear (`5e-324` y-perturbation) at origin (59.8 ms, exact `0`), `2^1000` vertical/same-half two-root/inflection collinear fold-backs (all exact), 1,000 normal-scale hit tests (0.05 ms/edge far, 0.185 ms/edge near-curve).
- **Not checked:** Downstream workspace builds/full monorepo `bun run check` (read-only review scope; delegated to `agents:run verify`).

### `pr-risk` Assessment
- **level**: `medium`
- **route**: `quick-human`
- **rationale**: Changes touch public framework source files under `packages/edge-routing/src/`, which enforces a `medium` path floor. The patch introduces exact BigInt dyadic Sturm/Newton cubic hit-distance computation in `packages/edge-routing/src/geometry.ts` and tightens `parallel.count`/`parallel.index` validation to `Number.isSafeInteger` in `packages/edge-routing/src/route-edge.ts`. Public contracts remain compatible, blast radius is confined to pure deterministic routing/hit-distance calculations consumed by renderer hit-testing, and no high-risk paths (permissions, credentials, build/CI/workflow/agent policy) are modified.
- **evidence**: Full cumulative diff `655a38f45e10ef712a43b27cd86a4110e0d58aca..de396ded3659b2339edde4b51d354413cda262e4` and connected callers (`packages/renderer-canvas2d/src/hit-test.ts`, `packages/renderer-svg/src/hit-test.ts`, `packages/edge-routing/src/index.ts`, `packages/edge-routing/src/contracts.ts`) reviewed; `bun test packages/edge-routing/tests/` (19 pass, 0 fail), `typecheck:self`, `oxlint`, `prettier --check`, `git diff --check`, and independent adversarial accuracy/latency probes all passed at `de396ded3659b2339edde4b51d354413cda262e4`.
- **rollback**: Revert the merge commit (or commits `384954e6..de396ded`) via standard `git revert`. Stateless pure geometry and input validation with no persistent data, schema, or external side effects.