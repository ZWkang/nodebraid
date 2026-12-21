# Verification report

Run: issue-371-r1-20261221 · ZWkang/nodebraid · issue #371

## Reviewed and published source

- Review base: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- Independently prepared append parent: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- Published head: `31dc71102db6f878adb56220015dcfe45b27c92d`
- Reviewed local head: `31dc71102db6f878adb56220015dcfe45b27c92d`
- Tree: `546a7fe01abab95c9c606860ba9708f0a5085766`
- Complete binary patch SHA-256: `62c8f0d6a611c6a784c673b2790655d05eca129386b559d26ef1bb383480f573`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation under packages/renderer-svg/src/ and packages/renderer-canvas2d/src/ (path floor: medium), changing runtime overlay and port geometry overflow behavior across both renderer providers while keeping normal-range projection, public types, and RendererError contracts backwards-compatible.
- spec: medium — Changes modify public framework implementation in packages/renderer-svg/src/ and packages/renderer-canvas2d/src/ (minimum medium path floor under pr-risk) to clamp extreme-coordinate overlay projection and port spacing arithmetic. Normal-range behavior delegates unchanged to worldToScreen and existing intersection/validation logic, with no public API signature, lifecycle, dependency, or workflow changes.
- packages/renderer-canvas2d/src/overlay-geometry.ts: minimum medium risk.
- packages/renderer-canvas2d/src/port-geometry.ts: minimum medium risk.
- packages/renderer-svg/src/overlay-geometry.ts: minimum medium risk.
- packages/renderer-svg/src/port-geometry.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation under packages/renderer-svg/src/ and packages/renderer-canvas2d/src/ (path floor: medium), changing runtime overlay and port geometry overflow behavior across both renderer providers while keeping normal-range projection, public types, and RendererError contracts backwards-compatible.

Evidence: Verified exact revision identity (head 31dc71102db6f878adb56220015dcfe45b27c92d, tree 546a7fe01abab95c9c606860ba9708f0a5085766, patch 62c8f0d6a611c6a784c673b2790655d05eca129386b559d26ef1bb383480f573); passed bun test packages/renderer-svg/tests/ packages/renderer-canvas2d/tests/ (31 pass, 0 fail), oxlint (0 errors), prettier --check, package tsgo --noEmit for both renderers, 32,276 cross-backend extreme numerical parity probes, and 5,408 exact IEEE-754 BigInt verification cases.

Rollback: Clean single-commit revert of 31dc71102db6f878adb56220015dcfe45b27c92d restores prior overlay-geometry.ts and port-geometry.ts behavior and removes the two new unit test files with no schema, persisted state, or API compatibility side effects.

### spec risk: medium

Impact and reasoning: Changes modify public framework implementation in packages/renderer-svg/src/ and packages/renderer-canvas2d/src/ (minimum medium path floor under pr-risk) to clamp extreme-coordinate overlay projection and port spacing arithmetic. Normal-range behavior delegates unchanged to worldToScreen and existing intersection/validation logic, with no public API signature, lifecycle, dependency, or workflow changes.

Evidence: Verified at head 31dc71102db6f878adb56220015dcfe45b27c92d (tree 546a7fe01abab95c9c606860ba9708f0a5085766, patch 62c8f0d6a611c6a784c673b2790655d05eca129386b559d26ef1bb383480f573): bun test packages/renderer-svg/tests/ packages/renderer-canvas2d/tests/ (31 pass, 0 fail), package-level tsgo --noEmit on both renderers (0 errors), oxlint (0 errors), prettier --check on both renderer packages (pass), and a 96-case read-only overflow/negative-zero/parity probe across both renderers. Full bun run check including browser suites remains to be verified by agents:run verify / CI.

Rollback: Revert single commit 31dc71102db6f878adb56220015dcfe45b27c92d (git revert 31dc71102db6f878adb56220015dcfe45b27c92d). Pure in-memory projection math and unit tests only; no persistent state, schema, or irreversible side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #371: avoid uncaught RangeError and overflow in resolveOverlayGeometry across renderer-svg and renderer-canvas2d

### fix-renderer-resolve-overlay-geometry

Guard world-point, screenRect, and worldToScreen projection math in packages/renderer-svg/src/overlay-geometry.ts and packages/renderer-canvas2d/src/overlay-geometry.ts with finite clamping matching computeVisibleWorldRect, add regression tests in both packages, and pass full bun run check.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Verdict: PASSED

### Revision Identity
- `base`: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- `head`: `31dc71102db6f878adb56220015dcfe45b27c92d`
- `tree`: `546a7fe01abab95c9c606860ba9708f0a5085766`
- `patch`: `62c8f0d6a611c6a784c673b2790655d05eca129386b559d26ef1bb383480f573`
- Working tree: clean (`git status --porcelain` empty; `git diff --check` clean).

### What This Change Does
Guards `resolveOverlayGeometryValue` and multi-port `along()` geometry in both `@nodebraid/renderer-svg` and `@nodebraid/renderer-canvas2d` against IEEE-754 finite overflow under extreme coordinates, sizes, zoom, and pan. Normal-range projections keep delegating directly to `worldToScreen` from `@nodebraid/session-api`, while overflow paths recover opposite-sign pan+zoom cancellation accurately or clamp to finite bounds without throwing `RangeError` or leaking `±Infinity`/`NaN`/`-0`.

