# Spec Compliance Review (Round 1) — Issue #381

**Verdict:** `PASSED`

## 1. Verified Revision Identity
- **Base SHA (`HEAD^`):** `bc6130d81d84902496d9aff73f89cfd82c53ac13` (verified)
- **Head SHA (`HEAD`):** `af9fe2b69d6e663821f7e9296914d91720392da6` (verified)
- **Tree SHA (`HEAD^{tree}`):** `3e8c51c5d14bb0e9016e1a7fd9883f17cf4c6a62` (verified)
- **Binary patch SHA-256 (`git diff --binary --full-index bc6130d81d84902496d9aff73f89cfd82c53ac13..HEAD`):** `86318205658b3a28edcf4ab8822dd003ea90d5c3efd5a9eb503881e57cd5f5a3` (verified)
- **Working tree hygiene:** `git status --short` clean; `git diff --check` clean.
- **Changed files:**
  - `packages/layout-elk/src/elk-layout-engine.ts` (+25 / -1)
  - `packages/layout-elk/tests/incremental.test.ts` (+93 / -0)

## 2. Requirement Traceability Matrix (Issue #381)

| Requirement / Spec Item | Status | Evidence & Analysis |
| --- | --- | --- |
| **Root cause fix**: bound `org.eclipse.elk.stress.iterationLimit` in `buildElkGraph` when stress coordinates/dimensions overflow ELK stress energy (`>= ~1.34e154` or `±1e308`) | **Met** | `packages/layout-elk/src/elk-layout-engine.ts` injects `org.eclipse.elk.stress.iterationLimit = '300'` when `config.algorithm === 'stress'` and `exceedsStressEnergySafeRange` detects `nodeSpacing`/`padding`/`size.width`/`size.height > 1e145`, or (when `isInteractive`) `abs(position.x)` or `abs(position.y) > 1e145`. Verified against `elkjs` `StressLayoutProvider` / `StressMajorization` (`mNb` propagates root options to every connected component; `VPb` terminates at `iteration >= 300`). Verified baseline unguarded `elkjs` hangs (`SIGTERM` at 1500ms) on the Issue #381 repro. |
| **AC1**: Prevent unbounded 2.1B-iteration spin loop for `>= ~1.34e154` / `±1e308` while preserving deterministic normal-range stress layout and fixed-node translation validation | **Met** | Guard threshold `1e145` leaves ~9 orders of magnitude below `sqrt(Number.MAX_VALUE) ≈ 1.34e154` (max squared distance `<= 1.25e291` below guard; verified with 50-node graphs at exact `±1e145` and `2e154`). Normal-range (`<= 1e145`) stress inputs and all `layered` inputs do not receive `iterationLimit`. `fixedComponentTranslation` / `INCONSISTENT_FIXED_TRANSLATION` validation remains untouched and enforced (verified with spy ELK returning shifted fixed position at `2e154`). |
| **AC2**: Bounded completion on `2e154` fixed-node separation (finite deterministic positions) and `±1e308` fixed-node separation (prompt finite result or structured `LayoutError('INVALID_PROPOSAL')`) | **Met** | `2e154` repro completes promptly (~12–133ms in-process, ~370ms via Worker), returning exact fixed positions and finite bitwise-deterministic movable position across repeated runs. `±1e308` fixed-node separation completes promptly (~14–124ms in-process and via Worker) with `LayoutError('INVALID_PROPOSAL')` (`INCONSISTENT_FIXED_TRANSLATION`) on both X and Y axes. |
| **AC3**: Add public-seam regression tests in `packages/layout-elk/tests/` | **Met** | Added regression test in `packages/layout-elk/tests/incremental.test.ts` covering `2e154` fixed separation, `4e154` huge node size, `±1e308` structured `LayoutError('INVALID_PROPOSAL')`, and normal-range non-injection of `org.eclipse.elk.stress.iterationLimit`. |
| **AC4**: Full `bun run check` passes | **Scoped to verify stage** | Per workflow contract, full `bun run check` is executed by `agents:run verify`. Package-level tests and typecheck passed at `af9fe2b69d6e663821f7e9296914d91720392da6`. |

## 3. Scope Creep & Public Contract Check
- **Scope creep:** None. Changes are strictly limited to `packages/layout-elk/src/elk-layout-engine.ts` and `packages/layout-elk/tests/incremental.test.ts`.
- **Public contracts:** No exported types, config fields, capabilities (`LAYERED_CAPABILITIES`, `STRESS_CAPABILITIES`), or error codes changed. Reviewed `tests/boundary-reads.test.ts` and `docs/adr/0026-validate-layout-contracts-at-their-ownership-boundaries.md`; `exceedsStressEnergySafeRange` only reads already-resolved frozen `EffectiveElkLayoutConfig` and `LayoutInput`, preserving single-read boundary semantics.

## 4. Findings

### Blocking
- None.

