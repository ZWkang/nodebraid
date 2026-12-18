## Spec Code Review — Issue #338 (`@nodebraid/layout-api`)

- **Axis:** Spec (`code-review` Spec axis + `pr-risk`)
- **Verdict:** `passed`
- **Issue Spec:** `ZWkang/nodebraid#338` (archived `current.md`, content digest `1dae7bdc2c8d33a47622adcf89c64b869995572551b7ed5168e5039c5277532f`; no Issue discussion comments recorded)

### Revision Identity (Verified)

- **Base / merge-base:** `384cdd12b9915d40115608daeb37bc2ceb6902c9`
- **Head:** `b6026b1b0068188c719e3df9f9e6e8507d483301`
- **Tree:** `2317c81c8a2ee40731895fd1f891077297d483301`
- **Canonical binary patch SHA-256 (`patchDigest`):** `f3f36db5b7dcb2d0354bbe93a546ecdefc8afdec8745b1e90a73356a68508224` (matches expected)
- **Working tree:** Clean (`git status --short` empty)
- **Commits (`base..head`):**
  - `b6026b1b fix(layout-api): validate proposal, positions iterable, and position entries as INVALID_PROPOSAL`
- **Changed files (2 files, +185 / -33):**
  - `packages/layout-api/src/proposal-validation.ts`
  - `packages/layout-api/tests/extended-contracts.test.ts` (append-only: +127 / -0; no existing assertions modified or weakened)

### Acceptance Criteria Verification

1. **AC 1 — Malformed `proposal`, `proposal.positions`, position entries, and `result.position` rejected with structured `LayoutError('INVALID_PROPOSAL')` and bounded details without leaking caller objects:** **Met.**
   - `proposal` non-object / `null` / array (`packages/layout-api/src/proposal-validation.ts:10-14`) throws `LayoutError('INVALID_PROPOSAL', 'Layout Proposal must be an object.', { issue: 'INVALID_PROPOSAL', receivedType: describeInputType(proposal) })` before reading `sourceRevision`.
   - `proposal.positions` non-iterable or primitive string (`:27-36`) is guarded via `iterateSafely()`, throwing `LayoutError('INVALID_PROPOSAL', 'Layout Proposal positions must be iterable.', { issue: 'INVALID_POSITIONS', receivedType: describeInputType(rawPositions) })`.
   - Position entries non-object / `null` / array (`:38-42`) throw `LayoutError('INVALID_PROPOSAL', 'Layout Proposal contains an invalid Node position entry.', { issue: 'INVALID_POSITION', receivedType: describeInputType(rawResult) })`.
   - `result.position` non-object / `null` / array (`:63-68`) throws `LayoutError('INVALID_PROPOSAL', ..., { issue: 'INVALID_POSITION', nodeId: id, receivedType: describeInputType(receivedPosition) })`, including `nodeId` once known.
   - All messages are static (or interpolate only validated `inputNodes` `id`), and `receivedType` comes from `describeInputType` (`'array'`, `'null'`, or `typeof`), preventing caller object leakage.
2. **AC 2 — `proposal.positions` iterated via `iterateSafely()` with iterator-close precedence, single-read semantics, and unchanged getter failure propagation:** **Met.**
   - `const rawPositions = proposal.positions;` reads `positions` once after `sourceRevision` validation; `result.id`, `result.position`, `x`, and `y` retain single-read order and precedence.
   - `iterateSafely()` closes custom iterators on early loop-body error and preserves the abrupt `LayoutError` (or getter error) even if `iterator.return()` throws.
   - All existing `packages/layout-api/tests/proposal-values.test.ts` single-read, precedence, and getter-error propagation tests pass unmodified.
3. **AC 3 — Existing tests continue to pass and new regression tests cover every malformed shape and iterator-close precedence:** **Met (with read-only scope limit noted below).**
   - `packages/layout-api/tests/extended-contracts.test.ts:716-841` adds regression coverage for malformed `proposal`, malformed/non-iterable/string/`secretObject` `proposal.positions` (asserting no secret leakage), malformed position entries, malformed `result.position` (with `nodeId`), and custom iterator `return()` close precedence.
   - Zero existing tests or assertions were weakened or removed.

