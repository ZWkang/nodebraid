# Standards Code Review (Round 1) — Issue #381

**Verdict: `PASSED`**

## Verified Revision Identity
- **Base SHA (`HEAD^`)**: `bc6130d81d84902496d9aff73f89cfd82c53ac13` (matched)
- **Head SHA (`HEAD`)**: `af9fe2b69d6e663821f7e9296914d91720392da6` (matched)
- **Tree SHA (`HEAD^{tree}`)**: `3e8c51c5d14bb0e9016e1a7fd9883f17cf4c6a62` (matched)
- **Binary Patch SHA-256**: `86318205658b3a28edcf4ab8822dd003ea90d5c3efd5a9eb503881e57cd5f5a3` (matched)
- **Working tree**: clean (`git status --short` empty, `git diff --check` empty)
- **Changed files**: `packages/layout-elk/src/elk-layout-engine.ts` (+25/-1), `packages/layout-elk/tests/incremental.test.ts` (+93/-0)

## What This Change Does
In `packages/layout-elk/src/elk-layout-engine.ts`, `buildElkGraph` now injects `'org.eclipse.elk.stress.iterationLimit': '300'` when `config.algorithm === 'stress'` and any relevant input magnitude (`config.nodeSpacing`, `config.padding`, node `size.width`/`size.height`, or, when `isInteractive` is true, `|node.position.x|`/`|node.position.y|`) exceeds `1e145`. This prevents ELK's `StressMajorization` loop from spinning for `Integer.MAX_VALUE` (`2,147,483,647`) iterations when pairwise squared distances or stress energy overflow `Number.MAX_VALUE` (`~1.797e308`), causing `(prevStress - curStress) / prevStress` to evaluate to `NaN` (`NaN < epsilon` is `false`). Normal-range inputs remain unchanged, and `packages/layout-elk/tests/incremental.test.ts` adds regression coverage for large separation, huge node size, spanning `±1e308` fixed nodes, and normal-range non-injection.

## Standards & Engineering Assessment
- **Root-cause & edge-case verification (`principle-fix-root-causes`, `ponytail-review`)**: Verified directly against compiled `elkjs` (`StressLayoutProvider`, `StressMajorization`, `ForceLayoutProvider`, `FruchtermanReingoldModel`).
  - When `isInteractive` is `true` (incremental or any Fixed Node) and all coordinates/sizes are `<= 1e145`, node centers stay `<= 1.5e145`, pairwise `dx^2 + dy^2 <= 1.8e291` (~17 orders of magnitude below `Number.MAX_VALUE`), and stress majorization updates remain bounded by `max(|coord|) + 100 * N`, preventing `Infinity`/`NaN` energy overflow even on large graphs.
  - When `isInteractive` is `false` (`mode: 'full'`, zero Fixed Nodes), ELK's Force pre-pass randomizes positions and every node is movable in `StressMajorization`; even when extreme `size * nodeSpacing` or `nodeSpacing = 0` produces `NaN` in the Force pre-pass, iteration 0 of `StressMajorization` resets movable nodes cleanly and terminates in 2 iterations (confirmed experimentally in 128–151ms).
  - Both main-thread (`runElkLayout`) and worker (`runElkWithWorker`) execution paths share `built.graph`, so Worker-offloaded stress runs inherit the guard automatically (confirmed with a real Bun Worker).
  - `defineLayoutEngine` enforces `STRESS_CAPABILITIES` (`nested: false`, `ports: false`) before `compute`, closing nested/port stress paths.
  - `isInteractive` is computed once and reused (`principle-laziness-protocol`), `effectiveConfig` is already frozen/single-read (`ADR-0026`, `principle-boundary-discipline`), and `±1e308` spanning fixed nodes still reject with structured `LayoutError('INVALID_PROPOSAL')` rather than clamping or swallowing errors.
- **Documented standards & Fowler smell baseline (`AGENTS.md`, `CONTEXT.md`, `.agents/skills/code-review/SKILL.md`)**: Naming, formatting, typing, domain terminology, and module boundaries conform to repository standards. No hard violations or baseline code smells found.

## Findings

### Blocking
None.

### Non-blocking
1. **Spy test checks absence of `iterationLimit` without a paired positive check on the same spy** (`packages/layout-elk/tests/incremental.test.ts:L520-L542`, `principle-test-behavior-not-implementation`)
   - **What this is:** Sub-case 4 creates `spyEngine` to verify that normal-range stress inputs leave `'org.eclipse.elk.stress.iterationLimit'` undefined.
   - **Problem:** `expect(capturedOptions[0]?.['org.eclipse.elk.stress.iterationLimit']).toBeUndefined()` does not assert on the same spy that an overflow-range input *does* populate `'org.eclipse.elk.stress.iterationLimit'`; a typo in the test's option key or missing `layoutOptions` would pass vacuously. (Production correctness of the key is independently verified end-to-end by sub-cases 1–3 running real `elkjs`.)
   - **Fix:** Add one overflow-range `spyEngine.compute(...)` call (e.g., reusing `farFixedKernel` or `padding: 2e145`) and assert `expect(capturedOptions[1]?.['org.eclipse.elk.stress.iterationLimit']).toBe('300')`.
   - **If we skip it:** Normal-range non-injection could regress silently if the option key string in line 542 ever drifted.

