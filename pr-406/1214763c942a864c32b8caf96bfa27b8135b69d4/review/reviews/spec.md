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