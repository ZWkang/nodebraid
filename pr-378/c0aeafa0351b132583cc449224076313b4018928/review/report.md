# Verification report

Run: issue-372-r1-20261221 · ZWkang/nodebraid · issue #372

## Reviewed and published source

- Review base: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- Independently prepared append parent: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- Published head: `c0aeafa0351b132583cc449224076313b4018928`
- Reviewed local head: `c0aeafa0351b132583cc449224076313b4018928`
- Tree: `416e539a7c8b1cfebcd32ae13ea7715c4e1e7060`
- Complete binary patch SHA-256: `e457b15c3e535a5b26def8d871ed10eba8d25332c0e088d43290bf33eb3671f1`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation in packages/session-api/src/geometry.ts (which carries a medium path floor under pr-risk) to change numeric edge-case behavior in zoomViewportAtPoint and zoomViewportAtCenter. Public signatures, error types, immutability, and ADR-0018/ADR-0112 contracts remain backward-compatible, with no permissions, persistence, lifecycle, or build/workflow policy changes.
- spec: medium — Modifies public framework implementation in packages/session-api/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) to replace intermediate world-coordinate zoom offset computation with a multi-branch IEEE-754 overflow/underflow-safe formula backing zoomViewportAtPoint and zoomViewportAtCenter. Public signatures, ADR-0018/ADR-0112 contracts, ZoomLimits clamping, and non-finite RangeError semantics remain compatible, with no breaking changes or sensitive workflow/build/permission edits.
- packages/session-api/src/geometry.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation in packages/session-api/src/geometry.ts (which carries a medium path floor under pr-risk) to change numeric edge-case behavior in zoomViewportAtPoint and zoomViewportAtCenter. Public signatures, error types, immutability, and ADR-0018/ADR-0112 contracts remain backward-compatible, with no permissions, persistence, lifecycle, or build/workflow policy changes.

Evidence: Verified clean revision identity (head c0aeafa0351b132583cc449224076313b4018928, tree 416e539a7c8b1cfebcd32ae13ea7715c4e1e7060, patch c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605). Passed bun test packages/session-api/tests (18/18, 206 assertions), oxlint (0 warnings/errors), prettier --check, tsgo --noEmit on packages/session-api/tsconfig.json, and read-only exact BigInt rational stress verification across 796,250 grid cases and 35 targeted edge cases. Full monorepo build and cross-package suites remain to be confirmed by managed verification and CI.

Rollback: Revert commit c0aeafa0351b132583cc449224076313b4018928 (packages/session-api/src/geometry.ts and packages/session-api/tests/geometry.test.ts). Rollback is purely stateless code revert with no data migration, schema, or persistent side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation in packages/session-api/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) to replace intermediate world-coordinate zoom offset computation with a multi-branch IEEE-754 overflow/underflow-safe formula backing zoomViewportAtPoint and zoomViewportAtCenter. Public signatures, ADR-0018/ADR-0112 contracts, ZoomLimits clamping, and non-finite RangeError semantics remain compatible, with no breaking changes or sensitive workflow/build/permission edits.

Evidence: Verified exact revision c0aeafa0351b132583cc449224076313b4018928 (tree 416e539a7c8b1cfebcd32ae13ea7715c4e1e7060, patch c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605) against Issue #372 spec: packages/session-api/tests passed (18/18 tests, 206 assertions), tsgo --noEmit passed for packages/session-api, all Issue #372 reproductions and Round 3 subnormal-world cases for both zoomViewportAtPoint and zoomViewportAtCenter verified exact, and a 4,326,400-case exact BigInt rational oracle check observed 0 throw mismatches, 0 precision mismatches, and 0 negative-zero violations. Full bun run check remains to be verified in agents:run verify.

Rollback: Revert commit c0aeafa0351b132583cc449224076313b4018928 cleanly with git revert to restore the prior computeZoomViewportAtPoint implementation and tests; pure stateless geometry functions with no persisted state, schema, or external side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #372: avoid intermediate world-coordinate overflow and underflow in zoomViewportAtPoint and zoomViewportAtCenter

### fix-session-api-zoom-at-point

Compute zoomed viewport offsets in computeZoomViewportAtPoint using ratio = nextZoom / current.zoom without intermediate worldX/worldY overflow or underflow, add regression tests in packages/session-api/tests/geometry.test.ts, and pass full bun run check.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards Review (Round 3) — Issue #372

### 1. Verdict
`PASSED` (Ship.)

