# Verification report

Run: issue-346-r1-20261218 · ZWkang/nodebraid · issue #346

## Reviewed and published source

- Review base: `f7a037801b3e8fa9557189c8d206890c087e22c1`
- Independently prepared append parent: `f7a037801b3e8fa9557189c8d206890c087e22c1`
- Published head: `6e9b438ddd729577d40f04cbce30d4488df1eb38`
- Reviewed local head: `6e9b438ddd729577d40f04cbce30d4488df1eb38`
- Tree: `5ee3a6ef64f69f8935f5920092f6db9b9d34ee24`
- Complete binary patch SHA-256: `845bee3a1a3af970fbc1371bbcd39683f38dfe4e0a33429bbff9b69aac466cb2`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation under packages/canvas-fragment/src/ and packages/plugin-clipboard/src/ (minimum medium path floor) and changes runtime failure classification for overflowing materialized coordinates from downstream Kernel INVALID_GRAPH (Clipboard COMMIT_FAILED / Duplicate KernelError) to INVALID_MATERIALIZATION with forwarded message, without changing public type signatures, exports, permissions, or persistent state formats.
- spec: medium — Modifies public framework runtime sources in packages/canvas-fragment/src/materialize-canvas-fragment.ts and packages/plugin-clipboard/src/clipboard-commands.ts (which carry a medium path floor) and changes observable error classification for overflowing paste coordinates from ClipboardError('COMMIT_FAILED') to ClipboardError('INVALID_MATERIALIZATION') with forwarded CanvasFragmentError messages before kernel.transact(). Impact is well-scoped to IEEE-754 overflow edge cases with no destructive state, persistence, permission, or policy changes.
- packages/canvas-fragment/src/materialize-canvas-fragment.ts: minimum medium risk.
- packages/plugin-clipboard/src/clipboard-commands.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation under packages/canvas-fragment/src/ and packages/plugin-clipboard/src/ (minimum medium path floor) and changes runtime failure classification for overflowing materialized coordinates from downstream Kernel INVALID_GRAPH (Clipboard COMMIT_FAILED / Duplicate KernelError) to INVALID_MATERIALIZATION with forwarded message, without changing public type signatures, exports, permissions, or persistent state formats.

