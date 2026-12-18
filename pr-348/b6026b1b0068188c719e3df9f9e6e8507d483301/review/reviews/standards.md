# Independent Standards Code Review — Issue #338 (`@nodebraid/layout-api`)

**Verdict:** `passed` (`Ship.`)

## Verified Revision Identity
- **Base:** `384cdd12b9915d40115608daeb37bc2ceb6902c9` (also exact `merge-base` with `HEAD`)
- **Head:** `b6026b1b0068188c719e3df9f9e6e8507d483301` (`fix(layout-api): validate proposal, positions iterable, and position entries as INVALID_PROPOSAL`)
- **Tree:** `2317c81c8a2ee40731895fd1f891077297d483301`
- **Canonical binary patch SHA-256:** `f3f36db5b7dcb2d0354bbe93a546ecdefc8afdec8745b1e90a73356a68508224` (verified with `scripts/local-agent-run.ts` canonical `git diff --binary --full-index ...` flags)
- **Working tree:** clean (`git status --short --untracked-files=all` empty)
- **Changed files:**
  - `packages/layout-api/src/proposal-validation.ts` (+58 / -33)
  - `packages/layout-api/tests/extended-contracts.test.ts` (+127 / -0)

---

## Ponytail Review & Standards Assessment

**What this change does:**
`validateLayoutProposal` previously assumed the incoming `proposal` object, its `positions` iterable, each position entry, and each nested `position` object were well-formed, so malformed external Provider output crashed with raw JavaScript `TypeError` (or iterated strings character-by-character). This change adds object-shape checks and routes `proposal.positions` through the existing `iterateSafely` helper so all four malformed shapes fail with structured `LayoutError('INVALID_PROPOSAL', ...)` and bounded frozen diagnostic details, matching the validation already used for `sizes` and `edgeWaypoints`. It also adds unit tests covering malformed proposals, non-iterable positions, malformed entries/points, and custom iterator cleanup on early validation failure.

**Expected load assumed:**
Single-process client/Node runtime executing `validateLayoutProposal` once per layout command on graphs from small (~12 nodes) up to xlarge (hundreds–thousands of nodes, per repo perf tiers). One `iterateSafely` pass plus primitive/object guards per node adds negligible sub-millisecond work relative to Dagre/ELK computation and matches existing `sizes`/`edgeWaypoints` validation.

