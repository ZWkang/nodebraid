# Verification report

Run: issue-362-r1-20261221 · ZWkang/nodebraid · issue #362

## Reviewed and published source

- Review base: `65c68669ac63fb213c387b4c2b99f540fc5883c4`
- Independently prepared append parent: `65c68669ac63fb213c387b4c2b99f540fc5883c4`
- Published head: `e0277e3d73269d106727a21f74a13c5ff936350e`
- Reviewed local head: `e0277e3d73269d106727a21f74a13c5ff936350e`
- Tree: `59bc815f958fe29f0b4f8e2bcf0a31c809188828`
- Complete binary patch SHA-256: `47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation in packages/plugin-interaction/src/box-selection.ts (which carries a medium path floor) by introducing an IEEE-754 bit-decoding BigInt dyadic fallback, float64 error-bound filters, and 2D SAT intersection for node/edge box selection. Public APIs, contracts, lifecycle ownership, and sensitive boundaries are unchanged, and mathematical/test verification is strong, warranting focused human review of the geometric predicate implementation.
- spec: medium — Modifies public framework implementation under packages/plugin-interaction/src/box-selection.ts (path floor: medium), replacing floating-point Liang-Barsky and direct nodeCenter/rect-bound arithmetic with a guarded float64 fast path and exact BigInt IEEE-754 dyadic 2D SAT fallback. No public API, config schema, export surface, or lifecycle boundary changes, and normal-range box-selection semantics remain backward-compatible, so focused human review of the numerical predicates and fast-path bounds is sufficient.
- packages/plugin-interaction/src/box-selection.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation in packages/plugin-interaction/src/box-selection.ts (which carries a medium path floor) by introducing an IEEE-754 bit-decoding BigInt dyadic fallback, float64 error-bound filters, and 2D SAT intersection for node/edge box selection. Public APIs, contracts, lifecycle ownership, and sensitive boundaries are unchanged, and mathematical/test verification is strong, warranting focused human review of the geometric predicate implementation.

Evidence: Verified commit e0277e3d73269d106727a21f74a13c5ff936350e (base 65c68669ac63fb213c387b4c2b99f540fc5883c4, tree 59bc815f958fe29f0b4f8e2bcf0a31c809188828, patchDigest 47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c) touching packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts; audited caller packages/plugin-interaction/src/select-mode.ts and boundary owners packages/session-api/src/geometry.ts and packages/kernel/src/graph-validation.ts; passed bun test packages/plugin-interaction/tests/ (537 pass), tsgo --noEmit, oxlint, prettier --check, git diff --check, and 4,093 independent exact-oracle fuzz cases (0 mismatches).

Rollback: Revert commit e0277e3d73269d106727a21f74a13c5ff936350e cleanly restores prior packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts with no persisted state, schema, or public contract side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/plugin-interaction/src/box-selection.ts (path floor: medium), replacing floating-point Liang-Barsky and direct nodeCenter/rect-bound arithmetic with a guarded float64 fast path and exact BigInt IEEE-754 dyadic 2D SAT fallback. No public API, config schema, export surface, or lifecycle boundary changes, and normal-range box-selection semantics remain backward-compatible, so focused human review of the numerical predicates and fast-path bounds is sufficient.

Evidence: Verified exact revision identity (base 65c68669ac63fb213c387b4c2b99f540fc5883c4, head e0277e3d73269d106727a21f74a13c5ff936350e, tree 59bc815f958fe29f0b4f8e2bcf0a31c809188828, patchDigest 47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c) on clean worktree across packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts. Confirmed computeBoxSelection is internal (only caller: packages/plugin-interaction/src/select-mode.ts; not exported by packages/plugin-interaction/src/index.ts). Executed bun test packages/plugin-interaction/tests/ (537 pass, 0 fail), bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json (exit 0), git diff --check (clean), all Issue #362 base-vs-head reproductions, 10,000 extreme-coordinate edge + 10,000 node-bounds + 44 near-collinear exact BigInt oracle checks (0 mismatches), and 15,000 normal-range base-vs-head parity checks (0 diffs). Full bun run check remains for agents:run verify.

Rollback: Revert commit e0277e3d73269d106727a21f74a13c5ff936350e on packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts; pure in-memory selection geometry with no persisted state, schema migration, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #362: avoid finite overflow in box-selection edge intersection and nodeCenter

### fix-box-selection-overflow

Avoid finite coordinate overflow/NaN in nodeCenter and segmentIntersectsRect in packages/plugin-interaction/src/box-selection.ts with public-seam regression tests in packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts and full bun run check passing.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review (Round 1) — Issue #362

**Verdict:** `passed`

### Verified Revision Identity
- **Branch:** `feat/issue-362`
- **Base (`HEAD^`):** `65c68669ac63fb213c387b4c2b99f540fc5883c4`
- **Head:** `e0277e3d73269d106727a21f74a13c5ff936350e`
- **Tree:** `59bc815f958fe29f0b4f8e2bcf0a31c809188828`
- **Canonical binary `patchDigest` (SHA-256):** `47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c`
- **Worktree status:** clean (`git status --porcelain=v1` empty; `git diff --check HEAD^ HEAD` clean)
- **Changed files (2):** `packages/plugin-interaction/src/box-selection.ts`, `packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts`

### Acceptance Criteria Trace
| AC | Spec Requirement | Status | Verification Evidence |
| --- | --- | --- | --- |
| AC 1 | `packages/plugin-interaction/src/box-selection.ts` evaluates `nodeCenter` and `segmentIntersectsRect` without `Infinity` / `NaN` overflow on valid finite node coordinates, node sizes, edge waypoints, and `WorldRect`s, preserving normal-range behavior across `'intersect'`, `'contain'`, and `'directional'` modes | **Met** | Replaced unscaled float64 arithmetic with `ExactCoord` (`base + offset * 2^offsetShift`), error-bounded float64 fast path (`[1e-100, 1e100]`, margin `1e-12` >600× worst-case rounding error), and exact IEEE-754 `BigInt` dyadic 2D SAT fallback (`compareCoord`, `orient2dSign`, `segmentIntersectsRect`, `boundsIntersect`, `boundsContain`). Independent verification against an exact `BigInt` rational Liang-Barsky oracle produced `0/10,000` extreme-coordinate edge mismatches (covering `±Number.MAX_VALUE`, `±Number.MIN_VALUE`, subnormals, `-0`, `1e±100` fast-path boundaries, overflowing `nodeCenter`, overflowing `WorldRect`, waypoints), `0/10,000` extreme node-bounds mismatches, `0/44` near-collinear fast-path boundary mismatches, and `0/15,000` normal-range parity diffs vs base across `'intersect'`, `'contain'`, `'directional'`, and waypoint edges. |
| AC 2 | Public-seam regression tests in `packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts` cover spanning diagonal (disjoint + crossing), spanning horizontal/vertical (crossing + disjoint), and overflowing `nodeCenter` (disjoint + crossing + `'contain'`) | **Met** | Added public-seam test (`packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts:732-955`) driving `interactionPlugin` via `pointer.down`/`move`/`up` and reading `session.getSnapshot().selection`. All 3 Issue #362 minimal reproductions fail on base and pass on head: spanning diagonal disjoint (`base: ["e-diag"]` -> `head: []`; note issue #362's parenthetical `(100,90)-(200,120)` actually straddles `y = x` at `(100,100)`, while true disjoint boxes `(1e307,-1e307)-(1e307+1e295,-1e307+1e295)` and `(100,10)-(200,40)` fail on base and pass on head), spanning horizontal crossing (`base: []` -> `head: ["e-horiz"]`), spanning vertical crossing (`base: []` -> `head: ["e-vert"]`), overflowing `nodeCenter` disjoint (`base: ["e-wide"]` -> `head: []`) and crossing (`base: []` -> `head: ["e-neg-poswide"]`), plus `'contain'` exclusion of overflowing `nWideDiag`/`eWideDiag`. 7 of 9 sub-cases (steps 1, 3, 4, 5, 6, 7, 8) fail on base and all 9 pass on head. |
| AC 3 | Full `bun run check` passes | **Deferred to `agents:run verify`** | Read-only checks passed at head: `bun test packages/plugin-interaction/tests/` (`537 pass, 0 fail, 5004 expect()` across 26 files), `bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json` (exit 0), `git diff --check HEAD^ HEAD` (clean). Full workspace `bun run check` remains for `agents:run verify`. |

### Findings & Scope Check
- **Blocking findings:** None (0 missing requirements, 0 wrong implementations, 0 scope creep). Extending `ExactCoord`/`RectBounds` to `boundsIntersect`/`boundsContain` in `packages/plugin-interaction/src/box-selection.ts` avoids `Infinity <= Infinity` overflow on `node.position + node.size` and `rect.x + rect.width`, directly supporting AC 1 with no public API changes (`computeBoxSelection` is internal to `packages/plugin-interaction/src/box-selection.ts`, called only from `packages/plugin-interaction/src/select-mode.ts`).
- **Non-blocking test-strength notes (not AC violations):**
  1. In `packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts:943-945` (extra sub-scale underflow check, step 8), `1e-10 / 1e308 = 1e-318` remains a nonzero subnormal in IEEE-754, so `eUnderflowDiag` in isolation does not false-positive on base for `y ∈ [1e-10, 2e-10]` (step 8 still fails on base due to `eDiag`/`eWideDiag`). Using `y ∈ [1e-17, 2e-17]` (`1e-17 / 1e308 -> 0`) would additionally make `eUnderflowDiag` itself discriminate base (`["e-under"]`) vs head (`[]`); the head implementation already passes true sub-scale underflow (`[]`).
  2. In `packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts:947-951` (step 9), `[0..1.5e308]` guards against half-scaled `nodeCenter` bugs (`0.9e308 <= 1.5e308`), while `[0..Number.MAX_VALUE]` would additionally guard against clamping `nodeCenter` to `Number.MAX_VALUE` (head passes both).

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/plugin-interaction/src/box-selection.ts (path floor: medium), replacing floating-point Liang-Barsky and direct nodeCenter/rect-bound arithmetic with a guarded float64 fast path and exact BigInt IEEE-754 dyadic 2D SAT fallback. No public API, config schema, export surface, or lifecycle boundary changes, and normal-range box-selection semantics remain backward-compatible, so focused human review of the numerical predicates and fast-path bounds is sufficient.",
  "evidence": "Verified exact revision identity (base 65c68669ac63fb213c387b4c2b99f540fc5883c4, head e0277e3d73269d106727a21f74a13c5ff936350e, tree 59bc815f958fe29f0b4f8e2bcf0a31c809188828, patchDigest 47de3193bc3bbe975fffbed413b3e81975f10f25d97f05b71eac497a71be620c) on clean worktree across packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts. Confirmed computeBoxSelection is internal (only caller: packages/plugin-interaction/src/select-mode.ts; not exported by packages/plugin-interaction/src/index.ts). Executed bun test packages/plugin-interaction/tests/ (537 pass, 0 fail), bunx tsgo --noEmit -p packages/plugin-interaction/tsconfig.json (exit 0), git diff --check (clean), all Issue #362 base-vs-head reproductions, 10,000 extreme-coordinate edge + 10,000 node-bounds + 44 near-collinear exact BigInt oracle checks (0 mismatches), and 15,000 normal-range base-vs-head parity checks (0 diffs). Full bun run check remains for agents:run verify.",
  "rollback": "Revert commit e0277e3d73269d106727a21f74a13c5ff936350e on packages/plugin-interaction/src/box-selection.ts and packages/plugin-interaction/tests/auto-pan-axis-lock-box-selection.test.ts; pure in-memory selection geometry with no persisted state, schema migration, or irreversible side effects."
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