### 2. Verified Revision Identity
- **base**: `d5574b11ff0aec1e105822e7b585cc02edafe7df` (verified via `git merge-base`)
- **parent**: `d5574b11ff0aec1e105822e7b585cc02edafe7df` (verified via `git rev-parse HEAD^`)
- **head**: `c0aeafa0351b132583cc449224076313b4018928` (verified via `git rev-parse HEAD`)
- **tree**: `416e539a7c8b1cfebcd32ae13ea7715c4e1e7060` (verified via `git rev-parse HEAD^{tree}`)
- **patch (SHA-256)**: `c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605` (verified via `git diff --binary <base>..HEAD | shasum -a 256`)
- **working tree**: clean (`git status --short --untracked-files=all` and `git diff --check <base>..HEAD` both empty)
- **changed files**: `packages/session-api/src/geometry.ts`, `packages/session-api/tests/geometry.test.ts` (+167 / -4)

### 3. Review Summary & Findings

**What this change does:** Replaces the intermediate world-coordinate division inside `computeZoomViewportAtPoint` (`packages/session-api/src/geometry.ts:L188-L225`) with a pure helper `zoomAxisOffset` so `zoomViewportAtPoint` and `zoomViewportAtCenter` compute finite ADR-0018 zoom offsets without spurious overflow, underflow, or subnormal precision loss, while still rejecting genuinely overflowing results with `RangeError`.

**Round 2 fix & boundary verification:**
- **Subnormal `world` fix (`geometry.ts:L206-L208`)**: `Number.isFinite(world) && Math.abs(world) >= MIN_NORMAL_NUMBER ? world * nextZoom : (diff * nextZoom) / currentZoom` resolves Round 2's blocking bug. When `world` overflows or is subnormal/zero in either the subnormal-ratio (`ratio < 2^-1022`) or overflowing-ratio (`ratio === Infinity`) regime, `diff * nextZoom` stays strictly normal whenever the exact output is finite and non-underflowing (`> 2^-106`), avoiding intermediate precision collapse and overflow.
- **Simplified finite-`scaled` return path (`geometry.ts:L209`)**: `return Number.isFinite(scaled) ? anchor - scaled : Number.POSITIVE_INFINITY;` is sound. In Branch 2, `scaled` never overflows under `ratio < MIN_NORMAL_NUMBER` (`|scaled| < 4`); under `ratio === Infinity`, canceling `|scaled| >= 2^1024 - 2^970` back into `[-Number.MAX_VALUE, Number.MAX_VALUE]` would require `|anchor| >= 2^970`, forcing `|diff| >= 2^917` (as `anchor !== current`) and `|diff| * ratio > 2^1940`.
- **Other numeric branches**: `MIN_NORMAL_NUMBER === 2 ** -1022` verified. `anchor === current` returns `anchor`. Branch 1 (`ratio` finite and `>= MIN_NORMAL_NUMBER`) handles finite `diff` + finite `scaled`, `halfScaled` cancellation (`MAX < |scaled| <= 2 * MAX`), and overflowing `diff` via `anchor * (1 - ratio) + current * ratio` (convex when `ratio < 1`; same-sign terms when `ratio > 1`; `ratio !== 1` guaranteed since `nextZoom !== currentZoom`). Branch 2 with overflowing `diff` returns `anchor` when `ratio < MIN_NORMAL_NUMBER` (`|anchor| >= 2^970`, so `0.5 * ulp(anchor) >= 2^917 >> 8 > |diff * ratio|`, bit-exact) and `+Infinity` when `ratio === Infinity`.
- **Contracts, `-0` normalization, immutability, error boundaries**: Both `zoomViewportAtPoint` and `zoomViewportAtCenter` keep single-read boundary capture (`captureViewport`, `capturePoint`, `captureTargetSize`, `captureZoomLimits`), preserve `TypeError`/`RangeError` validation, pass both computed axes through `assertFinite` (which rejects non-finite outputs with `RangeError` and normalizes `-0` to `0`), and return `Object.freeze({ x, y, zoom })`. Connected callers (`packages/session-api/src/index.ts`, `packages/core`, `tests/boundary-reads.test.ts`, declaration checks) remain compatible.
- **Documented standards & smell baseline**: Conforms to ADR-0018, ADR-0112, `principle-boundary-discipline`, `principle-fix-root-causes`, `principle-laziness-protocol`, and `principle-test-behavior-not-implementation`. O(1) constant-time hot path with no extra allocations.

**Blocking findings:** None.

