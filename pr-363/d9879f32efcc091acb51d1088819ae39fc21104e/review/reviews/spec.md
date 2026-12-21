## Spec Compliance Review (Round 1) — Issue #361

**Verdict:** `passed`

### Verified Revision Identity
- **Branch:** `feat/issue-361`
- **Base (`origin/main` / `HEAD^`):** `1e75fee0d1a5d3872f1dbce39e3bbc1498945ff3`
- **Head:** `d9879f32efcc091acb51d1088819ae39fc21104e`
- **Tree:** `0b4cd234cb6ce78a903060cbc6f685ac672f9c16`
- **Binary patch SHA-256:** `3dcba357610e8ecd0f49fd6639cba207044c557f1e064d3290bfc081974bc44c`
- **Changed files (3):**
  - `packages/renderer-svg/src/svg-background.ts`
  - `packages/renderer-svg/src/edge-geometry.ts`
  - `packages/renderer-svg/tests/decorations-background-edge-style.test.ts`
- **Worktree state:** Clean (`git status --short` empty; `git diff --check` clean).

### Acceptance Criteria Trace
| AC | Spec Requirement | Status | Verification Evidence |
| --- | --- | --- | --- |
| AC 1 | `computeAdaptiveBackgroundStep` avoids `gap * zoom` underflow and `ratio` / `2 ** exponent` overflow; returns smallest finite `gap * 2^k` with `step * zoom >= minScreenGap`, or largest finite `gap * 2^k` on saturation. | **Met** | `packages/renderer-svg/src/svg-background.ts` uses `Math.log2` exponent arithmetic, `<= 2^1023` chunked scaling, saturation fallback, and `±1` step adjustment. Verified all reproductions + discrimination vs `1e75fee0`: `(1e-310, 1, 8)` `1e-310 -> 9.20418885049503` (`1e-310 * 2^1033`), `(MIN_VALUE, 1, 8)` `5e-324 -> 8`, `(1e-200, 1e-120, 8)` `1e-200 -> 1.5812676039633642e+121`, `(20, 1e-308, 8)` & `(20, 4e-308, 8)` `20 -> 20 * 2^1019`, `(1e300, 1e-308, 8)` `1e300 -> 1e300 * 2^27`, plus `MAX_VALUE` / subnormal grid (1,568 invariant checks & 1,183 exact-pow2 checks, 0 failures). |
| AC 2 | `computeStartArrow` safely scales differences (half-scaling on raw overflow, max-component normalization before `Math.hypot`) so large-coordinate diagonal/cubic routes orient start arrows accurately instead of falling back to `-sourceNormal`. | **Met** | `packages/renderer-svg/src/edge-geometry.ts` routes line and all 3 cubic probes (`control1`, `control2`, `end`) through `tryDirection` (half-scaling on non-finite `from - to`) and `tryVector` (`scale = max(|dx|, |dy|)` normalization), plus normalized `-sourceNormal` fallback. Verified vs `1e75fee0`: `createEdgeGeometry` `(0,0)->(1.5e308,1.5e308)` (`left≈(3.5355,10.6066)`, `right≈(10.6066,3.5355)` vs horizontal fallback `(10,5)/(10,-5)`), spanning `(-1e308,-1e308)->(1e308,1e308)`, subnormal `(0,0)->(MIN_VALUE,MIN_VALUE)` (fixes `sqrt(2)` distortion `(5,15)/(15,5)`), and large/spanning/subnormal cubic segments. |
| AC 3 | Regression tests in `packages/renderer-svg/tests/decorations-background-edge-style.test.ts` covering both fixes. | **Met** | Added targeted tests for `1e-310`, `Number.MIN_VALUE`, `1e-200 / 1e-120`, saturation (`20 / 1e-308`, `1e300 / 1e-308`), invalid `minScreenGap` guard (`NaN`, `0`), `createEdgeGeometry` large diagonal, and `computeStartArrow` spanning & subnormal diagonals. All new extreme-value assertions fail on base `1e75fee0` and pass on head `d9879f32`. |
| AC 4 | Full `bun run check` passes. | **Pending `agents:run verify`** | Read-only review ran `bun test packages/renderer-svg/tests/` (24 pass, 0 fail, 243 assertions) and `git diff --check` (clean). Full `bun run check` mutates `dist/` and is deferred to `agents:run verify`. |

### Findings
- **Missing or partial requirements:** None. (Non-blocking note: committed tests exercise extreme coordinates on `line` segments while cubic extreme/spanning routes share the exact same `tryDirection`/`tryVector` path and were verified directly.)
- **Scope creep:** None. Changes are strictly confined to the two `@internal` helpers and their unit test file; adding `!Number.isFinite(minScreenGap) || minScreenGap <= 0` in `computeAdaptiveBackgroundStep` preserves the pre-existing `return gap` behavior while preventing `Math.log2` on invalid inputs.
- **Wrong implementations / domain alignment:** None. Matches `CONTEXT.md` boundaries and ADR-0123 adaptive power-of-2 world background step and source-tangent start arrow semantics.

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies runtime geometry and scaling behavior inside public package source files (packages/renderer-svg/src/svg-background.ts and packages/renderer-svg/src/edge-geometry.ts), which carries a minimum path floor of medium under pr-risk. Changes are localized to two pure @internal math helpers with no public API, contract, permission, build, or workflow modifications, and preserve normal-range behavior while fixing extreme-scale overflow/underflow.",
  "evidence": "Reviewed complete diff between 1e75fee0d1a5d3872f1dbce39e3bbc1498945ff3 and d9879f32efcc091acb51d1088819ae39fc21104e (tree 0b4cd234cb6ce78a903060cbc6f685ac672f9c16, binary patch 3dcba357610e8ecd0f49fd6639cba207044c557f1e064d3290bfc081974bc44c) across packages/renderer-svg/src/svg-background.ts, packages/renderer-svg/src/edge-geometry.ts, and packages/renderer-svg/tests/decorations-background-edge-style.test.ts. Verified bun test packages/renderer-svg/tests/ (24 pass, 0 fail, 243 expects), git diff --check (clean), all Issue #361 reproductions plus 1,568-case background invariant and base-vs-head discrimination checks. Full bun run check and browser suites remain to be executed by agents:run verify.",
  "rollback": "Revert commit d9879f32efcc091acb51d1088819ae39fc21104e cleanly via git revert. No persisted state, schema, configuration, or public API migration is involved; rollback has zero destructive side effects and only restores the prior extreme-scale overflow/underflow behavior."
}
```