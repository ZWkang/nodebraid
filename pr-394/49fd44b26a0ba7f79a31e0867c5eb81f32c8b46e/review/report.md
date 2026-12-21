# Verification report

Run: issue-390-r1-20261221 · ZWkang/nodebraid · issue #390

## Reviewed and published source

- Review base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Independently prepared append parent: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Published head: `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`
- Reviewed local head: `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`
- Tree: `13c913c3e67120d0a2bc4767d7cb157edd3ab94e`
- Complete binary patch SHA-256: `484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation in packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (which carries a mandatory medium path floor under pr-risk) to change hit-testing, DOM input worldPoint normalization, and SVG background coverage math on spanning extreme finite coordinates. Public exports, error contracts, lifecycle, concurrency, and build/policy files are untouched, and normal-range finite paths remain bit-identical.
- spec: medium — Modifies public framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (minimum path floor: medium) to change spanning-coordinate arithmetic in hit-testing, input normalization, and SVG background rect calculation. Impact is localized to extreme/overflowing coordinate transforms with zero public contract or export changes and unchanged fast-path arithmetic for ordinary finite coordinates, requiring focused human review rather than high-risk escalation.
- packages/renderer-canvas2d/src/hit-test.ts: minimum medium risk.
- packages/renderer-canvas2d/src/input-normalization.ts: minimum medium risk.
- packages/renderer-svg/src/hit-test.ts: minimum medium risk.
- packages/renderer-svg/src/input-normalization.ts: minimum medium risk.
- packages/renderer-svg/src/svg-background.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation in packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (which carries a mandatory medium path floor under pr-risk) to change hit-testing, DOM input worldPoint normalization, and SVG background coverage math on spanning extreme finite coordinates. Public exports, error contracts, lifecycle, concurrency, and build/policy files are untouched, and normal-range finite paths remain bit-identical.

Evidence: Inspected complete diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e (tree 13c913c3e67120d0a2bc4767d7cb157edd3ab94e, binary patch SHA-256 484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f), connected callers in canvas2d-renderer.ts and svg-renderer.ts, and generated dist/*.d.ts declaration isolation. Confirmed bit-identical Canvas 2D/SVG source diffs and verified Case 6 reaches worldToScreenAxis(1e308, 2, 0) overflow in both renderers. Ran bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests (42 pass, 0 fail, 717 expect() calls) and git diff --check (clean). Full bun run check and browser suites remain for verify/CI.

Rollback: Revert commit 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e with a single git revert. The change is pure stateless coordinate arithmetic and unit tests with no persisted state, schema, dependency, or public API migrations.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (minimum path floor: medium) to change spanning-coordinate arithmetic in hit-testing, input normalization, and SVG background rect calculation. Impact is localized to extreme/overflowing coordinate transforms with zero public contract or export changes and unchanged fast-path arithmetic for ordinary finite coordinates, requiring focused human review rather than high-risk escalation.

Evidence: Verified clean git identity (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e, tree 13c913c3e67120d0a2bc4767d7cb157edd3ab94e, binary patch sha256 484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f) across 8 files. Confirmed bit-identical screenToWorldAxis/worldToScreenAxis helpers across both renderers matching @nodebraid/session-api semantics, executed Issue #390 reproduction script, verified 7 session-api parity cases and non-finite guards, ran bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests (42 pass, 0 fail, 717 expect() calls), and ran typecheck:self on @nodebraid/renderer-canvas2d and @nodebraid/renderer-svg (both exit 0). Full bun run check remains gated on agents:run verify.

Rollback: Revert commit 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e cleanly; all changes are pure in-memory coordinate arithmetic and unit tests with no persisted state, schema, dependency, or public API changes.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #390: fix(renderers): avoid spanning-coordinate overflow in hit-test, input-normalization, and svg-background

### fix-renderer-transforms

hitTestProjection, normalizePointPair, and updateBackgroundLayer compute screen/world transforms without intermediate spanning-coordinate overflow while preserving Canvas 2D and SVG parity.

Dependencies: none

### add-regression-tests

Unit regression tests in packages/renderer-canvas2d/tests and packages/renderer-svg/tests verify all reproduced cases with Canvas 2D/SVG parity.

Dependencies: fix-renderer-transforms

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards + Ponytail + PR Risk Review (Round 2) — Issue #390

**Status:** `PASSED`

**Reviewed Identity:**
- Base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b`
- Head: `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`
- Tree: `13c913c3e67120d0a2bc4767d7cb157edd3ab94e`
- Patch SHA-256: `484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f`