### Non-blocking
1. **Determinism assertion in new regression test (`packages/layout-elk/tests/incremental.test.ts`, lines 466–477):** Case 1 (`2e154` fixed-node separation) checks fixed coordinates and tight bounds on `c` from a single `compute` call rather than asserting exact equality across two repeated invocations (`expect(second).toEqual(first)`), while AC2 calls out "returning finite deterministic positions". Bitwise determinism across repeated runs was verified independently in adversarial checks; adding a second call comparison would make the regression test directly enforce determinism.
2. **Invalid hand-crafted `NaN` `LayoutInput` (`packages/layout-elk/src/elk-layout-engine.ts`, lines 323–339):** Strict `> STRESS_SAFE_COORDINATE_MAGNITUDE` evaluates `false` for `NaN` if a caller bypasses `createLayoutInput` and passes non-finite coordinates directly. Valid `LayoutInput` values created via `createLayoutInput`/`CanvasKernel` are guaranteed finite per `docs/adr/0026-validate-layout-contracts-at-their-ownership-boundaries.md`, so this is outside Issue #381's valid-input scope.

## 5. Verification Commands & Observed Results
All commands ran against `HEAD` (`af9fe2b69d6e663821f7e9296914d91720392da6`):
- `git rev-parse HEAD HEAD^ 'HEAD^{tree}'`, `git status --short`, `git diff --check`, and binary patch SHA-256: all matched expected revision identity; working tree and diff checks clean.
- `bun test packages/layout-elk/tests`: **PASS** — 24 pass, 0 fail, 191 `expect()` calls across 3 files (922ms).
- `bunx tsgo --noEmit -p packages/layout-elk/tsconfig.json`: **PASS** — exit 0, no diagnostics.
- Bounded-timeout adversarial `bun -e` checks (all passed without timeout, 13–370ms each):
  - Baseline unguarded `elkjs` without `iterationLimit` on Issue #381 repro: confirmed synchronous hang (`SIGTERM` at 1500ms timeout).
  - Exact Issue #381 repro (`2e154` fixed separation) repeated runs: finite, bitwise-deterministic (`deterministic: true`), ~133ms.
  - Boundary sweep (`x = 1e145, 1.3e154, 1.35e154, 1.4e154, 1e200, 1e307, 1e308, Number.MAX_VALUE`): finite up to `1e200`, prompt `LayoutError('INVALID_PROPOSAL')` at `>= 1e307`.
  - Y-axis (`2e154`, `±1e308`), diagonal (`1e154, 1e154`), negative (`±1e154`), huge height (`4e154`), huge width (`1e308`), `nodeSpacing` (`0`, `1e-320`, `1e20`, `1e140`, `1e155`), `padding` (`50`, `1e308`), `incremental` mode (`2e154`, `±1e308`, `1e155`), `full` mode without fixed nodes (`2e154`, `±1e308`, `size = 1e144`), `subset` mode (`2e154`), disconnected components (`2e154`), 50-node graphs at exact `±1e145` (guard false) and `2e154` (guard true): all bounded and finite (or structured `INVALID_PROPOSAL` at `±1e308`).
  - `createElkLayoutEngine({ workerFactory })` with real Bun Worker on `2e154` and `±1e308`: prompt completion (~370ms), finite positions for `2e154` and `INVALID_PROPOSAL` for `±1e308`.
  - `layered` spy check with `2e154` coords/sizes/spacing/padding: `org.eclipse.elk.stress.iterationLimit` remains `undefined`.
  - Fixed-node translation tamper spy at `2e154`: throws `LayoutError('INVALID_PROPOSAL')` (`issue: 'INCONSISTENT_FIXED_TRANSLATION'`).
  - Note: root `tests/boundary-reads.test.ts` and `tests/layout-providers.test.ts` could not execute in this read-only unbuilt worktree (workspace `dist` packages not built); full workspace check remains for `agents:run verify`.

## 6. PR Risk Assessment (`.agents/skills/pr-risk/SKILL.md`)

```json
{
  "risk": {
    "level": "medium",
    "rationale": "Modifies public framework implementation in packages/layout-elk/src/elk-layout-engine.ts (which carries a minimum path floor of medium under pr-risk) to conditionally bound ELK StressMajorization iterationLimit when coordinates, sizes, spacing, or padding exceed 1e145. Impact is narrowly scoped to extreme-magnitude ELK stress inputs; normal-range stress and layered behavior, public APIs, capabilities, error codes, and fixed-node validation are unchanged, with no high-risk security, destructive-state, contract-breaking, or workflow/policy changes.",
    "evidence": "Verified HEAD af9fe2b69d6e663821f7e9296914d91720392da6 (tree 3e8c51c5d14bb0e9016e1a7fd9883f17cf4c6a62, binary patch SHA-256 86318205658b3a28edcf4ab8822dd003ea90d5c3efd5a9eb503881e57cd5f5a3) changing only packages/layout-elk/src/elk-layout-engine.ts and packages/layout-elk/tests/incremental.test.ts. bun test packages/layout-elk/tests passed (24/24, 191 assertions); bunx tsgo --noEmit -p packages/layout-elk/tsconfig.json exited 0; bounded adversarial checks confirmed unguarded elkjs hangs on the 2e154 repro while the patched engine and Bun Worker path complete promptly across 1e145/2e154/±1e308/size/spacing/padding/incremental/subset/layered/fixed-translation cases. Full bun run check remains to be verified in agents:run verify.",
    "rollback": "Revert commit af9fe2b69d6e663821f7e9296914d91720392da6 (git revert af9fe2b69d6e663821f7e9296914d91720392da6). The change is pure in-memory layout-option computation and unit tests with no persisted state, schema changes, or irreversible side effects."
  }
}
```