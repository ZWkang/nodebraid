## Independent Spec Review — Issue #347

**Verdict:** `passed`

### Verified Revision Identity
- **Spec source:** `ZWkang/nodebraid#347` (digest `64102bcec78f7e067455a4b10233202e438a88ba2456516f6007337ca0187ccd`, no open discussion comments)
- **Base:** `f7a037801b3e8fa9557189c8d206890c087e22c1` (confirmed merge-base)
- **Head:** `cf11503032251eb10ab04e0518fd536e5909ab95` (`fix(session-api): harden getNodesBounds array length and sparse-hole validation`)
- **Tree:** `8b995405ba1e19561d6c761dec201cc20cfdbb65`
- **Canonical binary patch SHA-256:** `a703a3cf69aa7b1a7dcaff3e62f1549f57511cf68b5cc03501eb2e58a5b81538`
- **Changed files:** `packages/session-api/src/geometry.ts` (+12/-2), `packages/session-api/tests/geometry.test.ts` (+83/-0); working tree clean, `git diff --check` clean

### Acceptance Criteria Verification

| # | Spec Requirement (Issue #347) | Status | Evidence |
|---|---|---|---|
| 1 | `getNodesBounds` reads `nodes.length` once, throws `TypeError` when `typeof length !== 'number'`, throws `RangeError` when not a safe integer in `[0, 0xffff_ffff]`, returns `null` when `length === 0`. | Met | `packages/session-api/src/geometry.ts:267-274,281` captures `const length: unknown = nodes.length` once, checks `typeof length !== 'number'` (`TypeError`), checks `!Number.isSafeInteger(length) \|\| length < 0 \|\| length > 0xffff_ffff` (`RangeError`), returns `null` on `length === 0`, and iterates `index < length`. |
| 2 | `getNodesBounds` guards `Object.hasOwn(nodes, index)` before reading `nodes[index]` and throws `TypeError` on sparse holes (including custom prototypes and `Array.prototype[0]`). | Met | `packages/session-api/src/geometry.ts:282-285` checks `!Object.hasOwn(nodes, index)` and throws `TypeError` prior to `nodes[index]`, preventing prototype fallback or inherited getter execution. |
| 3 | `fitViewport` inherits the hardened `getNodesBounds` boundary behavior cleanly. | Met | `packages/session-api/src/geometry.ts:372-382` delegates directly to `getNodesBounds(nodes)` with no direct `nodes` inspection; `packages/session-api/tests/geometry.test.ts:429,444` verifies `fitViewport` rejects bare sparse, custom-prototype, and `Array.prototype[0]` holes with `TypeError`. |
| 4 | Regression tests in `packages/session-api/tests/` cover sparse/inherited arrays (`Array.prototype[0]` restored in `finally`), single-read mutating Proxy `length`, and invalid Proxy `length` values (`NaN`, `-1`, `1.5`, `Infinity`, `0x1_0000_0000`, `'1'`) without element access on invalid lengths. | Met | `packages/session-api/tests/geometry.test.ts:412-493` covers all required cases (plus `null` and `undefined` for `typeof length !== 'number'`), restores `Array.prototype[0]` in `finally`, asserts `lengthReads === 1` on a shrinking Proxy, and asserts `elementAccesses === 0` across both `get` and `getOwnPropertyDescriptor` traps. |
| 5 | Full `bun run check` passes. | Pending `agents:run verify` | Per local workflow, full `bun run check` executes in `agents:run verify` after both review axes pass. Targeted `bun test packages/session-api/tests/` (17/17 pass, 166 assertions) and `@nodebraid/session-api` `typecheck:self` (`tsgo --noEmit`) passed at `cf11503032251eb10ab04e0518fd536e5909ab95`. |

### Findings
- **(a) Missing or partial requirements:** None in the code or regression tests. (AC #5 full `bun run check` remains gated on `agents:run verify` as required by the workflow.)
- **(b) Scope creep:** None. Changes are strictly confined to `getNodesBounds` in `packages/session-api/src/geometry.ts` and its regression test in `packages/session-api/tests/geometry.test.ts`.
- **(c) Wrong implementation or weakened/deleted assertions:** None. Zero existing test lines were removed or modified (`+83/-0`). `Object.hasOwn(nodes, index)` triggers `[[GetOwnProperty]]` rather than `[[Get]]`, preserving single-read element access checked by `tests/boundary-reads.test.ts` (`tests/fixtures/read-tracker.ts`).

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime-boundary validation in packages/session-api/src/geometry.ts (which carries a mandatory medium path floor for packages/*/src/) affecting exported getNodesBounds and fitViewport (re-exported via @nodebraid/core). Behavior changes only for malformed inputs (sparse/inherited array holes and invalid or mutating Proxy lengths) and remains compatible for valid dense arrays, with no permissions, credentials, build, or policy changes.",
  "evidence": "Verified exact revision cf11503032251eb10ab04e0518fd536e5909ab95 (tree 8b995405ba1e19561d6c761dec201cc20cfdbb65, binary patch SHA-256 a703a3cf69aa7b1a7dcaff3e62f1549f57511cf68b5cc03501eb2e58a5b81538) against Issue #347, inspected connected callers (fitViewport, @nodebraid/core re-exports, tests/boundary-reads.test.ts), ran bun test packages/session-api/tests/ (17 pass, 0 fail, 166 assertions) and @nodebraid/session-api typecheck:self (tsgo --noEmit, exit 0); full bun run check pending agents:run verify.",
  "rollback": "Revert commit cf11503032251eb10ab04e0518fd536e5909ab95 cleanly with git revert; changes are pure in-memory input guards and unit tests with no persistent state, schema, or external side effects."
}
```