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