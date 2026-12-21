# Verification report

Run: issue-400-r1-20261221 · ZWkang/nodebraid · issue #400

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `1214763c942a864c32b8caf96bfa27b8135b69d4`
- Reviewed local head: `1214763c942a864c32b8caf96bfa27b8135b69d4`
- Tree: `95cc6263ab6c32315e251fe981e6aa6189069718`
- Complete binary patch SHA-256: `339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public package implementation under packages/renderer-svg/src/ (path floor: medium), changing SVG viewport transform composition/formatting in target-mapping.ts and svg-renderer.ts plus Array rejection semantics in svg-config.ts. No public TypeScript exports, lifecycle ownership, permissions, or build/workflow configs change, and normal finite inputs take unchanged fast paths, but custom IEEE 754 scaled-float math and SVG transform formatting warrant focused human review.
- spec: medium — Modifies public framework implementation under packages/renderer-svg/src/ (medium path floor). Changes viewport transform composition and SVG matrix formatting on every SVG render via custom ScaledFloat overflow/underflow math on extreme inputs, and tightens array rejection in SVG config validation while keeping normal-range behavior and public TypeScript exports unchanged. No destructive state, permission, build/policy, or breaking public contract changes.
- packages/renderer-svg/src/svg-config.ts: minimum medium risk.
- packages/renderer-svg/src/svg-renderer.ts: minimum medium risk.
- packages/renderer-svg/src/target-mapping.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public package implementation under packages/renderer-svg/src/ (path floor: medium), changing SVG viewport transform composition/formatting in target-mapping.ts and svg-renderer.ts plus Array rejection semantics in svg-config.ts. No public TypeScript exports, lifecycle ownership, permissions, or build/workflow configs change, and normal finite inputs take unchanged fast paths, but custom IEEE 754 scaled-float math and SVG transform formatting warrant focused human review.

Evidence: Verified at head 1214763c942a864c32b8caf96bfa27b8135b69d4 (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, tree 95cc6263ab6c32315e251fe981e6aa6189069718, patch sha256 339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25): inspected all 4 changed files plus connected callers in packages/renderer-svg/src/ and parity config in packages/renderer-canvas2d/src/canvas2d-config.ts; ran bun test packages/renderer-svg/tests (34 pass, 0 fail), bun run --filter '@nodebraid/renderer-svg' typecheck:self, oxlint (0 errors/warnings), prettier --check, git diff --check, and float64 boundary stress checks. Browser suites and full bun run check were not run in this read-only review.

Rollback: Revert commit 1214763c942a864c32b8caf96bfa27b8135b69d4 cleanly with git revert; changes are purely in-memory SVG transform math and synchronous config validation with no persisted state, schema migrations, or external side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/renderer-svg/src/ (medium path floor). Changes viewport transform composition and SVG matrix formatting on every SVG render via custom ScaledFloat overflow/underflow math on extreme inputs, and tightens array rejection in SVG config validation while keeping normal-range behavior and public TypeScript exports unchanged. No destructive state, permission, build/policy, or breaking public contract changes.

Evidence: Reviewed complete diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..1214763c942a864c32b8caf96bfa27b8135b69d4 (tree 95cc6263ab6c32315e251fe981e6aa6189069718, patch sha256 339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25) across packages/renderer-svg/src/{svg-config,svg-renderer,target-mapping}.ts and packages/renderer-svg/tests/target-mapping-and-config.test.ts. Verified bun test packages/renderer-svg/tests (34 pass, 0 fail, 505 expect calls), bun run --filter '@nodebraid/renderer-svg' typecheck:self (pass), and independent bun -e probes covering all Issue #400 reproductions, 4,752+ matrix/viewport combinations, extreme aspect overflow/underflow, and all config array sites. Full bun run check including browser contract tests remains to be verified in the delivery verify step.

Rollback: Revert commit 1214763c942a864c32b8caf96bfa27b8135b69d4 (single isolated commit touching 4 files in packages/renderer-svg); stateless math and config validation only, with no persistent state, schema, or external side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #400: fix(renderer-svg): guard viewport matrix formatting/composition overflow-underflow and reject array config objects consistently

### fix-target-mapping-and-config

formatSvgMatrix and viewport matrix composition in packages/renderer-svg/src/{target-mapping,svg-renderer}.ts stay finite and non-singular across extreme zoom/pan/localToUser values while preserving normal 12-decimal noise rounding; svg-config.ts rejects Array inputs for config, edges, input, and input.<channel> with INVALID_CONFIG '... must be an object.'.

Dependencies: none

### add-renderer-svg-tests

Unit regression tests in packages/renderer-svg/tests/ cover matrix formatting/composition and array config rejection and pass targeted and full checks.

Dependencies: fix-target-mapping-and-config

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Verdict

**PASSED**

### Verified Review Identity
- Base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches merge-base)
- Head: `1214763c942a864c32b8caf96bfa27b8135b69d4`
- Tree: `95cc6263ab6c32315e251fe981e6aa6189069718`
- Patch SHA-256: `339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25`
- Working tree: clean
- Changed files: `packages/renderer-svg/src/svg-config.ts`, `packages/renderer-svg/src/svg-renderer.ts`, `packages/renderer-svg/src/target-mapping.ts`, `packages/renderer-svg/tests/target-mapping-and-config.test.ts`

---

## Standards + Ponytail Review

**What this change does:** Replaces inline SVG viewport matrix multiplication in `packages/renderer-svg/src/svg-renderer.ts` with `composeViewportMatrix` and hardens `formatSvgMatrix` in `packages/renderer-svg/src/target-mapping.ts` so extreme zoom, pan, or opposing-sign translations stay finite and invertible without producing `Infinity`, `NaN`, or singular zero matrices. It also updates `isRecord` in `packages/renderer-svg/src/svg-config.ts` to reject `Array` values uniformly (removing duplicate `Array.isArray` checks and aligning top-level `config`, `edges`, `input`, and channel policies with `@nodebraid/renderer-canvas2d`).

### Blocking Findings
None.

- **Documented standards & principles:** Conforms to `AGENTS.md`, `CONTEXT.md`, `principle-boundary-discipline`, `principle-laziness-protocol`, `principle-fix-root-causes`, and `principle-test-behavior-not-implementation`. Pure matrix composition stays in `packages/renderer-svg/src/target-mapping.ts` with `@internal` scope and no public export changes in `packages/renderer-svg/src/index.ts`. Centralizing `!Array.isArray(value)` in `isRecord` gives one authority for non-array object checks across `svg-config.ts`; every caller (`config`, `target`, `ownerDocument`, `ownerWindow`, `edgeConfig`, `background`, `viewportCulling`, `input`, `policy`) was checked and DOM `SVGSVGElement`/`Document`/`WindowProxy` objects are never JS arrays (`Array.isArray` is `false`).
- **Expected load & performance:** Interactive pan/zoom updates run per pointer/wheel frame on normal finite viewports. Both `composeLinearScale` and `composeAffineOffset` take zero-allocation native float64 fast paths on all normal inputs and only allocate `ScaledFloat` structures on overflow or axis-underflow edge cases.
- **IEEE 754 math stress-check:** Verified `frexp`, `mulScaled`, `addScaled`, `divScaledAbs`, `ldexpClamped`, `composeLinearScale`, `composeAffineOffset`, and `formatSvgMatrix` across `±0`, `Number.MIN_VALUE`, `2**-1022` normal/subnormal boundaries, non-power-of-2 ratios (`0.3`, `0.7`, `1/7`), extreme aspect ratios (`MAX_VALUE / MIN_VALUE`), rotations/shears, 2- and 3-term opposing-sign overflow cancellations, and `formatMatrixNumber` boundaries (`1e-12`, `1e-6`, `MAX_SAFE_INTEGER / 1e12`, `1e297`, `MAX_VALUE`). All finite invertible target matrices and positive finite zooms produce finite, non-`-0`, valid SVG `matrix(...)` strings without axis collapse, and preserve exact prior formatting for normal `[1e-6, 1e296]` values.

### Non-Blocking Findings (Nice to have)

1. **`composeLinearScale` scales finite sibling entries to `Number.MAX_VALUE` if an internal caller passes `NaN`** (`packages/renderer-svg/src/target-mapping.ts:L138-181`)
   - **What this is:** The slow path clamps inputs with `clampFinite` and then picks a uniform scale factor when raw multiplication overflows or an axis underflows.
   - **Problem:** `overflowed` is set for any `!Number.isFinite(raw*)` including `NaN`. If an internal caller passes `{ a: Number.NaN, b: 0, c: 0, d: 1, e: 0, f: 0 }` with `zoom: 1`, `sA` becomes `0`, `maxEntry` is `1`, and `if (overflowed) factor = capFactor` scales `d` from `1` up to `Number.MAX_VALUE` (`1.7976931348623157e+308`). (Unreachable via `createSvgRenderer` because `readTargetMetrics` and session/interaction validators reject non-finite inputs at their boundaries.)
   - **Fix:** Gate downscaling on `compareScaledAbs(maxEntry, MAX_SCALED) > 0` (and only lift when `axisUnderflowed` and `compareScaledAbs(minAxis, MIN_SCALED) < 0`, otherwise keep factor `1`), or rely on the finite-input precondition instead of calling `clampFinite` inside `composeLinearScale`.
   - **If we skip it:** No effect on public `createSvgRenderer` callers; only direct calls to the `@internal` helper with malformed `NaN` matrices see inflated finite siblings.

2. **Redundant `ldexpClamped` call inside `addScaled`** (`packages/renderer-svg/src/target-mapping.ts:L269-271`)
   - **What this is:** `addScaled` aligns the smaller mantissa `lo.m` by shifting it right by `diff` bits before adding to `hi.m`.
   - **Problem:** Because line 270 already returned for `diff > 60` and `lo.m` is already normalized in `[0.5, 1)`, `-diff` is always in `[-60, 0]`; calling `ldexpClamped(lo.m, -diff)` unnecessarily re-runs `frexp` and exponent range checks on the slow path.
   - **Fix:** Replace `ldexpClamped(lo.m, -diff)` with `lo.m * 2 ** -diff`.
   - **If we skip it:** Slightly more work on rare overflow-cancellation paths, no correctness impact.

**Verdict:** Ship.
**Checks executed at `1214763c942a864c32b8caf96bfa27b8135b69d4`:**
- `bun test packages/renderer-svg/tests`: 34 pass, 0 fail (505 expect() calls across 7 files)
- `bun run --filter '@nodebraid/renderer-svg' typecheck:self`: pass
- `bunx oxlint packages/renderer-svg/src/svg-config.ts packages/renderer-svg/src/svg-renderer.ts packages/renderer-svg/src/target-mapping.ts packages/renderer-svg/tests/target-mapping-and-config.test.ts`: 0 warnings, 0 errors
- `bunx prettier --check` on all 4 changed files: pass
- `git diff --check 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..HEAD`: pass
- Ad-hoc read-only Bun stress tests across extreme float64 matrices, viewports, non-power-of-2 ratios, rotations, and 3-term cancellations: 0 failures on all finite invertible inputs.

**Not checked:** Real Chromium browser suites (`packages/renderer-svg/browser-tests`) and full workspace `bun run check` (intentionally deferred to `agents:run verify`).

---

## Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public package implementation under packages/renderer-svg/src/ (path floor: medium), changing SVG viewport transform composition/formatting in target-mapping.ts and svg-renderer.ts plus Array rejection semantics in svg-config.ts. No public TypeScript exports, lifecycle ownership, permissions, or build/workflow configs change, and normal finite inputs take unchanged fast paths, but custom IEEE 754 scaled-float math and SVG transform formatting warrant focused human review.",
  "evidence": "Verified at head 1214763c942a864c32b8caf96bfa27b8135b69d4 (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, tree 95cc6263ab6c32315e251fe981e6aa6189069718, patch sha256 339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25): inspected all 4 changed files plus connected callers in packages/renderer-svg/src/ and parity config in packages/renderer-canvas2d/src/canvas2d-config.ts; ran bun test packages/renderer-svg/tests (34 pass, 0 fail), bun run --filter '@nodebraid/renderer-svg' typecheck:self, oxlint (0 errors/warnings), prettier --check, git diff --check, and float64 boundary stress checks. Browser suites and full bun run check were not run in this read-only review.",
  "rollback": "Revert commit 1214763c942a864c32b8caf96bfa27b8135b69d4 cleanly with git revert; changes are purely in-memory SVG transform math and synchronous config validation with no persisted state, schema migrations, or external side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review — Issue #400 (Round 1)

**Verdict:** `PASSED`

### Verified Review Identity
- **Base:** `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches `git merge-base`)
- **Head:** `1214763c942a864c32b8caf96bfa27b8135b69d4` (working tree clean)
- **Tree:** `95cc6263ab6c32315e251fe981e6aa6189069718`
- **Patch SHA-256:** `339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25`
- **Changed files:**
  - `packages/renderer-svg/src/svg-config.ts` (M)
  - `packages/renderer-svg/src/svg-renderer.ts` (M)
  - `packages/renderer-svg/src/target-mapping.ts` (M)
  - `packages/renderer-svg/tests/target-mapping-and-config.test.ts` (A)

