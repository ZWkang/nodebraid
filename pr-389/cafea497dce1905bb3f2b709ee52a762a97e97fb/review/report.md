# Verification report

Run: issue-383-r1-20261221 · ZWkang/nodebraid · issue #383

## Reviewed and published source

- Review base: `bc6130d81d84902496d9aff73f89cfd82c53ac13`
- Independently prepared append parent: `bc6130d81d84902496d9aff73f89cfd82c53ac13`
- Published head: `cafea497dce1905bb3f2b709ee52a762a97e97fb`
- Reviewed local head: `cafea497dce1905bb3f2b709ee52a762a97e97fb`
- Tree: `57699b79d0cc460238cbe3d22b0a8c04689b710a`
- Complete binary patch SHA-256: `86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies production framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (path floor: medium) affecting viewport culling bounds and live node-drag waypoint translation. Public exports, error codes, runtime lifecycle, and normal-range geometry remain unchanged; behavior changes are confined to extreme-coordinate overflow, tiny-zoom NaN collapse, and huge-zoom subnormal precision handling.
- spec: medium — Modifies internal coordinate and drag-preview math in public framework packages (packages/renderer-canvas2d/src/ and packages/renderer-svg/src/, which carry a medium path floor under pr-risk). Impact is localized to extreme-coordinate viewport culling bounds and live drag waypoint translation with unchanged public exports, preserved normal-range semantics, and full Canvas 2D/SVG parity.
- packages/renderer-canvas2d/src/overlay-geometry.ts: minimum medium risk.
- packages/renderer-canvas2d/src/renderer-state.ts: minimum medium risk.
- packages/renderer-svg/src/svg-projection.ts: minimum medium risk.
- packages/renderer-svg/src/viewport-culling.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies production framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (path floor: medium) affecting viewport culling bounds and live node-drag waypoint translation. Public exports, error codes, runtime lifecycle, and normal-range geometry remain unchanged; behavior changes are confined to extreme-coordinate overflow, tiny-zoom NaN collapse, and huge-zoom subnormal precision handling.

Evidence: Inspected full diff against bc6130d81d84902496d9aff73f89cfd82c53ac13 at HEAD cafea497dce1905bb3f2b709ee52a762a97e97fb (tree 57699b79d0cc460238cbe3d22b0a8c04689b710a, patch sha256 86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b) and all callers across both renderer packages. Verified renderer-canvas2d unit tests (10/10 pass), renderer-svg unit tests (29/29 pass), package typechecks (tsgo --noEmit), oxlint (0 warnings/0 errors on all 6 changed files), repo lint and prettier format:check, end-to-end createDefaultEdgeRoute on translated spanning edges, and BigInt exact rational oracle sweeps covering 41,140 + 3,150 + 20,000 culling cases and 57,024 + 20,000 drag-translation cases with 0 parity, NaN/Infinity, -0, ordering, or unexpected precision failures. Browser suites and full bun run check remain for managed verify.

Rollback: Single-commit git revert of cafea497dce1905bb3f2b709ee52a762a97e97fb cleanly restores the prior internal culling and drag-translation helpers with no schema, persistence, public API, or destructive state side effects (only re-exposing the extreme-coordinate defects in Issue #383).

### spec risk: medium

Impact and reasoning: Modifies internal coordinate and drag-preview math in public framework packages (packages/renderer-canvas2d/src/ and packages/renderer-svg/src/, which carry a medium path floor under pr-risk). Impact is localized to extreme-coordinate viewport culling bounds and live drag waypoint translation with unchanged public exports, preserved normal-range semantics, and full Canvas 2D/SVG parity.

Evidence: Verified at head cafea497dce1905bb3f2b709ee52a762a97e97fb (tree 57699b79d0cc460238cbe3d22b0a8c04689b710a, patch 86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b): 39/39 unit tests across renderer-canvas2d and renderer-svg pass, tsc --noEmit passes for both packages, exact-rational adversarial sweeps (31,680 culling cases and 26,400 drag-waypoint evaluations) and downstream live edge-routing checks pass; full bun run check remains gated on agents:run verify.

Rollback: Revert commit cafea497dce1905bb3f2b709ee52a762a97e97fb cleanly via git revert; the change is purely in-memory renderer arithmetic and unit tests with no persisted state, schema, or public API migration effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #383: fix(renderers): avoid NaN/precision drift in computeCullingWorldBounds and overflow in translateEdgeForDrag across renderer-canvas2d and renderer-svg

### fix-culling-and-drag-waypoints

computeCullingWorldBounds avoids Infinity-Infinity NaN collapse and subnormal 1/zoom drift, and translateEdgeForDrag recovers exact finite spanning translations and clamps genuinely overflowing waypoints across both renderer-canvas2d and renderer-svg.

Dependencies: none

### add-regression-tests

Unit tests in packages/renderer-canvas2d/tests and packages/renderer-svg/tests cover culling extremes and spanning/overflowing drag waypoint translation.

Dependencies: fix-culling-and-drag-waypoints

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review (Round 1) — Issue #383

**Verdict:** `PASSED`

### 1. Verified Revision Identity
- **Base SHA (`HEAD^`):** `bc6130d81d84902496d9aff73f89cfd82c53ac13`
- **Head SHA (`HEAD`):** `cafea497dce1905bb3f2b709ee52a762a97e97fb`
- **Tree SHA (`HEAD^{tree}`):** `57699b79d0cc460238cbe3d22b0a8c04689b710a`
- **Normalized Binary Patch SHA-256 (`git diff --binary --full-index bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD`):** `86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b`
- **Working tree status:** clean (`git status --short` empty; `git diff --check` passed)
- **Changed files (6):**
  - `packages/renderer-canvas2d/src/overlay-geometry.ts`
  - `packages/renderer-canvas2d/src/renderer-state.ts`
  - `packages/renderer-canvas2d/tests/overlay-geometry.test.ts`
  - `packages/renderer-svg/src/svg-projection.ts`
  - `packages/renderer-svg/src/viewport-culling.ts`
  - `packages/renderer-svg/tests/viewport-culling.test.ts`

### 2. Requirement Traceability Matrix (Issue #383)

| Spec Requirement (Issue #383 Acceptance Criteria) | Implementation Location | Status | Verification Evidence |
| --- | --- | --- | --- |
| **AC 1:** "`computeCullingWorldBounds` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` avoids `Infinity - Infinity` (`NaN -> 0`) collapse at tiny zoom, avoids `1 / zoom` subnormal drift at huge zoom (using overflow-safe division rather than `1 / zoom` multiplication), and preserves exact normal-range results and finite ordered `WorldBounds` (`minX <= maxX`, `minY <= maxY`)." | `packages/renderer-canvas2d/src/overlay-geometry.ts` (`computeCullingWorldBounds`, `cullingAxisCoordinate`, L61–78); `packages/renderer-svg/src/viewport-culling.ts` (`computeCullingWorldBounds`, `cullingAxisCoordinate`, L56–73) | **Satisfied** | Both renderers now share identical `cullingAxisCoordinate` math: computes `numerator = extent - offset + signedOverscan`, divides directly (`numerator / zoom`) when finite, falls back to split division (`extent / zoom - offset / zoom + signedOverscan / zoom`) when `zoom > 1` and `numerator` overflows, and clamps `±Infinity`/`-0` via `clampFiniteCoordinate` with `Math.max(min, max)` ordering. Exact repro (`zoom: 1e-307` and `zoom: Number.MAX_VALUE`) and a 31,680-case exact-rational sweep confirmed 100% Canvas2D/SVG parity, `min <= max`, no `NaN`/`±Infinity`/`-0`, and zero non-cancellation precision or overflow defects. |
| **AC 2:** "`translateEdgeForDrag` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` computes overflow-safe axis translation (`point + (pos - base)` / half-averaged endpoint deltas) so mathematically finite spanning translations (such as `-1e308 -> +1e308`) recover the exact finite waypoint without overflow, and truly overflowing waypoint translations clamp cleanly to `±Number.MAX_VALUE` (never emitting `±Infinity` or `NaN` into live drag routing)." | `packages/renderer-canvas2d/src/renderer-state.ts` (`clampFiniteWaypointCoordinate`, `computeAxisDragDelta`, `translateWaypointAxis`, `translateEdgeForDrag`, L585–652); `packages/renderer-svg/src/svg-projection.ts` (L1485–1552) | **Satisfied** | Both renderers compute finite `sourceDelta`/`targetDelta` on the normal fast path (identical to prior behavior, preserving `edge` referential identity when `dx.delta === 0 && dy.delta === 0`), fall back to exact half-scaled differences (`pos / 2 - base / 2`) when either endpoint delta overflows, evaluate `(coord / 2 + halfDelta) * 2` when `delta` itself overflows, and clamp via `clampFiniteWaypointCoordinate` (normalizing `-0` to `+0`, clamping `±Infinity` to `±Number.MAX_VALUE`). Exact repro (`-1e308 -> +1e308` recovers `1e308`), a 2,400-case (26,400 waypoint) exact-rational sweep, and downstream routing checks (`createDefaultEdgeRoute` and `createEdgeGeometry` across `straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) confirmed parity, finite outputs, and no `NON_FINITE_EDGE_GEOMETRY` failures on spanning or clamped same-side drag translations. |
| **AC 3:** "Add regression tests in both `packages/renderer-canvas2d/tests/` and `packages/renderer-svg/tests/` covering both culling bounds edge cases and `translateEdgeForDrag` spanning/overflowing waypoint translation." | `packages/renderer-canvas2d/tests/overlay-geometry.test.ts` (L272–370); `packages/renderer-svg/tests/viewport-culling.test.ts` (L233–308) | **Satisfied** | Both test suites add dedicated regressions covering tiny-zoom negative/positive offset collapse, huge-zoom `Number.MAX_VALUE` exact `1`, overflowing numerator with `zoom > 1` split recovery, normal-range & `+0` normalization, spanning `-1e308 -> +1e308` recovery, opposite-spanning exact cancellation (`toBe(edge)`), finite-delta waypoint overflow clamping to `±Number.MAX_VALUE`, and asymmetric spanning drag with `-0` normalization. No existing assertions were weakened or removed. |
| **AC 4:** "Full `bun run check` passes." | Repository verification gate | **Deferred to `agents:run verify`** | Not executed in this read-only spec review (to avoid modifying workspace build outputs). All renderer unit tests (`39/39`) and read-only `tsc --noEmit` for both packages passed at `cafea497dce1905bb3f2b709ee52a762a97e97fb`. Must be confirmed by managed `agents:run verify`. |

### 3. Scope Creep & Public Contract Check
- **Scope creep:** None. Changes are strictly limited to the two specified internal functions (`computeCullingWorldBounds`, `translateEdgeForDrag`) in `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` and their package unit tests.
- **Public contract check:** Neither `packages/renderer-canvas2d/src/index.ts` nor `packages/renderer-svg/src/index.ts` changed. All modified exports remain `@internal` with unchanged signatures. Connected callers (`packages/renderer-canvas2d/src/canvas2d-paint.ts`, `packages/renderer-canvas2d/src/canvas2d-renderer.ts`, `packages/renderer-canvas2d/src/projection-index.ts`, `packages/renderer-svg/src/svg-renderer.ts`, `packages/renderer-svg/src/projection-index.ts`) were inspected and remain fully compatible.

### 4. Findings
- **Blocking findings:** None (`0`).
- **Non-blocking observations:**
  1. **End-to-end live-drag routing assertion not explicitly in unit tests:** The added unit tests assert `translateEdgeForDrag` outputs directly rather than piping translated edges into `createDefaultEdgeRoute` / `createEdgeGeometry`. Independent adversarial verification confirmed both Canvas 2D and SVG live routing succeed across all four strategies (`straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) for spanning-recovered and clamped waypoints (while `edge-routing` continues to reject genuinely opposite-extreme `-1e308` vs `+Number.MAX_VALUE` spans whose bounding-box width exceeds `Number.MAX_VALUE`, as expected by its contract).
  2. **Out-of-scope related sites (informational only):** `packages/plugin-interaction/src/move-nodes-command.ts` (commit-time waypoint translation) and `packages/renderer-svg/src/svg-background.ts` (grid bounds math) use similar unguarded subtraction/division patterns outside Issue #383's scope; leaving them untouched correctly avoids scope creep.
  3. **Gate reminder:** AC 4 (`bun run check`) remains to be confirmed by `agents:run verify` before merge.