### Mathematical & Standards Assessment
- **`projectAxisToScreen` / `projectWorldToScreen`**: Mathematically sound. Whenever the exact real result `|coord * zoom + offset| <= Number.MAX_VALUE`, `|coord * zoom| <= 2 * Number.MAX_VALUE`; because `coord` is normal whenever `coord * zoom` overflows, `coord / 2` is exact, so `halfScaled = (coord / 2) * zoom` is guaranteed finite and `(halfScaled + offset / 2) * 2` recovers the finite cancelling coordinate. Whenever `halfScaled` itself overflows, `|coord * zoom| > 2 * Number.MAX_VALUE` while `|offset| <= Number.MAX_VALUE`, so clamping to `sign(coord) * Number.MAX_VALUE` is exact.
- **`clampNonNegativeFinite` & `clampFinite`**: Correctly separates non-negative sizes (`0` preserved for zero-size/unsized nodes and underflow; `+Infinity` clamped to `Number.MAX_VALUE`; `-0` normalized to `0`) from positive-only `clampPositiveFinite`.
- **`resolveOverlayGeometryValue` & `createPointOverlayGeometry`**: Properly guards `position + size / 2`, `size * zoom`, straight-edge endpoint midpoints (`clampFinite(source) / 2 + clampFinite(destination) / 2`, preventing `Infinity + -Infinity = NaN`), and point/port/routed-edge projection. `rectsIntersect` preserves exact ordering when `x + width` overflows to `+Infinity`, and `captureOverlayAnchorTarget` retains `RendererError('INVALID_OVERLAY_TARGET')` untouched.
- **`port-geometry.ts` `along()`**: Keeps bit-for-bit identical `(extent * (index + 1)) / (count + 1)` when `extent * (index + 1)` is finite, falling back to `extent * ((index + 1) / (count + 1))` when intermediate scaling overflows.

### Blocking Findings
None.

### Non-Blocking Observations
1. Redundant halving on finite-`scaled` overflow branch in `projectAxisToScreen` produces identical clamping to `clampFinite(direct)`.
2. Negative-coordinate and `zoom > 2` overflow branches and explicit `code === 'INVALID_OVERLAY_TARGET'` assertions were independently verified via numerical probes and browser tests.

### Verification Executed
- Revision identity verified at `head` `31dc71102db6f878adb56220015dcfe45b27c92d`, `tree` `546a7fe01abab95c9c606860ba9708f0a5085766`, `patch` `62c8f0d6a611c6a784c673b2790655d05eca129386b559d26ef1bb383480f573`.
- `bun test packages/renderer-svg/tests/ packages/renderer-canvas2d/tests/`: **31 pass, 0 fail** (598 `expect()` calls across 8 files).
- `bunx oxlint` on all 6 changed files: **0 warnings, 0 errors**.
- `bunx prettier --check` on all 6 changed files: **passed**.
- `bunx tsgo --noEmit -p packages/renderer-svg/tsconfig.json` and `packages/renderer-canvas2d/tsconfig.json`: **0 errors** each.
- Read-only numerical & parity probes: 32,276 cross-backend extreme combinations (0 parity differences, 0 `-0`) and 5,408 exact BigInt rational comparisons on `projectAxisToScreen` (0 mismatches).

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Verdict: PASSED

### Revision Identity
- `base`: `d5574b11ff0aec1e105822e7b585cc02edafe7df`
- `head`: `31dc71102db6f878adb56220015dcfe45b27c92d`
- `tree`: `546a7fe01abab95c9c606860ba9708f0a5085766`
- `patch`: `62c8f0d6a611c6a784c673b2790655d05eca129386b559d26ef1bb383480f573`
- Working tree: clean; single commit `fix(renderers): guard resolveOverlayGeometry against overflow` (`Refs #371`).

### Criterion-by-Criterion Compliance Checklist
- **AC 1 — Finite clamping for `node`, `edge-label`, and `port` overlay geometry across both renderers**: **PASS** — Both `packages/renderer-svg` and `packages/renderer-canvas2d` guard node center/size/projection, straight/routed/port edge-label midpoint and projection, and multi-port `along()` spacing plus right/bottom port projection without throwing `RangeError` or emitting `Infinity`/`NaN`, with exact SVG/Canvas2D parity.
- **AC 2 — Preserve normal-range `worldToScreen`, `visible`, negative-zero normalization, and `INVALID_OVERLAY_TARGET`**: **PASS** — Normal-range projections delegate directly to `worldToScreen`, fallback helpers normalize `-0` to `+0`, `visible` intersection and `captureOverlayAnchorTarget` (`INVALID_OVERLAY_TARGET`) are untouched.
- **AC 3 — Regression tests in both `packages/renderer-svg/tests/` and `packages/renderer-canvas2d/tests/`**: **PASS** — Matching `overlay-geometry.test.ts` suites added in both packages.
- **AC 4 — Full `bun run check` passes**: **DEFERRED TO VERIFY/CI** — Executed by managed `agents:run verify` and CI.

### Blocking Findings
None.

### Non-Blocking Observations
1. Pan-overflow scenario in unit tests asserts directly on `node`; `edge-label` and `port` share `projectWorldToScreen` and passed the cross-renderer probe.
2. New unit tests assert `toThrow(RendererError)` without checking `error.code` or `Object.is(value, -0)`; both invariants are preserved and passed the cross-renderer probe.

### Verification Executed
- Revision identity verified.
- `bun test packages/renderer-svg/tests/ packages/renderer-canvas2d/tests/`: **31 pass, 0 fail** (598 assertions across 8 files).
- `bunx tsgo --noEmit` on both renderer packages: **0 errors**.
- `bunx oxlint`: **0 errors** (0 warnings in changed files).
- `bunx prettier --check packages/renderer-svg/ packages/renderer-canvas2d/`: **pass**.
- Read-only cross-renderer probe: **96/96 cases passed** with exact SVG/Canvas2D parity.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