Evidence: Verified at head 6e9b438ddd729577d40f04cbce30d4488df1eb38 (tree 5ee3a6ef64f69f8935f5920092f6db9b9d34ee24, patch 845bee3a1a3af970fbc1371bbcd39683f38dfe4e0a33429bbff9b69aac466cb2). Audited packages/canvas-fragment/src/*, packages/plugin-clipboard/src/*, packages/plugin-duplicate-selection/src/*, packages/kernel/src/graph-validation.ts, and callers. Passed targeted bun tests (136/136 across 19 files), oxlint (0 warnings/errors), prettier --check, tsgo --noEmit across all three affected packages, and git diff --check; full bun run check remains for managed verify.

Rollback: Revert single commit 6e9b438ddd729577d40f04cbce30d4488df1eb38 cleanly with git revert; pure in-memory validation and error-message change with no persisted schema, migration, or irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework runtime sources in packages/canvas-fragment/src/materialize-canvas-fragment.ts and packages/plugin-clipboard/src/clipboard-commands.ts (which carry a medium path floor) and changes observable error classification for overflowing paste coordinates from ClipboardError('COMMIT_FAILED') to ClipboardError('INVALID_MATERIALIZATION') with forwarded CanvasFragmentError messages before kernel.transact(). Impact is well-scoped to IEEE-754 overflow edge cases with no destructive state, persistence, permission, or policy changes.

Evidence: Reviewed full diff across all 4 changed files and connected callers (plugin-clipboard, plugin-duplicate-selection) against Issue #346, CONTEXT.md, and ADRs 0077-0080 and 0099 at head 6e9b438ddd729577d40f04cbce30d4488df1eb38 (tree 5ee3a6ef64f69f8935f5920092f6db9b9d34ee24, patch 845bee3a1a3af970fbc1371bbcd39683f38dfe4e0a33429bbff9b69aac466cb2). Verified targeted suites: canvas-fragment (33/33), plugin-clipboard (66/66), plugin-duplicate-selection (37/37), package-level tsgo --noEmit for all three packages, direct Issue #346 repro snippet, and live downstream overflow runs. Full bun run check remains pending for agents:run verify.

Rollback: Revert commit 6e9b438ddd729577d40f04cbce30d4488df1eb38 cleanly with git revert; no schema, persisted state, or irreversible external side effects exist.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #346: reject non-finite overflow when offsetting materialized node positions or edge waypoints in @nodebraid/canvas-fragment

### reject-non-finite-materialized-coordinates

Reject non-finite translated node positions and edge waypoints with CanvasFragmentError('INVALID_MATERIALIZATION') in materializeCanvasFragment and add regression tests.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Independent Spec Compliance Review (Round 2) — Issue #346

### Spec Alignment Summary

- **(a) Missing or partial requirements:** None in the code diff.
  - **Node position overflow** (*"rejects non-finite translated node positions (`x` or `y` overflowing to `±Infinity`) with `CanvasFragmentError('INVALID_MATERIALIZATION', ...)`"*): Implemented in `packages/canvas-fragment/src/materialize-canvas-fragment.ts` via `translatePoint(node.position, acceptedOffset, 'Node position')`, validating `Number.isFinite(x) && Number.isFinite(y)` and throwing `CanvasFragmentError('INVALID_MATERIALIZATION', ...)` before freezing `{ x, y }`.
  - **Edge waypoint overflow** (*"rejects non-finite translated edge waypoints (`x` or `y` overflowing to `±Infinity`) with `CanvasFragmentError('INVALID_MATERIALIZATION', ...)`"*): Implemented via `edge.waypoints.map((point) => translatePoint(point, acceptedOffset, 'Edge waypoint'))`, preserving empty-to-`undefined` normalization and frozen outputs.
  - **Regression tests** (*"cover both node-position overflow and edge-waypoint overflow (positive and negative `Infinity`) and verify `CanvasFragmentError` (`domain: 'canvas-fragment'`, `code: 'INVALID_MATERIALIZATION'`)"*): `packages/canvas-fragment/tests/edge-waypoints.test.ts` tests `+x`, `-x`, `+y`, `-y` overflow for both node positions and edge waypoints plus canceling extreme finite coordinates (`1e308 + -1e308 -> 0`), asserting `domain: 'canvas-fragment'` and `code: 'INVALID_MATERIALIZATION'` (matching the package's existing `toThrow(expect.objectContaining(...))` convention; direct repro also confirmed `instanceof CanvasFragmentError`).
  - **Full check gate** (*"Full `bun run check` passes."*): Excluded from this read-only review scope and remains to be verified by `agents:run verify`.
- **(b) Scope creep:** None.
  - `packages/plugin-clipboard/src/clipboard-commands.ts` forwards `error.message` when wrapping `CanvasFragmentError('INVALID_MATERIALIZATION')` into `ClipboardError('INVALID_MATERIALIZATION')` (preserving `domain`, `code`, `{}` details, and `cause: error`). This directly matches Issue #346's downstream contract, prevents mislabeling coordinate overflow as an ID-mapping error, and aligns with `packages/plugin-duplicate-selection/src/duplicate-selection-command.ts` (which already forwards `error.message`).
  - `packages/plugin-clipboard/tests/failures.test.ts` updates the pre-existing `Number.MAX_VALUE + Number.MAX_VALUE` paste test from `COMMIT_FAILED` to `INVALID_MATERIALIZATION` (now rejected prior to `kernel.transact()` as required by Issue #346) and adds a dedicated `COMMIT_FAILED` test backed by a `KernelService` stub throwing `KernelError('INVALID_GRAPH')` on `clipboard-paste`, retaining atomic rollback assertions and `finally` host disposal without weakening coverage.
- **(c) Incorrect implementations:** None.
  - Connected caller `@nodebraid/plugin-duplicate-selection` (`duplicate-selection-command.ts`) already catches `CanvasFragmentError('INVALID_MATERIALIZATION')` and throws `DuplicateSelectionError('INVALID_MATERIALIZATION', error.message)` before `kernel.transact()`. Both node and waypoint overflows were verified against both downstream plugins with zero Kernel revision mutations.

### Read-Only Verification Evidence (at `6e9b438ddd729577d40f04cbce30d4488df1eb38`)

- `bun test packages/canvas-fragment/tests/`: 33 pass, 0 fail (3 files).
- `bun test packages/plugin-clipboard/tests/`: 66 pass, 0 fail (10 files; verified against freshly built `packages/canvas-fragment/dist`).
- `bun test packages/plugin-duplicate-selection/tests/`: 37 pass, 0 fail (6 files).
- Package typechecks (`bunx tsgo --noEmit -p packages/{canvas-fragment,plugin-clipboard,plugin-duplicate-selection}/tsconfig.json`): all passed (0 errors). Unscoped root `bunx tsgo --noEmit` reported 61 errors in 5 unrelated root test/benchmark files solely because unbuilt sibling workspace declarations (e.g. `@nodebraid/core`, `@nodebraid/layout-dagre`, `@nodebraid/layout-elk`) are absent in this worktree without a workspace build; zero errors in changed or dependent packages.
- Direct Issue #346 repro & downstream check: exact repro snippet, waypoint-only repro, all 8 single-axis `±Infinity` node/waypoint cases, and live `pasteClipboardCommand` / `duplicateSelectionCommand` overflow checks all threw the expected `CanvasFragmentError` / `ClipboardError` / `DuplicateSelectionError` with `INVALID_MATERIALIZATION` and unchanged Kernel revision.
- Worktree cleanliness: `git status --short` empty, `git diff --check` clean.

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
  "rationale": "Modifies public framework runtime sources in packages/canvas-fragment/src/materialize-canvas-fragment.ts and packages/plugin-clipboard/src/clipboard-commands.ts (which carry a medium path floor) and changes observable error classification for overflowing paste coordinates from ClipboardError('COMMIT_FAILED') to ClipboardError('INVALID_MATERIALIZATION') with forwarded CanvasFragmentError messages before kernel.transact(). Impact is well-scoped to IEEE-754 overflow edge cases with no destructive state, persistence, permission, or policy changes.",
  "evidence": "Reviewed full diff across all 4 changed files and connected callers (plugin-clipboard, plugin-duplicate-selection) against Issue #346, CONTEXT.md, and ADRs 0077-0080 and 0099 at head 6e9b438ddd729577d40f04cbce30d4488df1eb38 (tree 5ee3a6ef64f69f8935f5920092f6db9b9d34ee24, patch 845bee3a1a3af970fbc1371bbcd39683f38dfe4e0a33429bbff9b69aac466cb2). Verified targeted suites: canvas-fragment (33/33), plugin-clipboard (66/66), plugin-duplicate-selection (37/37), package-level tsgo --noEmit for all three packages, direct Issue #346 repro snippet, and live downstream overflow runs. Full bun run check remains pending for agents:run verify.",
  "rollback": "Revert commit 6e9b438ddd729577d40f04cbce30d4488df1eb38 cleanly with git revert; no schema, persisted state, or irreversible external side effects exist."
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