---

### Requirement-by-Requirement Spec Verification

| # | Issue #400 Requirement | Status | Verification Summary |
|---|------------------------|--------|----------------------|
| AC 1 | `formatSvgMatrix` in `packages/renderer-svg/src/target-mapping.ts` never emits `Infinity`, `-Infinity`, or `NaN` for finite `AffineMatrix` inputs; preserves 12-decimal noise rounding for normal magnitudes (including `0.818730753078` and `0.666666666667`); uses scale-relative near-zero noise snapping on linear `(a, b, c, d)` entries so tiny positive zooms (`< 1e-12`) do not collapse to singular `matrix(0 0 0 0 ...)`. | **PASS** | `formatSvgMatrix` clamps entries via `clampFinite`, applies per-column thresholds `Math.max(Math.abs(a), Math.abs(b)) * 1e-12` and `Math.max(Math.abs(c), Math.abs(d)) * 1e-12` for linear entries (and `1e-12` for translation `e`, `f`), and guards 12-decimal rounding with `abs >= 1e-6 && abs * 1e12 <= Number.MAX_SAFE_INTEGER`. Independent probes confirmed exact matches for `formatSvgMatrix({ a: 1, b: 0, c: 0, d: 1, e: 1e297, f: 0 }) === "matrix(1 0 0 1 1e+297 0)"`, `formatSvgMatrix({ a: 1e-13, b: 0, c: 0, d: 1e-13, e: 0, f: 0 }) === "matrix(1e-13 0 0 1e-13 0 0)"`, anisotropic/rotated tiny zooms, and `renderer-contract` rounding values (`0.818730753078`, `77.190387038303`, `68.126924692202`, `0.666666666667`). |
| AC 2 | `applyViewportTransform` (or a shared helper in `target-mapping.ts`) safely composes `localToUser` and `viewport` without producing `Infinity`, `-Infinity`, or `NaN` on overflow or opposing-sign cancellation (preserving aspect ratio when scaling overflows `Number.MAX_VALUE`), so the rendered SVG `transform` attribute is always finite and valid. | **PASS** | `applyViewportTransform` in `packages/renderer-svg/src/svg-renderer.ts` (used by all 6 viewport transform call sites) delegates to `composeViewportMatrix(metrics.matrix, viewport)` in `packages/renderer-svg/src/target-mapping.ts`. `composeLinearScale` uses direct multiplication on the fast path and exact binary-exponent `ScaledFloat` rescaling on overflow (preserving exact aspect ratio on diagonal and rotated targets) or row/column axis underflow. `composeAffineOffset` uses `ScaledFloat` summation sorted by descending magnitude when direct `m1 * v1 + m2 * v2 + bias` overflows or cancels (`+Infinity - Infinity`), preventing `NaN` and clamping cleanly to `±Number.MAX_VALUE`. Independent `bun -e` probes across 4,752+ matrix/viewport combinations plus extreme aspect/non-power-of-2 zoom cases produced 0 non-finite entries, 0 invalid SVG matrix strings, and 0 singular axis collapses. |
| AC 3 | `validateConfig` and `normalizeInputPolicies` in `packages/renderer-svg/src/svg-config.ts` reject arrays (`Array.isArray(...)`) for top-level `config`, `edges`, `input`, and `input.<channel>` with `SvgRendererError('INVALID_CONFIG', '... must be an object.', ...)` matching `background`, `viewportCulling`, and `@nodebraid/renderer-canvas2d`. | **PASS** | `isRecord` now enforces `!Array.isArray(value)`, top-level `config` uses `!isRecord(config)`, and redundant `|| Array.isArray(value)` checks in `normalizeBackgroundConfig` and `normalizeViewportCulling` were removed. Verified via unit tests and direct probes: `validateConfig([])` -> `'SVG Renderer config must be an object.'`, `edges: []` -> `'edges must be an object.'` (`{ field: 'edges' }`), `background: []` -> `'background must be an object.'` (`{ field: 'background' }`), `viewportCulling: []` -> `'viewportCulling must be an object.'` (`{ field: 'viewportCulling' }`), `normalizeInputPolicies([])` -> `'SVG Renderer input policy must be an object.'` (`{ field: 'input' }`), and `normalizeInputPolicies({ pointer|wheel|keyboard|contextMenu: [] })` -> `'SVG Renderer DOM event policy must be an object.'` (`{ field: '<channel>' }`). |
| AC 4 | Unit regression tests in `packages/renderer-svg/tests/` cover large/tiny/overflowing viewport matrix formatting & composition and array config rejection, and `bun run check` passes. | **PASS (code & targeted checks; full `bun run check` pending `verify`)** | `packages/renderer-svg/tests/target-mapping-and-config.test.ts` adds 5 focused test cases covering normal rounding, large-entry formatting, sub-`1e-12` scale preservation, zoom/pan overflow, opposing-sign & 3-term cancellation, underflow zoom preservation, and array rejection across `config`, `edges`, `input`, and all 4 `input.<channel>` entries (complementing existing `background` and `viewportCulling` array tests in `decorations-background-edge-style.test.ts` and `viewport-culling.test.ts`). Targeted checks at `1214763c942a864c32b8caf96bfa27b8135b69d4` passed: `bun test packages/renderer-svg/tests` (34 pass, 0 fail, 505 assertions) and `bun run --filter '@nodebraid/renderer-svg' typecheck:self`. Full `bun run check` (including real Chromium `renderer-contract.browser.ts`) was intentionally excluded from this read-only review and remains a required delivery gate in `agents:run verify`. |