**Non-blocking notes (judgement calls):**
- `packages/session-api/tests/geometry.test.ts:L216-L355` groups five scenario categories into a single 140-line `test(...)` block (consistent with existing file style) and does not include a dedicated case for the Branch 2 overflowing-`diff` + subnormal-`ratio` early return (`anchor`), though that branch is proven bit-exact and verified in adversarial BigInt checks.
- **Not checked (read-only scope):** Full workspace build, declaration artifact check against rebuilt `dist/`, and cross-package tests such as `tests/boundary-reads.test.ts` (which requires built workspace artifacts like `@nodebraid/adapter-react` not built in this read-only review); deferred to managed `agents:run verify` / CI.

### 4. Exact Commands Run and Observed Results
All commands were executed read-only from the review worktree root:
1. `git status --short --untracked-files=all` -> exit 0, empty output (clean working tree; re-checked after all checks).
2. `git rev-parse HEAD && git rev-parse HEAD^ && git rev-parse 'HEAD^{tree}' && git merge-base d5574b11ff0aec1e105822e7b585cc02edafe7df HEAD` -> exit 0, exact match to expected `head`, `parent`, `tree`, and `base`.
3. `git diff --binary d5574b11ff0aec1e105822e7b585cc02edafe7df..HEAD | shasum -a 256` -> exit 0, `c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605  -`.
4. `git diff --check d5574b11ff0aec1e105822e7b585cc02edafe7df..HEAD` -> exit 0, no whitespace/conflict issues.
5. `bun test packages/session-api/tests` -> exit 0, 18 pass / 0 fail (206 `expect()` calls across `index.test.ts` and `geometry.test.ts`).
6. `bunx oxlint packages/session-api/src/geometry.ts packages/session-api/tests/geometry.test.ts` -> exit 0, 0 warnings and 0 errors (96 rules).
7. `bunx prettier --check packages/session-api/src/geometry.ts packages/session-api/tests/geometry.test.ts` -> exit 0, all matched files use Prettier code style.
8. `bunx tsgo --noEmit -p packages/session-api/tsconfig.json` -> exit 0, no type errors.
9. `bun test tests/boundary-reads.test.ts` -> exit 1 (`Cannot find module '@nodebraid/adapter-react'` because unbuilt workspace artifacts are absent in this read-only worktree; source-level single-read boundary capture was inspected directly in `geometry.ts` and `tests/boundary-reads.test.ts`).
10. Read-only in-memory `bun -e` exact BigInt dyadic-rational verification against `packages/session-api/src/geometry.ts`:
    - 796,250 grid combinations across normal/subnormal/extreme coordinates and zooms: 0 precision collapses, 0 missed overflows, 0 `-0` leaks, 0 unfrozen objects; only 3 throws at the exact `Number.MAX_VALUE` 1-ULP rounding boundary (`cz=3, nz=Number.MAX_VALUE` and `cur=1e308, anc=2**970, cz=1e308, nz=Number.MAX_VALUE`).
    - 35 targeted boundary cases across both `zoomViewportAtPoint` and `zoomViewportAtCenter` (subnormal `world`, subnormal `ratio`, subnormal `currentZoom`, overflowing `diff`, `halfScaled` cancellation, `-0` inputs, `MIN_NORMAL_NUMBER === 2 ** -1022`): 0 errors.

### 5. Risk Assessment (`pr-risk`)
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation in packages/session-api/src/geometry.ts (which carries a medium path floor under pr-risk) to change numeric edge-case behavior in zoomViewportAtPoint and zoomViewportAtCenter. Public signatures, error types, immutability, and ADR-0018/ADR-0112 contracts remain backward-compatible, with no permissions, persistence, lifecycle, or build/workflow policy changes.",
    "evidence": "Verified clean revision identity (head c0aeafa0351b132583cc449224076313b4018928, tree 416e539a7c8b1cfebcd32ae13ea7715c4e1e7060, patch c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605). Passed bun test packages/session-api/tests (18/18, 206 assertions), oxlint (0 warnings/errors), prettier --check, tsgo --noEmit on packages/session-api/tsconfig.json, and read-only exact BigInt rational stress verification across 796,250 grid cases and 35 targeted edge cases. Full monorepo build and cross-package suites remain to be confirmed by managed verification and CI.",
    "rollback": "Revert commit c0aeafa0351b132583cc449224076313b4018928 (packages/session-api/src/geometry.ts and packages/session-api/tests/geometry.test.ts). Rollback is purely stateless code revert with no data migration, schema, or persistent side effects."
  }
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Independent Spec Review (Round 3) — Issue #372