### Findings

- **(a) Missing or partial requirements:** None.
- **(b) Scope creep:** None — diff is strictly confined to the four validation guards, `iterateSafely()` wrapping of `proposal.positions`, and matching regression tests.
- **(c) Wrong implementation:** None.

### Executed Checks & Verification Limits

- `bun test packages/layout-api/tests/`: **PASS** — `166 pass, 0 fail` across `10` files (`1217 expect()` calls), including `proposal-values.test.ts`, `diagnostic-values.test.ts`, `proposal-validation.test.ts`, and `extended-contracts.test.ts`.
- `bun run --filter '@nodebraid/layout-api' typecheck:self`: **PASS** (`tsgo --noEmit -p tsconfig.json`).
- Issue #338 reproduction script at `b6026b1b0068188c719e3df9f9e6e8507d483301`: **PASS** — all 8 cases threw `LayoutError` (`domain: 'layout'`, `code: 'INVALID_PROPOSAL'`):
  - `null proposal` => `{ issue: 'INVALID_PROPOSAL', receivedType: 'null' }`
  - `array proposal` => `{ issue: 'INVALID_PROPOSAL', receivedType: 'array' }`
  - `non-iterable positions` => `{ issue: 'INVALID_POSITIONS', receivedType: 'number' }`
  - `string positions` => `{ issue: 'INVALID_POSITIONS', receivedType: 'string' }`
  - `null position entry` => `{ issue: 'INVALID_POSITION', receivedType: 'null' }`
  - `array position entry` => `{ issue: 'INVALID_POSITION', receivedType: 'array' }`
  - `null position point` => `{ issue: 'INVALID_POSITION', nodeId: 'a', receivedType: 'null' }`
  - `array position point` => `{ issue: 'INVALID_POSITION', nodeId: 'a', receivedType: 'array' }`
- **Verification limit (read-only review):** `packages/plugin-layout/tests/` could not be executed without writing build outputs because workspace dependency `@nodebraid/plugin-command` has no built `dist/` in this worktree; AC 3's `packages/plugin-layout` test confirmation relies on the workspace check / `agents:run verify`.

### `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework validation boundary in packages/layout-api/src/proposal-validation.ts (which carries a medium path floor under pr-risk) to replace raw TypeError/misclassified errors on malformed LayoutProposal inputs with structured LayoutError('INVALID_PROPOSAL') and wrap proposal.positions iteration in iterateSafely(). Valid proposals, single-read semantics, and getter-error propagation remain backward-compatible, with direct consumers in layout-api, plugin-layout, and layout-elk unaffected for valid inputs.",
  "evidence": "Reviewed full diff of packages/layout-api/src/proposal-validation.ts and packages/layout-api/tests/extended-contracts.test.ts at head b6026b1b0068188c719e3df9f9e6e8507d483301 (tree 2317c81c8a2ee40731895fd1f891077297d483301, canonical patch SHA-256 f3f36db5b7dcb2d0354bbe93a546ecdefc8afdec8745b1e90a73356a68508224) plus connected callers in packages/layout-api/src/layout-engine.ts and packages/plugin-layout/src/layout-plugin.ts. Executed bun test packages/layout-api/tests/ (166 pass, 0 fail across 10 files, 1217 expect() calls), bun run --filter '@nodebraid/layout-api' typecheck:self (pass), and the Issue #338 reproduction script (all 8 malformed cases threw structured LayoutError('INVALID_PROPOSAL') with expected issue and receivedType). No existing assertions were weakened. Verification limit in read-only review: packages/plugin-layout/tests/ could not run without building workspace dependency @nodebraid/plugin-command and remains to be verified by the full workspace check.",
  "rollback": "Revert commit b6026b1b0068188c719e3df9f9e6e8507d483301 (2 files: packages/layout-api/src/proposal-validation.ts and packages/layout-api/tests/extended-contracts.test.ts) cleanly with git revert; no persistent state, schema, or irreversible side effects exist."
}
```