---

### Findings

- **Missing or partial requirements:** None (all 4 acceptance criteria implemented; full `bun run check` remains for the dedicated `verify` gate).
- **Scope creep:** None. All changes are confined to `packages/renderer-svg/src/{target-mapping,svg-renderer,svg-config}.ts` and `packages/renderer-svg/tests/target-mapping-and-config.test.ts`; no public exports were added (`packages/renderer-svg/src/index.ts` unchanged). The underflow-lifting guard in `composeLinearScale` directly complements AC 1/AC 2 by ensuring subnormal `localToUser * zoom` products do not collapse to a singular zero matrix prior to formatting.
- **Blocking findings:** None.
- **Non-blocking observations:**
  1. `formatMatrixNumber` skips 12-decimal rounding for `abs < 1e-6` (returning `String(value)` verbatim) so small scales such as `1.234e-11` retain significant digits instead of being quantized to `1.2e-11`. This aligns with AC 1's "normal magnitudes" requirement and preserves all existing `renderer-contract` matrix strings; values in `[1e-12, 1e-6)` now format with native JS precision rather than fixed 12-decimal rounding.
  2. In `packages/renderer-svg/src/svg-config.ts`, `normalizeDomEventPolicy` reports `{ field: '<channel>' }` (e.g., `{ field: 'pointer' }`) for non-object channel configs, matching pre-existing non-object behavior for `input.<channel>` in `@nodebraid/renderer-svg` while `@nodebraid/renderer-canvas2d` prefixes `inputPolicies.<channel>`. This preserves backward compatibility within `@nodebraid/renderer-svg`.

