## Independent Standards Code Review (Round 1) — Issue #383

**Verdict:** `PASSED`

### Verified Revision Identity
- **Base SHA (`HEAD^`):** `bc6130d81d84902496d9aff73f89cfd82c53ac13`
- **Head SHA (`HEAD`):** `cafea497dce1905bb3f2b709ee52a762a97e97fb`
- **Tree SHA (`HEAD^{tree}`):** `57699b79d0cc460238cbe3d22b0a8c04689b710a`
- **Normalized Binary Patch SHA-256:** `86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b`
- **Changed files (6):**
  - `packages/renderer-canvas2d/src/overlay-geometry.ts`
  - `packages/renderer-canvas2d/src/renderer-state.ts`
  - `packages/renderer-canvas2d/tests/overlay-geometry.test.ts`
  - `packages/renderer-svg/src/viewport-culling.ts`
  - `packages/renderer-svg/src/svg-projection.ts`
  - `packages/renderer-svg/tests/viewport-culling.test.ts`

### What This Change Does
Replaces overflow- and subnormal-prone culling-bound and drag-waypoint arithmetic in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` with unified overflow-safe helpers (`cullingAxisCoordinate`, `computeAxisDragDelta`, `translateWaypointAxis`) and adds unit regression tests in both packages.

### Standards & Ponytail Review Findings

#### Blocking
None.

#### Documented Standards & Numerical Correctness Assessment
- **Conforms to `AGENTS.md`, `CONTEXT.md`, ADR-0031, ADR-0117, and ADR-0120:** Public exports are unchanged (`computeCullingWorldBounds` and `translateEdgeForDrag` remain `@internal`), domain terminology matches `CONTEXT.md`, naming/formatting/lint/typecheck/commit conventions pass cleanly, and all connected callers (`canvas2d-paint.ts`, `canvas2d-renderer.ts`, `projection-index.ts`, `svg-renderer.ts`) retain their contracts (finite ordered `WorldBounds`, `+0` normalization, and reference-identity preservation `translated === baseEdge` when net drag delta is zero).
- **Culling math (`cullingAxisCoordinate`):** Computing `numerator = extent - offset + signedOverscan` before dividing directly by `zoom` removes both the Canvas2D `Infinity - Infinity => NaN => 0` collapse at tiny zoom and the SVG `1 / zoom` subnormal precision drift at huge zoom. When `numerator` overflows and `zoom > 1`, `extent / zoom - offset / zoom + signedOverscan / zoom` cannot trigger `Infinity - Infinity` under caller-validated inputs (`overscan >= 0`, `targetSize >= 0`, `zoom > 0`): for `min` (`extent = 0`, `signedOverscan <= 0`), overflow requires `offset > 0` so both terms are `<= 0`; for `max` (`extent >= 0`, `signedOverscan >= 0`), if `offset >= 0` then `extent - offset` is finite and overflow requires `extent > offset`, and if `offset < 0` all three terms are `>= 0`. When `zoom <= 1`, `clampFiniteCoordinate(numerator)` returns the exact clamped sign.
- **Drag waypoint math (`computeAxisDragDelta` / `translateWaypointAxis`):** Keeps the exact fast path when both endpoint deltas are finite (preserving subnormal precision and zero-delta fast return), and falls back to halving coordinates before subtraction (`sourcePos / 2 - sourceBase / 2`, finite for all IEEE-754 finite inputs because `|x / 2| <= Number.MAX_VALUE / 2`) plus `(coord / 2 + axisDelta.halfDelta) * 2` when the averaged delta overflows `±Number.MAX_VALUE`. Genuinely overflowing results clamp cleanly to `±Number.MAX_VALUE`, preventing `NON_FINITE_EDGE_GEOMETRY` during live `node-drag` routing.
- **Tests (`principle-test-behavior-not-implementation`):** Both test suites derive expected values from the mathematical contract and cover tiny-zoom NaN collapse (both signs), huge-zoom precision, `zoom > 1` numerator overflow recovery, normal-range bounds and `+0` normalization, spanning drags, canceling opposite drags (`toBe(edge)`), finite-delta overflow clamping, and asymmetric spanning drags with `-0` normalization.

#### Non-blocking (Judgement Calls / Lean Notes)
1. **Local clamp helper duplication (`packages/renderer-canvas2d/src/renderer-state.ts:L590-595`, `packages/renderer-svg/src/svg-projection.ts:L1490-1495` — possible Duplicated Code, Lean: ~6 lines/package):**
   - **What this is:** Private `clampFiniteWaypointCoordinate` matches existing `clampFiniteCoordinate` in `packages/renderer-canvas2d/src/edge-geometry.ts:L363-368` and `packages/renderer-svg/src/projection-index.ts:L481-486`.
   - **Assessment:** Acceptable tradeoff here. In `renderer-svg`, `projection-index.ts` already imports `translateEdgeForDrag` from `./svg-projection`, so importing a runtime value back would create a circular runtime dependency; in `renderer-canvas2d`, `renderer-state.ts` currently has zero local `./` imports. No change required.
2. **Cross-package mirrored helpers (`renderer-canvas2d` vs `renderer-svg` — suppressed Duplicated Code per ADR-0031 / ADR-0120):**
   - **Assessment:** Both renderers intentionally avoid runtime cross-dependencies and keep `@nodebraid/renderer-api` narrow (protocol types + `RendererError` only), so mirroring internal geometry helpers is consistent with repo architecture and `principle-laziness-protocol`. Bit-identical parity between both packages was verified across all oracle sweeps.
3. **Out-of-scope connected caller note (`packages/plugin-interaction/src/move-nodes-command.ts:L69-83`):**
   - **Assessment:** Commit-time `moveNodesCommand` still computes `sourcePos - sourceBase` and `point.x + dx` directly (throwing `INVALID_MOVE` on non-finite results). Appropriately left untouched in this PR because Issue #383 is scoped to renderer culling and live drag preview, and commit validation has a distinct error-vs-clamp contract.

**Ponytail Verdict:** Ship. (Not checked in this read-only pass: full browser suites / `bun run check`, deferred to `agents:run verify`.)

### Verification Commands & Observed Results (at HEAD `cafea497dce1905bb3f2b709ee52a762a97e97fb`)
1. `git diff --check bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD` and `git status --short`: clean (exit 0).
2. `bun test packages/renderer-canvas2d/tests`: **10 pass, 0 fail** (246 expect calls across 4 files).
3. `bun test packages/renderer-svg/tests`: **29 pass, 0 fail** (439 expect calls across 6 files).
4. `bun run --filter '@nodebraid/renderer-canvas2d' typecheck:self` & `bun run --filter '@nodebraid/renderer-svg' typecheck:self` (`tsgo --noEmit -p tsconfig.json`): passed (exit 0).
5. `bunx oxlint` on all 6 changed files: **0 warnings, 0 errors**; repo `bun run lint` and `bun run format:check`: passed (exit 0).
6. **Independent adversarial numerical verification (`bun -e` with exact IEEE-754 BigInt rational oracle):**
   - Exact Issue #383 reproduction cases + end-to-end `createDefaultEdgeRoute` on both renderers: all expected finite bounds/waypoints match; routed edge bounds finite with no `NON_FINITE_EDGE_GEOMETRY` throw.
   - `computeCullingWorldBounds` exhaustive grid sweep (**41,140** cases): `0` Canvas2D/SVG parity mismatches, `0` non-finite outputs, `0` `-0` outputs, `0` ordering violations (`min <= max`), `0` non-cancellation mismatches `> 2 ULP` (only inherent 3-term float64 absorption when `x === overscan >> width`).
   - `computeCullingWorldBounds` targeted `MAX_VALUE` × `zoom in [1-eps, 3+eps, MAX_VALUE]` sweep (**3,150** cases): `maxUlp = 1`, `0` parity/error failures.
   - `computeCullingWorldBounds` randomized full-exponent-regime sweep (**20,000** cases): `0` parity/non-finite/`-0`/order/rel-error failures (`maxRel = 2.78e-16`).
   - `translateEdgeForDrag` exhaustive grid sweep (**57,024** cases): `0` parity/non-finite/`-0` failures, `0` scale-relative errors `> 4 * Number.EPSILON` outside 1-ULP subnormal `Number.MIN_VALUE / 2` underflow.
   - `translateEdgeForDrag` randomized full-exponent-regime sweep (**20,000** cases): `0` parity/non-finite/`-0`/rel-error failures (`maxRel = 3.86e-16`).

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies production framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (path floor: medium) affecting viewport culling bounds and live node-drag waypoint translation. Public exports, error codes, runtime lifecycle, and normal-range geometry remain unchanged; behavior changes are confined to extreme-coordinate overflow, tiny-zoom NaN collapse, and huge-zoom subnormal precision handling.",
    "evidence": "Inspected full diff against bc6130d81d84902496d9aff73f89cfd82c53ac13 at HEAD cafea497dce1905bb3f2b709ee52a762a97e97fb (tree 57699b79d0cc460238cbe3d22b0a8c04689b710a, patch sha256 86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b) and all callers across both renderer packages. Verified renderer-canvas2d unit tests (10/10 pass), renderer-svg unit tests (29/29 pass), package typechecks (tsgo --noEmit), oxlint (0 warnings/0 errors on all 6 changed files), repo lint and prettier format:check, end-to-end createDefaultEdgeRoute on translated spanning edges, and BigInt exact rational oracle sweeps covering 41,140 + 3,150 + 20,000 culling cases and 57,024 + 20,000 drag-translation cases with 0 parity, NaN/Infinity, -0, ordering, or unexpected precision failures. Browser suites and full bun run check remain for managed verify.",
    "rollback": "Single-commit git revert of cafea497dce1905bb3f2b709ee52a762a97e97fb cleanly restores the prior internal culling and drag-translation helpers with no schema, persistence, public API, or destructive state side effects (only re-exposing the extreme-coordinate defects in Issue #383)."
  }
}
```