### 5. Verification Commands & Observed Results (at `cafea497dce1905bb3f2b709ee52a762a97e97fb`)
1. `bun test packages/renderer-canvas2d/tests/overlay-geometry.test.ts packages/renderer-svg/tests/viewport-culling.test.ts` — **PASS** (`11 pass, 0 fail, 257 expect() calls`).
2. `bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests` — **PASS** (`39 pass, 0 fail, 685 expect() calls across 10 files`).
3. `bunx tsc --noEmit -p packages/renderer-canvas2d/tsconfig.json && bunx tsc --noEmit -p packages/renderer-svg/tsconfig.json` — **PASS** (exit code `0`).
4. `git diff --check bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD` — **PASS** (exit code `0`).
5. Independent adversarial `bun -e` checks (read-only):
   - Issue #383 exact reproduction snippet: both renderers return `{ minX: -MAX_VALUE, minY: -MAX_VALUE, maxX: MAX_VALUE, maxY: MAX_VALUE }` for `zoom: 1e-307`, `{ minX: 1, minY: 1, maxX: 1, maxY: 1 }` for `zoom: Number.MAX_VALUE`, and `[{ x: 1e308, y: 100 }]` for spanning `-1e308 -> +1e308` drag.
   - Exact-rational (`BigInt`) sweep over 31,680 extreme `(offset, extent, overscan, zoom)` culling combinations: `0` parity mismatches, `0` ordering violations, `0` `NaN`/`±Infinity`/`-0`, `0` non-cancellation precision/overflow errors.
   - Exact-rational (`BigInt`) sweep over 2,400 `(sourceBase, sourcePos, targetBase, targetPos)` × 11 waypoint combinations (26,400 evaluations): `0` parity mismatches, `0` `NaN`/`±Infinity`/`-0`, `0` overflow mismatches (only expected IEEE-754 subnormal underflow on `Number.MIN_VALUE / 2` and ULP absorption on `±1e308 ± 1`).
   - Downstream `createDefaultEdgeRoute` and `createEdgeGeometry` (`straight`, `orthogonal`, `bezier`, `orthogonal-avoid`) verified finite on both Canvas 2D and SVG for spanning-recovered and clamped waypoints.

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies internal coordinate and drag-preview math in public framework packages (packages/renderer-canvas2d/src/ and packages/renderer-svg/src/, which carry a medium path floor under pr-risk). Impact is localized to extreme-coordinate viewport culling bounds and live drag waypoint translation with unchanged public exports, preserved normal-range semantics, and full Canvas 2D/SVG parity.",
    "evidence": "Verified at head cafea497dce1905bb3f2b709ee52a762a97e97fb (tree 57699b79d0cc460238cbe3d22b0a8c04689b710a, patch 86b7ef4e929c0940de2e842953d74a55362b0226fe2c97518228a2f9a2af7b8b): 39/39 unit tests across renderer-canvas2d and renderer-svg pass, tsc --noEmit passes for both packages, exact-rational adversarial sweeps (31,680 culling cases and 26,400 drag-waypoint evaluations) and downstream live edge-routing checks pass; full bun run check remains gated on agents:run verify.",
    "rollback": "Revert commit cafea497dce1905bb3f2b709ee52a762a97e97fb cleanly via git revert; the change is purely in-memory renderer arithmetic and unit tests with no persisted state, schema, or public API migration effects."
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