### Summary
What this change does: Replaces direct `(screen - offset) / zoom` and `world * zoom + offset` arithmetic with overflow-safe `screenToWorldAxis` and `worldToScreenAxis` helpers in `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` (`hit-test.ts`, `input-normalization.ts`, and `svg-background.ts`), and adds parity regression tests across spanning extreme finite coordinates.

All checks pass with no blocking findings. The Round 1 Case 6 defect is genuinely resolved in both renderers.

### Round 1 Verification (Case 6)
Verified that Case 6 in both `packages/renderer-canvas2d/tests/hit-test.test.ts` and `packages/renderer-svg/tests/hit-test.test.ts` now genuinely executes the `worldToScreenAxis(1e308, 2, 0)` overflow fallback in both renderers:
- **`offscreenEdgeScene`**: sets `includeEdgeEndpoints: true` with `selection.edgeIds = [e1]` (length `<= 16`), bypassing `edgeSpatial` culling; `resolveEdgeEndpointHandles` resolves `source = { x: 1e308, y: 41 }` and `target = { x: 1e308, y: 209 }`, hitting `worldToScreenAxis(1e308, 2, 0)` -> `+Infinity` without throwing or false-hitting.
- **`wideOverflowScene`**: inserts a spanning node `{ x: 0, y: 0, width: 1e308, height: 50 }` whose spatial bounds `[0, 0, 1e308, 50]` match the queried world point `(50, 25)` in `nodeSpatial`; the connection-anchor loop evaluates `'source'` at `x = 1e308`, hitting `worldToScreenAxis(1e308, 2, 0)` -> `+Infinity` before cleanly resolving `{ type: 'node', nodeId: wideOverflowNode, worldPoint: { x: 50, y: 25 } }`.

### Detailed Findings

#### Blocking Findings
None.

#### Non-Blocking Findings (Judgement Calls)
1. **Possible Duplicated Code (Fowler smell baseline — judgement call, no action required)** (`packages/renderer-canvas2d/src/hit-test.ts:L453-L468`, `packages/renderer-svg/src/hit-test.ts:L473-L488`):
   - `screenToWorldAxis` and `worldToScreenAxis` are mirrored identically across the two sibling renderer packages (and `screenToWorldAxis` mirrors the local helper in `@nodebraid/plugin-interaction`).
   - Within each package, `screenToWorldAxis` is reused via internal import (`input-normalization.ts`, `svg-background.ts`) with no circular dependencies, and `@nodebraid/session-api`'s public `screenToWorld`/`worldToScreen` cannot be substituted directly because they throw `RangeError` on non-finite inputs/outputs and allocate frozen objects on every hit-test handle iteration. Keeping these 16-line helpers mirrored matches the repository's independent-provider architecture and `principle-laziness-protocol`.

### Standards, Principles & Ponytail Checks
- **Math & Edge Cases (`principle-fix-root-causes`)**:
  - `screenToWorldAxis`: preserves exact `diff / zoom` when `diff` is finite; `!Number.isFinite(screen) || !Number.isFinite(offset)` prevents `Infinity - Infinity => NaN` when `screenPoint` overflows in `input-normalization.ts`; fallback `screen / zoom - offset / zoom` cannot underflow when `screen - offset` overflows and preserves signed `±Infinity` for `zoom <= 1`.
  - `worldToScreenAxis`: preserves `product + offset` on the fast path or non-finite inputs; when finite `world * zoom` overflows, halving the larger magnitude (`Math.abs(world) >= zoom ? (world / 2) * zoom : world * (zoom / 2)`) is exact in IEEE 754 and recovers every mathematically finite result via `(halfProduct + offset / 2) * 2`, while returning signed `±Infinity` (never `NaN`) when `|world * zoom| > 2 * Number.MAX_VALUE`.
  - `svg-background.ts`: eliminates spanning `targetSize - viewport` subtraction overflow for `maxX`/`maxY` before `+ step` and `clampFiniteCoordinate`.
- **Boundary & Public Contract (`principle-boundary-discipline`)**: `screenToWorldAxis` is annotated `/** @internal */`, omitted from `src/index.ts`, and stripped from emitted `dist/*.d.ts` files. No public API signature or error contract changed. Canvas 2D and SVG `hit-test.ts` and `input-normalization.ts` diffs are bit-identical.
- **Scale & Performance (`ponytail-review`)**: Assumed load is interactive canvas input/hit-testing up to large/xlarge graphs (thousands of entities). One extra `Number.isFinite` branch per axis with zero allocations on the hot path; O(1) negligible impact.
- **Tests (`principle-test-behavior-not-implementation`)**: All 7 spanning hit-test/input cases (connection-anchor, port, selected edge-endpoint, node body, high-zoom `zoom > |world|`, off-screen overflowing handles, all 4 input normalizers + non-finite `screenPoint`) and `updateBackgroundLayer` spanning cases assert observable contracts with Canvas 2D/SVG parity.
- **Observed Verification**: `bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests` passed (`42 pass, 0 fail, 717 expect() calls`); `git diff --check` clean.
- **Not checked**: Full monorepo `bun run check`, workspace rebuild, typecheck, and real browser suites (deferred to `agents:run verify` / CI).