---

### Independent PR Risk Assessment (`pr-risk`)

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/renderer-svg/src/ (medium path floor). Changes viewport transform composition and SVG matrix formatting on every SVG render via custom ScaledFloat overflow/underflow math on extreme inputs, and tightens array rejection in SVG config validation while keeping normal-range behavior and public TypeScript exports unchanged. No destructive state, permission, build/policy, or breaking public contract changes.",
  "evidence": "Reviewed complete diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..1214763c942a864c32b8caf96bfa27b8135b69d4 (tree 95cc6263ab6c32315e251fe981e6aa6189069718, patch sha256 339cf8101d8d121db510fcbe5ff4ab7ad97981734e755d2c15d04a4d577b8c25) across packages/renderer-svg/src/{svg-config,svg-renderer,target-mapping}.ts and packages/renderer-svg/tests/target-mapping-and-config.test.ts. Verified bun test packages/renderer-svg/tests (34 pass, 0 fail, 505 expect calls), bun run --filter '@nodebraid/renderer-svg' typecheck:self (pass), and independent bun -e probes covering all Issue #400 reproductions, 4,752+ matrix/viewport combinations, extreme aspect overflow/underflow, and all config array sites. Full bun run check including browser contract tests remains to be verified in the delivery verify step.",
  "rollback": "Revert commit 1214763c942a864c32b8caf96bfa27b8135b69d4 (single isolated commit touching 4 files in packages/renderer-svg); stateless math and config validation only, with no persistent state, schema, or external side effects."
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