### 1. Verdict
`PASSED`

### 2. Verified Revision Identity
All fields match the expected revision identity with a clean working tree:
- `base`: `d5574b11ff0aec1e105822e7b585cc02edafe7df` (verified via `git merge-base d5574b11ff0aec1e105822e7b585cc02edafe7df HEAD`)
- `parent`: `d5574b11ff0aec1e105822e7b585cc02edafe7df` (`git rev-parse HEAD^`)
- `head`: `c0aeafa0351b132583cc449224076313b4018928` (`git rev-parse HEAD`)
- `tree`: `416e539a7c8b1cfebcd32ae13ea7715c4e1e7060` (`git rev-parse 'HEAD^{tree}'`)
- `patch`: `c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605` (`git diff --binary d5574b11ff0aec1e105822e7b585cc02edafe7df..HEAD | shasum -a 256`)
- Working tree: clean (`git status --short` empty, `git diff --check` clean)
- Changed files: `packages/session-api/src/geometry.ts`, `packages/session-api/tests/geometry.test.ts` (1 commit: `fix(session-api): avoid intermediate zoom offset overflow and underflow`)

### 3. Criterion-by-Criterion Compliance Checklist
- **AC 1 — Ratio-based offset computation with overflow/underflow-safe fallbacks in `computeZoomViewportAtPoint` (`packages/session-api/src/geometry.ts`)**: **PASS**
  - Introduces private helper `zoomAxisOffset` using `ratio = nextZoom / currentZoom` with `MIN_NORMAL_NUMBER = 2.2250738585072014e-308`:
    - Preserves `anchor === current` fast path before ratio division.
    - For finite normal `ratio >= MIN_NORMAL_NUMBER` and finite `diff = anchor - current`, computes `anchor - diff * ratio`, falling back to half-scaling `(anchor / 2 - (diff / 2) * ratio) * 2` when `diff * ratio` overflows (mathematically guaranteed finite whenever the true offset is finite since `|diff * ratio| <= |anchor| + |offset| <= 2 * MAX_VALUE`).
    - For finite normal `ratio >= MIN_NORMAL_NUMBER` and overflowing `diff`, uses `anchor * (1 - ratio) + current * ratio` (bounded in both `ratio < 1` opposite-sign and `ratio > 1` same-sign finite regimes).
    - For overflowing or subnormal/underflowing `ratio`, handles overflowing `diff` accurately (`anchor` when `ratio < MIN_NORMAL_NUMBER`, `Infinity` when `ratio` overflows), and for finite `diff` checks `Number.isFinite(world) && Math.abs(world) >= MIN_NORMAL_NUMBER` before using `world * nextZoom`, otherwise computing `(diff * nextZoom) / currentZoom`.
  - **Round 3 subnormal-`world` precision fix verified**: guarding `Math.abs(world) >= MIN_NORMAL_NUMBER` eliminates the 33% relative error that previously occurred when `ratio` overflowed or underflowed and `world = diff / currentZoom` rounded in the subnormal range before multiplying by `nextZoom` (verified 0 relative error on both Round 3 test inputs and 0 mismatches across a 4,326,400-combination exact BigInt rational oracle grid).
- **AC 2 — Preserve normal-range behavior, `-0` normalization, `ZoomLimits` clamping, frozen output, and explicit `RangeError` on truly non-finite outputs**: **PASS**
  - `clampZoom(current.zoom * factor, limits)`, the `nextZoom === current.zoom` early return, `assertFinite(..., 'Viewport.x'/'Viewport.y')` (which normalizes `-0` to `0` and throws `RangeError` on non-finite values), and `Object.freeze({ x, y, zoom })` are all preserved.
  - All 4 Issue #372 reproduction snippets match expected outputs; true output overflow and zoom overflow/underflow still throw `RangeError`.
- **AC 3 — Regression tests in `packages/session-api/tests/geometry.test.ts` for both `zoomViewportAtPoint` and `zoomViewportAtCenter`**: **PASS**
  - Covers small zoom (`1e-308`), opposite-sign anchor/offset (including cancellation to `+0`, frozen output, half-scaling), large zoom (`1e308`) underflow, extreme ratio overflow/underflow, subnormal `ratio`, subnormal `currentZoom`, `anchor === current` preservation, true output overflow `RangeError`, and Round 3 subnormal-`world` precision regression tests for both `zoomViewportAtPoint` (`subnormalWorldNormal`) and `zoomViewportAtCenter` (`subnormalWorldCenter`, including frozen check).