**Ponytail Verdict:** Looks good. Ship.

### Independent PR Risk Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation in packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (which carries a mandatory medium path floor under pr-risk) to change hit-testing, DOM input worldPoint normalization, and SVG background coverage math on spanning extreme finite coordinates. Public exports, error contracts, lifecycle, concurrency, and build/policy files are untouched, and normal-range finite paths remain bit-identical.",
  "evidence": "Inspected complete diff 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b..49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e (tree 13c913c3e67120d0a2bc4767d7cb157edd3ab94e, binary patch SHA-256 484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f), connected callers in canvas2d-renderer.ts and svg-renderer.ts, and generated dist/*.d.ts declaration isolation. Confirmed bit-identical Canvas 2D/SVG source diffs and verified Case 6 reaches worldToScreenAxis(1e308, 2, 0) overflow in both renderers. Ran bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests (42 pass, 0 fail, 717 expect() calls) and git diff --check (clean). Full bun run check and browser suites remain for verify/CI.",
  "rollback": "Revert commit 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e with a single git revert. The change is pure stateless coordinate arithmetic and unit tests with no persisted state, schema, dependency, or public API migrations."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Independent Spec Compliance + PR Risk Review — Issue #390 (Round 2)

**Status:** `PASSED`

**Verified Review Identity:**
- Issue: `#390` (`fix(renderers): avoid spanning-coordinate overflow in hit-test, input-normalization, and svg-background`)
- Base: `567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b` (matches `git merge-base`)
- Head: `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`
- Tree: `13c913c3e67120d0a2bc4767d7cb157edd3ab94e`
- Binary Patch SHA-256: `484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f`
- Changed files (8):
  - `packages/renderer-canvas2d/src/hit-test.ts`
  - `packages/renderer-canvas2d/src/input-normalization.ts`
  - `packages/renderer-canvas2d/tests/hit-test.test.ts`
  - `packages/renderer-svg/src/hit-test.ts`
  - `packages/renderer-svg/src/input-normalization.ts`
  - `packages/renderer-svg/src/svg-background.ts`
  - `packages/renderer-svg/tests/decorations-background-edge-style.test.ts`
  - `packages/renderer-svg/tests/hit-test.test.ts`

### Per-AC Verification Matrix