2. **Brief rationale comment for ELK-specific threshold constants** (`packages/layout-elk/src/elk-layout-engine.ts:L27-L28`, readability / judgement call)
   - **What this is:** `STRESS_SAFE_COORDINATE_MAGNITUDE = 1e145` and `STRESS_OVERFLOW_ITERATION_LIMIT = 300`.
   - **Problem:** Unlike other ELK/GWT workaround constants in this package (e.g., `packages/layout-elk/src/elk-config.ts:L124`, `packages/layout-elk/src/elk-layout-engine.ts:L263`), these two numbers lack a one-line comment explaining the `sqrt(Number.MAX_VALUE) ≈ 1.34e154` / `NaN < epsilon` spin-loop threshold.
   - **Fix:** Add a one-line comment above lines 27–28 noting that `1e145` keeps squared stress energy safely below `Number.MAX_VALUE` so ELK's `(prev - cur) / prev < epsilon` loop cannot spin on `NaN`.
   - **If we skip it:** Future maintainers must inspect `elkjs` internals or git blame to know why `1e145` was chosen.

## Verification Commands & Observed Results (at `af9fe2b69d6e663821f7e9296914d91720392da6`)
- `git rev-parse HEAD HEAD^ 'HEAD^{tree}'`, `git status --short`, `git diff --check`, `git diff --binary --full-index bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD | shasum -a 256` — all matched expected revision identity; clean tree.
- `bun test packages/layout-elk/tests` — **PASS**: 24 pass, 0 fail (191 `expect()` calls across 3 files, 718ms).
- `bunx tsgo --noEmit -p packages/layout-elk/tsconfig.json` — **PASS** (exit 0).
- `bunx oxlint packages/layout-elk/src/elk-layout-engine.ts packages/layout-elk/tests/incremental.test.ts` — **PASS**: 0 warnings, 0 errors.
- `bunx prettier --check packages/layout-elk/src/elk-layout-engine.ts packages/layout-elk/tests/incremental.test.ts` — **PASS**: all matched files formatted.
- Adversarial bounded-timeout `bun -e` checks (read-only):
  - Confirmed raw `elkjs` Stress without `iterationLimit` hangs (killed by `SIGTERM` at 1000ms) on all three reproduction graphs (`2e154` separation, `4e154` width, `±1e308` fixed nodes).
  - Confirmed `elkLayoutEngine.compute` completes in 120–507ms across 20 adversarial cases: `nodeSpacing = 0`, `nodeSpacing = 1e-320`, `width = height = nodeSpacing = 1e80`, `width = height = 1e144` with `nodeSpacing = 1e20`, `size = 1e308`, `padding = 1e308`, Y-axis `2e154` separation and `4e154` height, opposite-sign `±1e154`/`±1e308` incremental and all-fixed graphs, threshold `±1e145` with `N = 10..100` chains, and option-injection branch matrix (`normal stress`, `incremental > 1e145`, `full > 1e145 pos`, `size > 1e145`, `nodeSpacing > 1e145`, `padding > 1e145`, `layered > 1e145`).
  - Confirmed real Bun Worker (`createElkLayoutEngine({ workerFactory })`) completes `2e154` fixed-node stress layout in 134ms with identical finite positions.
- **Not checked:** Root integration tests (`tests/layout-providers.test.ts`, `tests/boundary-reads.test.ts`) could not run in this read-only worktree because sibling workspace build artifacts (`@nodebraid/core`, `@nodebraid/adapter-react`) are not built here; full monorepo checks remain covered by `agents:run verify` / CI.

## Risk Assessment
```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework provider implementation in packages/layout-elk/src/elk-layout-engine.ts (minimum path floor: medium under pr-risk). Behavior change is narrowly scoped to ELK Stress layout option injection when coordinate, size, spacing, or padding magnitudes exceed 1e145; normal-range Stress and all Layered layouts are unchanged, and no public types, exports, permissions, build scripts, or workflows are modified.",
    "evidence": "Verified at head af9fe2b69d6e663821f7e9296914d91720392da6 (tree 3e8c51c5d14bb0e9016e1a7fd9883f17cf4c6a62, binary patch sha256 86318205658b3a28edcf4ab8822dd003ea90d5c3efd5a9eb503881e57cd5f5a3). bun test packages/layout-elk/tests (24 pass, 0 fail), tsgo, oxlint, prettier --check, direct inspection of elkjs StressMajorization/ForceLayoutProvider internals, raw-hang reproduction without iterationLimit, 20 bounded adversarial cases, and real Bun Worker stress verification all passed.",
    "rollback": "Revert commit af9fe2b69d6e663821f7e9296914d91720392da6 cleanly via git revert; pure runtime option-selection change with no persistent state, schema, dependency, or API compatibility side effects."
  }
}
```
