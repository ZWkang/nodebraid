## Spec Compliance Review (Round 2) — Issue #351

### Findings
- **(a) Missing or partial requirements:** None in the diff.
  - **AC 1** (`typeof handler === 'function'` after `assertActive()` and `getCommandId(command)` before mutating `registrations`/`commandsById`, throwing `CommandError('INVALID_COMMAND', 'Command handler must be a function.', Object.freeze({ commandId, receivedType: handler === null ? 'null' : typeof handler }))` without altering `CommandErrorCode` or copying untrusted values): Implemented verbatim in `packages/plugin-command/src/command-plugin.ts` (lines 89–100). `packages/plugin-command/src/command-error.ts` is unchanged.
  - **AC 2** (no state pollution in `registrations` or `commandsById`; `execute()` throws `COMMAND_NOT_FOUND`; subsequent valid `register()` succeeds): Verified in code (throws before both `Map.set` calls), regression test (lines 688–692, 710), and direct repro execution.
  - **AC 3** (regression tests in `packages/plugin-command/tests/index.test.ts` covering `null`, `undefined`, object, primitive; bounded `details`; no state pollution; preserved precedence): Implemented at lines 639–719.
    - Non-function inputs (`null`, `undefined`, `{ secret: 'domain-data' }`, `42`, `'not-a-function'`) each assert `CommandError` & `NodeBraidError`, `domain`, `code`, exact message, exact `details`, `Object.isFrozen(details)`, and exact keys `['commandId', 'receivedType']`.
    - **Precedence checks genuinely discriminate every boundary:**
      1. *Invalid-command vs. invalid-handler* (`service.register(forged, null)`, lines 671–685): asserts `message: 'Command must be created with defineCommand().'` and empty `details` (`{}` / `[]` keys), distinguishing `getCommandId()` from invalid-handler despite shared code `'INVALID_COMMAND'`.
      2. *Invalid-handler vs. duplicate-registration* (`service.register(command, null)` while registered, lines 694–710): asserts `INVALID_COMMAND` with `'Command handler must be a function.'` and `{ commandId, receivedType: 'null' }`, plus active handler still returns `42`.
      3. *Post-disposal vs. invalid-handler* (`service.register(command, null)` after `provider.dispose()`, lines 713–715): asserts `SERVICE_DISPOSED` rather than `INVALID_COMMAND`.
  - **AC 4** (`Full bun run check passes`): Not executed in this read-only review per scope; remains gated by managed `agents:run verify` and CI.
- **(b) Scope creep / unrequested behavior:** None. Only `packages/plugin-command/src/command-plugin.ts` and `packages/plugin-command/tests/index.test.ts` changed.
- **(c) Incorrect implementations:** None. All checks throw synchronously without invoking traps/coercion on untrusted values or mutating registry maps.

### Verification Observed (Read-Only, at `ba428d357f2afb30b100008938a37f495d02edc3`)
- `bun test packages/plugin-command/tests/`: 21 pass, 0 fail (139 assertions across 2 files).
- `bunx tsgo --noEmit -p packages/plugin-command/tsconfig.json`: exited 0.
- Issue #351 repro against `packages/plugin-command/src/index.ts`: `register(cmd, null)` threw `CommandError` (`plugin.command` / `INVALID_COMMAND`, `"Command handler must be a function."`, frozen `{"commandId":"test.cmd","receivedType":"null"}`); `execute(cmd, undefined)` threw `COMMAND_NOT_FOUND`; subsequent valid `register(cmd, () => 42)` and `execute` returned `42`.

### Verdict
`passed`

### Verified Revision Identity
- `base`: `d98ec1a132973b51b1973faab1df89d13780d8f8`
- `head`: `ba428d357f2afb30b100008938a37f495d02edc3`
- `tree`: `483aa6a21f7fd77b87ddfe4118d8264e30fd0d36`
- `patch`: `116a0bd8d04e283f6417cdd96bf3451d59d2f92e203828b0a6290b23614339bf`

```json
{
  "level": "medium",
  "rationale": "Modifies public runtime implementation in packages/plugin-command/src/command-plugin.ts (which carries the packages/*/src/ medium path floor) to synchronously reject non-function handlers at CommandService.register() with existing CommandError('INVALID_COMMAND') before mutating registration state. Existing typed callers and CommandErrorCode remain compatible, with no breaking contract, permission, or build/policy changes.",
  "evidence": "Verified diff at head ba428d357f2afb30b100008938a37f495d02edc3 (tree 483aa6a21f7fd77b87ddfe4118d8264e30fd0d36, patch 116a0bd8d04e283f6417cdd96bf3451d59d2f92e203828b0a6290b23614339bf) changing only packages/plugin-command/src/command-plugin.ts and packages/plugin-command/tests/index.test.ts. Targeted verification passed: bun test packages/plugin-command/tests/ (21 pass, 0 fail, 139 expect calls), bunx tsgo --noEmit -p packages/plugin-command/tsconfig.json (exit 0), and direct Issue #351 repro execution confirming INVALID_COMMAND rejection, frozen bounded details, no state pollution, and clean recovery. Full bun run check remains for managed verify/CI.",
  "rollback": "Revert commit ba428d357f2afb30b100008938a37f495d02edc3 with git revert; the change is purely in-memory runtime validation and unit tests with no persisted state, schema, or irreversible side effects."
}
```