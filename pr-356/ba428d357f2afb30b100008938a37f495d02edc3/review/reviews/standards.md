## Independent Standards Code Review (Round 2) — Issue #351

**What this change does:** `CommandService.register()` in `packages/plugin-command/src/command-plugin.ts` now validates `typeof handler !== 'function'` synchronously after `assertActive()` and `getCommandId(command)` and before the duplicate-registration check, throwing `CommandError('INVALID_COMMAND', 'Command handler must be a function.', Object.freeze({ commandId, receivedType }))`. `packages/plugin-command/tests/index.test.ts` adds one regression test (+82 lines, 0 deletions) covering non-function handler values, `details` immutability/keys, precedence rules, non-pollution of registrations, and active-handler preservation.

### Standards, Principles & Smell Assessment

- **Repo standards (`AGENTS.md`, `CONTRIBUTING.md`, `CONTEXT.md`, `ADR-0014`, `ADR-0029`):** No violations.
  - Preserves `@nodebraid/plugin-command` package isolation (`ADR-0014`) and `CommandError` / `NodeBraidError` structured error identity (`ADR-0029`): `details` carries only primitive strings (`commandId`, `receivedType`) and never leaks untrusted `handler` objects (`{ secret: 'domain-data' }`).
  - `typeof handler !== 'function'` and `handler === null` cannot throw or trigger proxy traps/reentrancy, and the check runs before any write to `registrations` or `commandsById`.
  - Checked all connected files (`packages/plugin-command/src/{command-definition,command-error,command-plugin,contracts,index}.ts`, `packages/diagnostics/src/nodebraid-error.ts`, `packages/plugin-command/tests/{index,types}.test.ts`) and repo-wide `.register(` callers; all valid callers pass functions and remain unaffected.
  - Commit message, naming, formatting, linting, and whitespace all conform to repo standards.
- **Applicable engineering principles:**
  - `principle-boundary-discipline`: Validation is placed at the sole registration ownership boundary (`register()`) where runtime input enters closure-private maps, without adding redundant checks in `execute()`. Precedence order is clean: `SERVICE_DISPOSED` → forged-token `INVALID_COMMAND` → non-function-handler `INVALID_COMMAND` → `COMMAND_ALREADY_REGISTERED`.
  - `principle-laziness-protocol` & `ponytail-review`: Minimal 10-line production guard with O(1) cost on registration (expected load: in-process plugin activation registering commands once per activation, zero overhead on `execute()`). No speculative helpers or new error codes.
  - `principle-type-system-discipline`: Public TypeScript contracts (`CommandService`, `CommandHandler`, `CommandErrorCode`) stay strict and invariant while runtime validation closes the JS/unsafe-cast gap.
  - `principle-test-behavior-not-implementation`: Test drives concrete inputs (`null`, `undefined`, `{ secret: 'domain-data' }`, `42`, `'not-a-function'`) through the real Plugin Host `CommandService` seam and asserts observable error contracts and registration state.
- **Test assertion audit (`packages/plugin-command/tests/index.test.ts:639-719`):**
  - Asserts `message: 'Command handler must be a function.'`, `domain: 'plugin.command'`, `code: 'INVALID_COMMAND'`, exact frozen `details` `{ commandId: 'number.validate-handler', receivedType }`, and exact key list `['commandId', 'receivedType']` across all 5 invalid handler types (lines 645–669).
  - Distinguishes invalid-command vs invalid-handler precedence on `service.register(forged, null as never)` by asserting `message: 'Command must be created with defineCommand().'`, `details` equal to `{}`, and `Object.keys(details)` equal to `[]` (lines 672–685).
  - Verifies rejected registrations do not pollute lookup (`COMMAND_NOT_FOUND`) and allow subsequent valid registration (lines 688–692).
  - Verifies handler-validation precedence over duplicate registration on an actively registered command (`INVALID_COMMAND` with `'Command handler must be a function.'` and `{ commandId: 'number.validate-handler', receivedType: 'null' }`, exact keys) without disturbing the active handler (`service.execute(command, 41)` still resolves to `42`, lines 695–710).
  - Verifies post-disposal precedence (`SERVICE_DISPOSED`, lines 714–715) and cleans up `host` in `finally`.
  - Zero existing assertions were removed, skipped, or weakened (diff is strictly `+82 / -0`).
- **Fowler smell baseline:** No findings. Considered inline `handler === null ? 'null' : typeof handler` vs `command-definition.ts:11` (`id === null ? 'null' : typeof id`) and the three inline `try/catch` blocks in the new test; neither warrants extracting an extra abstraction under `principle-laziness-protocol`.

**Findings:** None. Looks good. Ship.

### Targeted Read-Only Verification Observed

All checks executed directly on the clean `feat/issue-351` worktree at head `ba428d357f2afb30b100008938a37f495d02edc3`:

- `bun test packages/plugin-command/tests/` — **passed** (21 pass, 0 fail, 139 `expect()` calls across `tests/index.test.ts` and `tests/types.test.ts`).
- `bunx tsgo --noEmit -p packages/plugin-command/tsconfig.json` — **passed** (0 errors).
- `bunx oxlint packages/plugin-command/src/command-plugin.ts packages/plugin-command/tests/index.test.ts` — **passed** (0 warnings, 0 errors across 96 rules).
- `bunx prettier --check packages/plugin-command/src/command-plugin.ts packages/plugin-command/tests/index.test.ts` — **passed**.
- `git diff --check d98ec1a132973b51b1973faab1df89d13780d8f8...ba428d357f2afb30b100008938a37f495d02edc3` — **passed** (no whitespace/conflict issues).
- *Not checked:* Full `bun run check`, cross-package consumer test suites, and browser suites (outside targeted Standards review scope).

### Verdict

**Verdict:** `passed`

### Verified Revision Identity

- `base`: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- `head`: `ba428d357f2afb30b100008938a37f495d02edc3`
- `tree`: `483aa6a21f7fd77b87ddfe4118d8264e30fd0d36`
- `patch`: `116a0bd8d04e283f6417cdd96bf3451d59d2f92e203828b0a6290b23614339bf`

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime implementation in packages/plugin-command/src/command-plugin.ts, which carries a mandatory medium path floor under pr-risk. The change adds a localized O(1) runtime guard in CommandService.register() rejecting non-function handlers with existing CommandError('INVALID_COMMAND', ...) before map mutation, preserving TypeScript contracts, valid caller behavior, and error precedence (SERVICE_DISPOSED > forged token > invalid handler > duplicate registration). No destructive state, breaking contract, permissions, or workflow/build/policy changes are introduced, so high risk is not triggered.",
  "evidence": "Reviewed full diff (packages/plugin-command/src/command-plugin.ts +10, packages/plugin-command/tests/index.test.ts +82/-0), connected plugin-command source/types and NodeBraidError implementation, and repo-wide CommandService.register() callers. Executed targeted read-only checks at head ba428d357f2afb30b100008938a37f495d02edc3: bun test packages/plugin-command/tests/ (21 pass, 0 fail, 139 assertions), bunx tsgo --noEmit -p packages/plugin-command/tsconfig.json (pass), bunx oxlint on changed files (0 warnings, 0 errors), bunx prettier --check on changed files (pass), and git diff --check (clean). Full monorepo check and browser suites were not run in this targeted review.",
  "rollback": "Revert commit ba428d357f2afb30b100008938a37f495d02edc3 cleanly with git revert. Only two package-local files (command-plugin.ts and tests/index.test.ts) are touched, with no persisted state, schema migration, dependency changes, or irreversible side effects."
}
```