**Connected code & principles check:**
- **Callers verified:** Both production callers—`packages/layout-api/src/layout-engine.ts` (`defineLayoutEngine` line 84) and `packages/plugin-layout/src/layout-plugin.ts` (`createLayoutPlugin` line 199)—pass the Provider's raw return value directly into `validateLayoutProposal` without dereferencing it first. Fixing the shared validator fixes the root cause for all callers (`principle-fix-root-causes`).
- **Boundary discipline & ADR-0026 / ADR-0118:** Enforces runtime shape validation for untrusted Provider output at the `@nodebraid/layout-api` boundary with `LayoutError('INVALID_PROPOSAL', ...)` and bounded frozen `details` (`issue`, `receivedType`, `nodeId`) without copying untrusted objects. Preserves single-read property access (`proposal.positions` read once after `sourceRevision` validation, each entry's `id`/`position`/`x`/`y` read once in the same precedence order), preserves propagation of original getter/iterator read errors, and closes custom iterators (`IteratorClose`) on early failure without masking `LayoutError`.
- **Laziness protocol & repo conventions:** Reuses existing `iterateSafely` and `describeInputType` from `packages/layout-api/src/safe-iterable.ts` and `throwInvalidProposal`, introducing zero new helpers, config flags, or layers. Domain terminology matches `CONTEXT.md` (`Layout Proposal`, `Node`, `Fixed Node`). Formatting, linting, and typing pass cleanly.
- **Documented standard violations:** None (0 hard violations).

### Findings

#### Nice to have

1. **Leak-prevention assertion skips `error.message`** (`packages/layout-api/tests/extended-contracts.test.ts:L723-728`, `L765`)
   - **What this is:** The new test creates `secretObject` with a custom `toString()` returning `'must-not-escape'` and checks `expect(JSON.stringify(error)).not.toContain('must-not-escape')`.
   - **Problem:** In JavaScript, `Error.prototype.message` is non-enumerable, so `JSON.stringify(error)` only serializes `{ domain, code, details, name }` and skips `error.message` (verified directly against `LayoutError`). If someone later interpolated `rawPositions` into the message string (triggering `toString()`), this test would still pass—unlike `packages/layout-api/tests/diagnostic-values.test.ts:L52-53`, which checks both `error.message` and `JSON.stringify(error)`.
   - **Fix:** Add `expect(error.message).not.toContain('must-not-escape');` next to line 765 (one line; current production message is a static string so nothing leaks today).
   - **If we skip it:** No current bug, but the `toString()` trap on `secretObject` does not guard `error.message` against future regressions.

2. **Repeated object-record guard shape (Fowler smell judgement call: Duplicated Code)** (`packages/layout-api/src/proposal-validation.ts:L10`, `L38`, `L63`, plus pre-existing `L102`, `L130`, `L158`, `L196`)
   - **What this is:** The inline check `typeof x !== 'object' || x === null || Array.isArray(x)` now appears seven times in `proposal-validation.ts` (three added by this diff).
   - **Problem:** Repeating the same three-part guard across every level adds minor visual noise and risks drifting on a future edit (e.g., forgetting `Array.isArray`).
   - **Fix:** Optionally extract a local 3-line type guard (`function isRecordObject(value: unknown): value is Record<string, unknown>`) inside `proposal-validation.ts`. Keeping it inline matches `layout-input.ts` and `layout-plugin.ts`, so this is purely optional.
   - **If we skip it:** Code remains readable and consistent with sibling files; no behavioral impact.

- **Verdict:** Ship. (0 Must fix, 0 Should fix, 2 Nice to have.)
- **Not checked:** Full workspace build, downstream cross-package tests (`packages/plugin-layout/tests/`, `tests/boundary-reads.test.ts`), browser suites, and docs checks (see verification boundaries below).

---

## Observed Checks & Verification Boundaries

All read-only checks executed at commit `b6026b1b0068188c719e3df9f9e6e8507d483301` (clean worktree):
- `bun test packages/layout-api/tests/`: **PASS** (`166 pass, 0 fail`, `1217 expect() calls` across 10 files)
- `bun run --filter '@nodebraid/layout-api' typecheck:self` (`tsgo --noEmit -p tsconfig.json`): **PASS** (exit 0)
- `bunx oxlint packages/layout-api/src/proposal-validation.ts packages/layout-api/tests/extended-contracts.test.ts`: **PASS** (`0 warnings, 0 errors`)
- `bunx prettier --check packages/layout-api/src/proposal-validation.ts packages/layout-api/tests/extended-contracts.test.ts`: **PASS**
- `git diff --check 384cdd12b9915d40115608daeb37bc2ceb6902c9..HEAD`: **PASS** (exit 0, no whitespace/conflict issues)
- Read-only sanity check `bun -e` on `LayoutError`: confirmed `JSON.stringify(error)` omits non-enumerable `message`.

**Verification boundaries:**
- Read-only review did not run workspace builds, `bun run check`, browser tests, or docs checks.
- Running `bun test packages/plugin-layout/tests/ tests/boundary-reads.test.ts` directly could not resolve unbuilt sibling workspace packages (`@nodebraid/plugin-command`, `@nodebraid/adapter-react`) in this worktree; cross-package runtime and boundary-read suites remain to be exercised by managed `agents:run verify` (`bun run check`).

---

## `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime validation in packages/layout-api/src/proposal-validation.ts (minimum path floor: medium under pr-risk). The change hardens validateLayoutProposal at the @nodebraid/layout-api boundary so malformed proposals, non-iterable or string positions, and malformed position entries throw structured LayoutError('INVALID_PROPOSAL') with bounded frozen details instead of raw TypeError, while preserving valid LayoutProposal inputs, single-read semantics, getter error propagation, and custom iterator closing. No public TypeScript signatures, exports, permissions, credentials, build/workflow rules, or persisted state change.",
  "evidence": "Verified commit b6026b1b0068188c719e3df9f9e6e8507d483301 (base 384cdd12b9915d40115608daeb37bc2ceb6902c9, tree 2317c81c8a2ee40731895fd1f891077297d483301, canonical binary patch SHA-256 f3f36db5b7dcb2d0354bbe93a546ecdefc8afdec8745b1e90a73356a68508224, clean working tree) across packages/layout-api/src/proposal-validation.ts and packages/layout-api/tests/extended-contracts.test.ts, plus connected callers in packages/layout-api/src/layout-engine.ts and packages/plugin-layout/src/layout-plugin.ts. Read-only checks passed: bun test packages/layout-api/tests/ (166 pass, 0 fail), bun run --filter '@nodebraid/layout-api' typecheck:self (tsgo --noEmit), bunx oxlint (0 warnings, 0 errors), bunx prettier --check, and git diff --check. Sibling workspace packages (@nodebraid/plugin-command, @nodebraid/adapter-react) were not built in this read-only worktree, so full cross-package tests and bun run check remain for managed verify.",
  "rollback": "Revert commit b6026b1b0068188c719e3df9f9e6e8507d483301 touching packages/layout-api/src/proposal-validation.ts and packages/layout-api/tests/extended-contracts.test.ts. Pure stateless validation logic with no persisted state, schema changes, or external side effects; rollback is clean and non-destructive."
}
```