- **AC 4 — Full `bun run check` passes**: **DEFERRED TO VERIFY STEP (READ-ONLY REVIEW SCOPE)**
  - Not executed by this read-only reviewer because full `bun run check` writes workspace `dist/` build artifacts; must be confirmed by `agents:run verify` / CI on this exact revision (`c0aeafa0351b132583cc449224076313b4018928`).

### 4. Findings & Scope Check
- **Blocking findings**: None.
- **Scope creep**: None (diff is strictly confined to `zoomAxisOffset` / `computeZoomViewportAtPoint` in `packages/session-api/src/geometry.ts` and corresponding regression tests in `packages/session-api/tests/geometry.test.ts`; no public API signature or contract changes).
- **Non-blocking notes**:
  - Read-only `bun test tests/boundary-reads.test.ts` cannot run in an unbuilt worktree (requires built workspace declarations such as `@nodebraid/adapter-react`); full repo verification remains gated on `agents:run verify` (`bun run check`).

### 5. Exact Commands Run & Observed Results
All commands ran inside the reviewed worktree at `c0aeafa0351b132583cc449224076313b4018928` without modifying any files:
1. `git rev-parse HEAD HEAD^ 'HEAD^{tree}' && git merge-base d5574b11ff0aec1e105822e7b585cc02edafe7df HEAD && git diff --binary d5574b11ff0aec1e105822e7b585cc02edafe7df..HEAD | shasum -a 256 && git diff --check && git status --short`
   - Exit 0; confirmed exact `head`, `parent`, `tree`, `base`, and `patch` SHA-256, zero whitespace/conflict issues, and clean working tree.
2. `bun test packages/session-api/tests/geometry.test.ts`
   - Exit 0; `17 pass, 0 fail` (`205 expect() calls`).
3. `bun test packages/session-api/tests`
   - Exit 0; `18 pass, 0 fail` across 2 files (`206 expect() calls`).
4. `bunx tsgo --noEmit -p packages/session-api/tsconfig.json`
   - Exit 0; zero type errors.
5. In-memory read-only `bun -e` verification against an exact BigInt rational arithmetic oracle across 4,326,400 combinations of extreme/subnormal/normal/opposite-sign `anchor`, `current`, `currentZoom`, and `nextZoom` values, plus all 4 Issue #372 reproductions and all `zoomAxisOffset` branches (`halfScaled`, non-finite `diff` with `ratio > 1` / `< MIN_NORMAL_NUMBER` / `Infinity`, subnormal `world`, subnormal `ratio` + subnormal `world`, zoom overflow/underflow):
   - Exit 0; `4326400` tested, `0` negative-zero violations, `0` throw mismatches, `0` precision mismatches; Round 3 subnormal-`world` relative error reduced from `0.33` to `0` for both `zoomViewportAtPoint` and `zoomViewportAtCenter`.

### 6. PR Risk Assessment (`pr-risk`)
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation in packages/session-api/src/geometry.ts (which carries a mandatory medium path floor under pr-risk) to replace intermediate world-coordinate zoom offset computation with a multi-branch IEEE-754 overflow/underflow-safe formula backing zoomViewportAtPoint and zoomViewportAtCenter. Public signatures, ADR-0018/ADR-0112 contracts, ZoomLimits clamping, and non-finite RangeError semantics remain compatible, with no breaking changes or sensitive workflow/build/permission edits.",
    "evidence": "Verified exact revision c0aeafa0351b132583cc449224076313b4018928 (tree 416e539a7c8b1cfebcd32ae13ea7715c4e1e7060, patch c71b95c01ea9b760b93d0dc911aa37fae6ea6d8ff19c09a0d1b495e095af8605) against Issue #372 spec: packages/session-api/tests passed (18/18 tests, 206 assertions), tsgo --noEmit passed for packages/session-api, all Issue #372 reproductions and Round 3 subnormal-world cases for both zoomViewportAtPoint and zoomViewportAtCenter verified exact, and a 4,326,400-case exact BigInt rational oracle check observed 0 throw mismatches, 0 precision mismatches, and 0 negative-zero violations. Full bun run check remains to be verified in agents:run verify.",
    "rollback": "Revert commit c0aeafa0351b132583cc449224076313b4018928 cleanly with git revert to restore the prior computeZoomViewportAtPoint implementation and tests; pure stateless geometry functions with no persisted state, schema, or external side effects."
  }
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
