# Spec Compliance Review (Round 1) — Issue #380

## Verdict
**PASSED**

All implementation and public-seam test requirements in Issue #380 are satisfied without scope creep or public-contract regressions. (Acceptance Criterion #3 — full `bun run check` — remains to be executed by the managed `agents:run verify` gate; targeted package tests, typecheck, and independent adversarial checks all passed at this revision.)

## Verified Revision Identity
- **Base SHA (`HEAD^`)**: `bc6130d81d84902496d9aff73f89cfd82c53ac13` (matches expected)
- **Head SHA (`HEAD`)**: `e11b7317bc308c6988efc2ff2c03e33d34d412b6` (matches expected)
- **Tree SHA (`HEAD^{tree}`)**: `024a92e16aea2a8787c77de752ce84e4175a57cb` (matches expected)
- **Binary patch SHA-256** (`git diff --binary --full-index bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD`): `ec0454b11ee68add1539d5181144dd770d4f5b9ab8700b51ccf9b751f4caf486` (matches expected)
- **Worktree hygiene**: `git status --short` clean; `git diff --check` clean (both working tree and `HEAD^..HEAD`)
- **Changed files**:
  - `packages/session-api/src/geometry.ts` (modified)
  - `packages/session-api/tests/geometry.test.ts` (modified)

## Requirement-by-Requirement Traceability Matrix

| Issue #380 Requirement | Implementation / Test Reference | Verification & Status |
| --- | --- | --- |
| **Defect 1 / AC 1 — `screenToWorld`**: Avoid intermediate `screenPoint - current` overflow when dividing by `zoom > 1` yields a finite coordinate (`screenToWorld({ x: 1e308, y: 0 }, { x: -1e308, y: 0, zoom: 10 })` -> `{ x: 2e307, y: 0 }`); preserve normal-range behavior, `-0` normalization, and non-finite `RangeError`. | `packages/session-api/src/geometry.ts` (`screenToWorldAxis`, lines 227–233; `screenToWorld`, lines 282–288) | **Pass.** Uses `diff / zoom` when `screen - offset` is finite (exact normal-range equivalence) and `screen / zoom - offset / zoom` when `diff` overflows (terms necessarily share the same sign, preventing cancellation/`NaN`). Returns exact `{ x: 2e307, y: 0 }`, frozen, and throws `RangeError: Point.x/y must be a finite number.` when truly non-finite. |
| **Defect 2 / AC 1 — `worldToScreen`**: Avoid intermediate `worldPoint * current.zoom` overflow when adding opposite-sign `current` offset yields a finite coordinate (`worldToScreen({ x: 1.2e308, y: 0 }, { x: -1.5e308, y: 0, zoom: 1.6 })` -> `~{ x: 4.2e307, y: 0 }`); preserve normal-range behavior, `-0` normalization, and non-finite `RangeError`. | `packages/session-api/src/geometry.ts` (`scaledOffsetSum`, lines 235–242; `worldToScreen`, lines 274–280) | **Pass.** Uses `product + offset` when `factor * scale` is finite and halves the larger-magnitude operand (`Math.abs(factor) >= scale ? (factor / 2) * scale : factor * (scale / 2)`) before adding `offset / 2` and doubling. When `product` overflows, the halved operand is `>= 2^512` (exact `/ 2`) and any representable finite result guarantees `halfProduct` does not overflow. Repro returns `4.200000000000001e307` (~1 ulp, matching binary float64 representation of `1.6`). |
| **Defect 3 / AC 1 — `centerViewportOnPoint`**: Avoid intermediate `worldPoint * current.zoom` overflow in `target.width / 2 - worldPoint.x * current.zoom` (and `y`); repro `{ x: 0, y: 0, zoom: 1.6 }, { x: 1.2e308, y: 0 }, { width: 1.5e308, height: 100 }` -> `~{ x: -1.17e308, y: 50, zoom: 1.6 }`. | `packages/session-api/src/geometry.ts` (`centerViewportOnPoint`, lines 385–392 via `scaledOffsetSum(-worldPoint.x/y, current.zoom, target.width/height / 2)`) | **Pass.** Repro returns `{ x: -1.1700000000000001e308, y: 50, zoom: 1.6 }` (< 1 ulp from `-1.17e308`), frozen, preserves exact normal-range results, `-0` normalization, and `RangeError: Viewport.x/y must be a finite number.`. |
| **Defect 4 / AC 1 — `fitViewportToRect` / `fitViewport` (`computeFitViewport`)**: Avoid intermediate `center * zoom` overflow in `computeFitViewport`; repro `fitViewportToRect({ x: 1.2e308, y: 0, width: 0, height: 0 }, { width: 1.5e308, height: 100 }, { maxZoom: 1.6 })` -> `~{ x: -1.17e308, y: 50, zoom: 1.6 }`. | `packages/session-api/src/geometry.ts` (`computeFitViewport`, lines 244–259; `fitViewportToRect`, lines 404–409; `fitViewport`, lines 411–421) | **Pass.** Both `fitViewportToRect` and `fitViewport` share `computeFitViewport`, return `{ x: -1.1700000000000001e308, y: 50, zoom: 1.6 }`, frozen, and handle 1D/2D rects, padding, `minZoom`/`maxZoom`, `-0` normalization, and `RangeError` boundaries. |
| **AC 2 — Public-seam regression tests**: Cover all four reproduced defects and non-finite `RangeError` rejection boundaries in `packages/session-api/tests/geometry.test.ts`. | `packages/session-api/tests/geometry.test.ts` (lines 77–184) | **Pass.** Imports exclusively via `../src`, covers all four repros (`screenToWorld`, `worldToScreen`, `centerViewportOnPoint`, `fitViewportToRect`, `fitViewport`), both `scaledOffsetSum` operand branches, dyadic/max boundaries, `-0` normalization, frozen outputs, and non-finite `RangeError` rejections. No existing assertions weakened or removed. |
| **AC 3 — Full `bun run check` passes** | Deferred to managed `agents:run verify` | **Pending `agents:run verify`.** Targeted package tests and `tsgo` typecheck passed at `HEAD` in this review. |
| **Scope & public contract integrity** | `packages/session-api/src/geometry.ts`, `packages/session-api/tests/geometry.test.ts` | **Pass.** Zero scope creep; no exported signatures, types, error classes/messages, or unrelated helpers were modified. |