| AC | Spec Requirement | Status | Verification Evidence |
| --- | --- | --- | --- |
| **AC 1** | "`hitTestProjection` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` computes `worldPoint` and handle screen projections (ports, connection anchors, and edge endpoints) using overflow-safe arithmetic (matching `@nodebraid/session-api`'s `screenToWorld` / `worldToScreen` semantics), accurately hitting ports, anchors, edge endpoints, and nodes on spanning finite coordinates while keeping Canvas 2D and SVG bit-identical." | **PASS** | Both `packages/renderer-canvas2d/src/hit-test.ts` and `packages/renderer-svg/src/hit-test.ts` define bit-identical `screenToWorldAxis` and `worldToScreenAxis` helpers (`diff -u` clean) matching `packages/session-api/src/geometry.ts` (`screenToWorldAxis` / `scaledOffsetSum`) on finite inputs, with explicit non-finite guards so off-screen overflowing handles return `±Infinity` instead of throwing or producing `NaN`. All 4 projection sites (`worldPoint`, port, connection-anchor, edge-endpoint) are updated in both renderers. Parity verified bit-identical against `@nodebraid/session-api` across 7 spanning/normal cases and on the Issue #390 reproduction script (both return `{ type: 'connection-anchor', nodeId: 'n1', role: 'source', worldPoint: { x: 1e308, y: 25 } }`). |
| **AC 2** | "`normalizePointPair` in both `@nodebraid/renderer-canvas2d` and `@nodebraid/renderer-svg` (`input-normalization.ts`) computes `worldPoint` without intermediate `screenPoint - viewport` overflow on spanning coordinates." | **PASS** | Both `packages/renderer-canvas2d/src/input-normalization.ts` and `packages/renderer-svg/src/input-normalization.ts` replace `(screenPoint.x - viewport.x) / viewport.zoom` (and `y`) in `normalizePointPair` with `screenToWorldAxis`. Covers all four callers (`normalizePointerInput`, `normalizeDoubleClickInput`, `normalizeContextMenuInput`, `normalizeWheelInput`). Non-finite `screenPoint` preserves signed `±Infinity` without collapsing to `NaN`. Reproduction script returns `{ x: 1e308, y: 25 }` in both renderers. |
| **AC 3** | "`updateBackgroundLayer` in `packages/renderer-svg/src/svg-background.ts` computes `minX`/`minY`/`maxX`/`maxY` without intermediate `targetSize - viewport` overflow on spanning coordinates." | **PASS** | `packages/renderer-svg/src/svg-background.ts` retains `-viewport.x / zoom - step` / `-viewport.y / zoom - step` (finite `step`, no `targetSize - viewport` subtraction) for `minX`/`minY` and updates `maxX`/`maxY` to use `screenToWorldAxis(targetSize.width|height, viewport.x|y, zoom) + step` inside `clampFiniteCoordinate` + `Math.max(min*, ...)`. Issue #390 reproduction outputs `x: "5e+307", y: "-20", width: "5e+307", height: "340"`; high-zoom spanning (`zoom: 1e308`) outputs `x: -19, width: 41`. |
| **AC 4** | "Regression unit tests in `packages/renderer-canvas2d/tests` and `packages/renderer-svg/tests` cover all reproduced cases with Canvas 2D/SVG parity, and `bun run check` passes." | **PASS** *(unit + typecheck verified; full `bun run check` deferred to `agents:run verify`)* | `packages/renderer-canvas2d/tests/hit-test.test.ts` and `packages/renderer-svg/tests/hit-test.test.ts` add mirrored 7-case regression tests covering connection anchors, ports, selected edge endpoints, node bodies, high-zoom (`zoom > \|world\|`) handles, strengthened Case 6 off-screen overflowing handles (both selected-edge endpoint with `selectedEdgeIds.length <= 16` bypassing spatial broad-phase and wide-node `size.width = 1e308` source anchor entering node broad-phase, genuinely exercising `worldToScreenAxis(1e308, 2, 0)` without throwing or false-hitting), all 4 input normalizers, and non-finite `screenPoint` `Infinity` preservation. `packages/renderer-svg/tests/decorations-background-edge-style.test.ts` covers spanning `zoom: 2` (x/y) and `zoom: 1e308` in `updateBackgroundLayer`. Targeted checks at `49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e`: `bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests` (42 pass, 0 fail, 717 assertions) and `typecheck:self` in both renderer packages pass. Full `bun run check` remains gated on `agents:run verify`. |

### Findings

- **Missing / partial requirements:** None in the patch. (AC 4's full `bun run check` gate is executed by `agents:run verify`.)
- **Scope creep:** None. Every hunk maps directly to Issue #390; `screenToWorldAxis` is marked `@internal` and not re-exported from either package's `src/index.ts`.
- **Incorrect implementations:** None.
- **Blocking findings:** None.
- **Non-blocking notes:**
  1. In Issue #390's reproduction comment ("hitting n1's target anchor"), float64 rounding makes `1e308 + 100 === 1e308`, so `source` and `target` anchors coincide at `x = 1e308` and both renderers deterministically select `role: 'source'` first (matching pre-existing tie-break order and maintaining bit-identical Canvas 2D/SVG parity).

### Independent PR Risk Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/renderer-canvas2d/src/ and packages/renderer-svg/src/ (minimum path floor: medium) to change spanning-coordinate arithmetic in hit-testing, input normalization, and SVG background rect calculation. Impact is localized to extreme/overflowing coordinate transforms with zero public contract or export changes and unchanged fast-path arithmetic for ordinary finite coordinates, requiring focused human review rather than high-risk escalation.",
  "evidence": "Verified clean git identity (base 567dc40fd8c463b1ffa0a8cfdd4f579e70ffd84b, head 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e, tree 13c913c3e67120d0a2bc4767d7cb157edd3ab94e, binary patch sha256 484f04c26407e0d393335ea71456c21aec744fc05026174d376900ebd5bca74f) across 8 files. Confirmed bit-identical screenToWorldAxis/worldToScreenAxis helpers across both renderers matching @nodebraid/session-api semantics, executed Issue #390 reproduction script, verified 7 session-api parity cases and non-finite guards, ran bun test packages/renderer-canvas2d/tests packages/renderer-svg/tests (42 pass, 0 fail, 717 expect() calls), and ran typecheck:self on @nodebraid/renderer-canvas2d and @nodebraid/renderer-svg (both exit 0). Full bun run check remains gated on agents:run verify.",
  "rollback": "Revert commit 49fd44b26a0ba7f79a31e0867c5eb81f32c8b46e cleanly; all changes are pure in-memory coordinate arithmetic and unit tests with no persisted state, schema, dependency, or public API changes."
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
