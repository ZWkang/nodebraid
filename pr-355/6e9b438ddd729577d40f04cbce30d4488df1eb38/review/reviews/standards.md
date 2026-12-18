## Independent Standards Code Review (Round 2) — Issue #346

**What this change does:**
- Extracts a module-private `translatePoint(point, offset, label)` helper in `packages/canvas-fragment/src/materialize-canvas-fragment.ts` for translating both Node positions and Edge waypoints, rejecting non-finite floating-point overflow (`!Number.isFinite(x) || !Number.isFinite(y)`) with `CanvasFragmentError('INVALID_MATERIALIZATION', ...)` before returning frozen coordinates.
- Updates `packages/plugin-clipboard/src/clipboard-commands.ts` (`createPasteClipboardHandler`) to pass `error.message` instead of the hardcoded `'Clipboard ID materialization is invalid.'` when wrapping `CanvasFragmentError('INVALID_MATERIALIZATION')` into `ClipboardError('INVALID_MATERIALIZATION', error.message, {}, { cause: error })`.
- Adds overflow and canceling-extreme unit tests in `packages/canvas-fragment/tests/edge-waypoints.test.ts`, and splits `packages/plugin-clipboard/tests/failures.test.ts` so coordinate overflow asserts `INVALID_MATERIALIZATION` (with `canvas-fragment` `INVALID_MATERIALIZATION` cause) while preserving a dedicated `COMMIT_FAILED` test via a `KernelService` wrapper plugin (`rejectingKernelPlugin`).

### Findings
Looks good. Ship.

No hard violations of documented repository standards (`AGENTS.md`, `CONTEXT.md`, ADR-0026/0028/0029/0077/0078/0080), no Must/Should/Nice-to-have issues under `ponytail-review`, and no actionable Fowler baseline smells.

### Verification & Connected-Caller Audit
- **Boundary & root-cause alignment (`principle-boundary-discipline`, `principle-fix-root-causes`, `principle-laziness-protocol`):**
  - `materializeCanvasFragment` is the sole coordinate-addition boundary across `packages/canvas-fragment/src/`, `packages/plugin-clipboard/src/`, and `packages/plugin-duplicate-selection/src/`. Checking finiteness inside `translatePoint` eliminates the duplicated translation logic, keeps input reads strictly on already-validated frozen points/offsets (preserving single-read boundary semantics), and prevents `±Infinity` coordinates from escaping `@nodebraid/canvas-fragment`.
  - Both runtime callers handle `CanvasFragmentError('INVALID_MATERIALIZATION')` consistently: `packages/plugin-clipboard/src/clipboard-commands.ts` wraps with `code: 'INVALID_MATERIALIZATION'`, `error.message`, and `cause: error` (matching ADR-0029), and `packages/plugin-duplicate-selection/src/duplicate-selection-command.ts` already forwards `error.message` into `DuplicateSelectionError('INVALID_MATERIALIZATION')`.
  - No file in `packages/`, `src/`, `tests/`, `examples/`, or `website/` depended on the replaced hardcoded Clipboard error string; public TypeScript signatures, exports, and error code unions are unchanged.
- **Test integrity (`principle-test-behavior-not-implementation`):**
  - No existing assertions were weakened. `packages/canvas-fragment/tests/edge-waypoints.test.ts` covers `±x`/`±y` overflow on both Node positions and Edge waypoints plus opposite-sign finite cancellation (`1e308 + (-1e308) === 0`).
  - `packages/plugin-clipboard/tests/failures.test.ts` preserves `COMMIT_FAILED` coverage with `KernelError('INVALID_GRAPH', ...)` through the public `KernelService` plugin seam (`rejectingKernelPlugin`)—necessary because after this fix no valid materialized fragment can violate `packages/kernel/src/graph-validation.ts` invariants on paste—and adds `try/finally` host disposal on both tests.
- **Performance / scale assumption:** Client-side canvas copy/paste and duplicate operations (small to xlarge graphs); two `Number.isFinite` checks per point add O(1) negligible cost with zero extra allocations.
- **Read-only checks executed at verified head `6e9b438ddd729577d40f04cbce30d4488df1eb38`:**
  - `bun test packages/canvas-fragment/tests/ packages/plugin-clipboard/tests/ packages/plugin-duplicate-selection/tests/`: 136 pass, 0 fail (591 assertions across 19 files; verified `packages/canvas-fragment/dist/materialize-canvas-fragment.js` contains `translatePoint`).
  - `bunx oxlint packages/canvas-fragment packages/plugin-clipboard packages/plugin-duplicate-selection`: 0 warnings, 0 errors (41 files).
  - `bunx prettier --check` on all 4 changed files: passed.
  - `bunx tsgo --noEmit` on `packages/canvas-fragment/tsconfig.json`, `packages/plugin-clipboard/tsconfig.json`, and `packages/plugin-duplicate-selection/tsconfig.json`: 0 errors.
  - `git diff --check f7a037801b3e8fa9557189c8d206890c087e22c1 HEAD` and `git status --short`: clean.
- **Not checked:** `tests/boundary-reads.test.ts` could not execute in this read-only worktree because unrelated `@nodebraid/adapter-react` dist artifacts are absent; full `bun run check` and browser suites are deferred to `agents:run verify`.

### Verdict
`passed`

### Verified Revision Identity
- `base`: `f7a037801b3e8fa9557189c8d206890c087e22c1`
- `head`: `6e9b438ddd729577d40f04cbce30d4488df1eb38`
- `tree`: `5ee3a6ef64f69f8935f5920092f6db9b9d34ee24`
- `patch`: `845bee3a1a3af970fbc1371bbcd39683f38dfe4e0a33429bbff9b69aac466cb2`

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/canvas-fragment/src/ and packages/plugin-clipboard/src/ (minimum medium path floor) and changes runtime failure classification for overflowing materialized coordinates from downstream Kernel INVALID_GRAPH (Clipboard COMMIT_FAILED / Duplicate KernelError) to INVALID_MATERIALIZATION with forwarded message, without changing public type signatures, exports, permissions, or persistent state formats.",
  "evidence": "Verified at head 6e9b438ddd729577d40f04cbce30d4488df1eb38 (tree 5ee3a6ef64f69f8935f5920092f6db9b9d34ee24, patch 845bee3a1a3af970fbc1371bbcd39683f38dfe4e0a33429bbff9b69aac466cb2). Audited packages/canvas-fragment/src/*, packages/plugin-clipboard/src/*, packages/plugin-duplicate-selection/src/*, packages/kernel/src/graph-validation.ts, and callers. Passed targeted bun tests (136/136 across 19 files), oxlint (0 warnings/errors), prettier --check, tsgo --noEmit across all three affected packages, and git diff --check; full bun run check remains for managed verify.",
  "rollback": "Revert single commit 6e9b438ddd729577d40f04cbce30d4488df1eb38 cleanly with git revert; pure in-memory validation and error-message change with no persisted schema, migration, or irreversible side effects."
}
```