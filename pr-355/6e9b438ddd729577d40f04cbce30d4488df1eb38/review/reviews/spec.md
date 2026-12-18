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