## Findings

### Blocking
None.

### Non-blocking
1. **Minor test breadth note (`packages/session-api/tests/geometry.test.ts`, lines 77–184)**: The added `RangeError` boundary assertions exercise the `x` axis and asymmetric operand magnitudes (`1.2e308 * 1.6` and `1.6 * 1.2e308`), without a dedicated test for equal-magnitude overflowing factors (e.g., `1.5e154 * 1.5e154 - 1.5e308`) or `y`-axis `RangeError` rejections. Independent adversarial checks confirmed both work as specified and both axes call the identical helpers, so this does not block spec compliance.

## Verification Commands & Observed Results
1. **Revision identity & hygiene**:
   - `git rev-parse HEAD HEAD^ 'HEAD^{tree}'` -> `e11b7317bc308c6988efc2ff2c03e33d34d412b6`, `bc6130d81d84902496d9aff73f89cfd82c53ac13`, `024a92e16aea2a8787c77de752ce84e4175a57cb` (exit 0)
   - `git status --short` -> empty (exit 0)
   - `git diff --check bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD && git diff --check` -> empty (exit 0)
   - `git diff --binary --full-index bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD | shasum -a 256` -> `ec0454b11ee68add1539d5181144dd770d4f5b9ab8700b51ccf9b751f4caf486` (exit 0)
2. **Package unit tests**:
   - `bun test packages/session-api/tests` -> `19 pass, 0 fail, 248 expect() calls` across 2 files (exit 0)
3. **Package typecheck**:
   - `bunx tsgo --noEmit -p packages/session-api/tsconfig.json` -> clean, no errors (exit 0)
4. **Independent adversarial `bun -e` verification against `packages/session-api/src/index.ts`**:
   - Verified all 4 Issue #380 repros (plus `fitViewport` node form) match exact mathematical values within 1 ulp (`screenToWorld` exact `2e307`).
   - Verified bit-for-bit `Object.is` normal-range equivalence across 2,436 combinations of negative/positive/subnormal/`-0`/large inputs for `screenToWorld`, `worldToScreen`, and `centerViewportOnPoint`.
   - Verified exact arbitrary-precision `BigInt` oracle across 22 `worldToScreen` overflow/cancellation/throw cases (including equal-magnitude `1.5e154 * 1.5e154`, `2^1023 * 2 - 2^971 = Number.MAX_VALUE`, and `Number.MAX_VALUE` thresholds) and 13 `screenToWorld` cases (including `zoom` just above/below overflow threshold and `Number.MIN_VALUE` zoom). Note: at the exact half-ulp rounding midpoint `factor * scale = 2^1024 - 2^970` with tiny offsets (`-1`, `-2^970`), `scaledOffsetSum` matches standard IEEE 754 non-FMA `fl(fl(a * b) + c)` semantics.
   - Verified `centerViewportOnPoint`, `fitViewportToRect`, and `fitViewport` with equal-magnitude factors, 1D/2D rects, padding, `minZoom`, and `y`-axis overflow cancellation.
   - Verified exact `RangeError` class and message labels (`Point.x/y`, `ScreenPoint.x/y`, `Viewport.x/y`) on both axes, `-0` normalization on all 4 functions, and extreme-range round-trip consistency (`worldToScreen <-> screenToWorld`, `centerViewportOnPoint -> worldToScreen`, `fitViewportToRect -> worldToScreen`).

## Risk Classification

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework coordinate-transform implementation in packages/session-api/src/geometry.ts (which carries a mandatory minimum risk floor of medium under .agents/skills/pr-risk/SKILL.md and is re-exported by @nodebraid/core and consumed by renderers). The change is a narrow, compatible bug fix affecting only intermediate overflow paths in four pure functions while preserving exact normal-range behavior, error contracts, frozen return values, and -0 normalization; no permissions, lifecycle, build/workflow config, or breaking API changes are involved.",
    "evidence": "Verified at HEAD e11b7317bc308c6988efc2ff2c03e33d34d412b6 (tree 024a92e16aea2a8787c77de752ce84e4175a57cb, patch sha256 ec0454b11ee68add1539d5181144dd770d4f5b9ab8700b51ccf9b751f4caf486) touching only packages/session-api/src/geometry.ts and packages/session-api/tests/geometry.test.ts: bun test packages/session-api/tests passed (19 pass, 0 fail, 248 expect() calls), bunx tsgo --noEmit -p packages/session-api/tsconfig.json exited 0, and independent adversarial bun -e checks confirmed all four Issue #380 repros, 2,436 normal-range bit-for-bit equivalence checks, BigInt exact-value overflow/throw boundaries, -0 normalization, and extreme-range round-trips. Full bun run check remains pending the managed agents:run verify gate.",
    "rollback": "Revert commit e11b7317bc308c6988efc2ff2c03e33d34d412b6 cleanly restores the prior arithmetic in packages/session-api/src/geometry.ts and removes the added regression test in packages/session-api/tests/geometry.test.ts with no persistent state, schema, dependency, or irreversible side effects."
  }
}
```