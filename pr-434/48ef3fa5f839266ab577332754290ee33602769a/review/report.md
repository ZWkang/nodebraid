# Verification report

Run: issue-427-r1 · ZWkang/nodebraid · issue #427

## Reviewed and published source

- Review base: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Independently prepared append parent: `655a38f45e10ef712a43b27cd86a4110e0d58aca`
- Published head: `48ef3fa5f839266ab577332754290ee33602769a`
- Reviewed local head: `48ef3fa5f839266ab577332754290ee33602769a`
- Tree: `f134461d1ba4abe007d83eeec1718dcec1b337cd`
- Complete binary patch SHA-256: `adfa2a19f23b729278e286e1af50ad581df54ddcd4eb2593626c597788c1424c`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework runtime code in packages/plugin-command/src/command-plugin.ts (medium path floor), changing CommandService.execute() Promise settlement lifecycle and runtime boundary validation for options and AbortSignal.
- spec: medium — Modifies public framework implementation in packages/plugin-command/src/command-plugin.ts (medium path floor) affecting CommandService.execute() Promise assimilation, execution lifecycle cleanup, and runtime boundary validation for options and options.signal. Valid callers remain compatible while malformed options/signal values now reject with CommandError('INVALID_COMMAND').
- packages/plugin-command/src/command-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework runtime code in packages/plugin-command/src/command-plugin.ts (medium path floor), changing CommandService.execute() Promise settlement lifecycle and runtime boundary validation for options and AbortSignal.

Evidence: Inspected pinned diff 655a38f4...48ef3fa5, full plugin-command source/contracts/tests, tests/boundary-reads.test.ts, and all packages/*/src/ callers of CommandService.execute (plugin-interaction). No hard defects found.

Rollback: Revert commit 48ef3fa5f839266ab577332754290ee33602769a; pure in-memory runtime/test change with no persisted state, schema, or public type changes.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation in packages/plugin-command/src/command-plugin.ts (medium path floor) affecting CommandService.execute() Promise assimilation, execution lifecycle cleanup, and runtime boundary validation for options and options.signal. Valid callers remain compatible while malformed options/signal values now reject with CommandError('INVALID_COMMAND').

Evidence: Inspected full diff (655a38f45e10ef712a43b27cd86a4110e0d58aca...48ef3fa5f839266ab577332754290ee33602769a) against Issue #427 spec and ran `bun test packages/plugin-command/tests/index.test.ts tests/boundary-reads.test.ts` (90 pass, 0 fail, 245 assertions). Full `bun run check` runs in `agents:run verify`.

Rollback: Revert commit 48ef3fa5f839266ab577332754290ee33602769a with `git revert`; no persistent state, schema, or external side effects are introduced.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #427: prevent execute() disposal deadlock/unhandledRejection on native Promises and validate options/signal in @nodebraid/plugin-command.

### fix-promise-assimilation

Red/green tests prove execute() awaits handler inside try/finally so native Promises with overridden/missing/throwing/single-read .then never deadlock disposal, leak abort listeners or unhandledRejection, read .then twice, or lose original rejection identity.

Dependencies: none

### fix-options-signal-validation

Red/green tests prove execute() preserves getActiveRegistration preconditions, rejects non-undefined null/primitive/array options and non-AbortSignal options.signal (short-circuiting before removeEventListener), captures addEventListener/removeEventListener once via Reflect.get/Reflect.apply, and passes tests/boundary-reads.test.ts.

Dependencies: fix-promise-assimilation

### review-and-verify

check:affected passes, independent Standards+Ponytail and Spec+pr-risk reviews both pass on the committed patch, and agents:run verify completes with exitCode 0.

Dependencies: fix-options-signal-validation

### publish-pr-and-evidence

Branch pushed and recorded via agents:run publication, non-draft [local-agent] PR opened against main with Refs #427, preview + review report published to pr-evidence, and publication-receipt.json verified by readback.

Dependencies: review-and-verify

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

**What this change does:**
Replaces `Promise.resolve(...).then(...)` in `CommandService.execute()` (`packages/plugin-command/src/command-plugin.ts`) with `try { return await handler(...); } finally { finishExecution(); }` so native Promises with null or throwing `.then` no longer deadlock disposal, leak abort listeners, or emit unhandled rejections. It also validates non-undefined `options` and `options.signal` using single-read `Reflect.get` / `Reflect.apply` capture while re-checking active registration after every caller hook, with public-seam regression tests and a `tests/boundary-reads.test.ts` entry.

**Hard violations:** None.
- Promise assimilation & lifecycle: `return await` still invokes handlers synchronously before suspending, bypasses tampered `.then` on native Promises via spec `PromiseResolve`/`PerformPromiseThen`, always runs `finishExecution()` in `finally` before caller settlement, and leaves no unhandled rejections.
- Boundary & reentrancy: Preconditions (`SERVICE_DISPOSED`, forged token `INVALID_COMMAND`, `COMMAND_NOT_FOUND`) run before options validation. `getActiveRegistration()` re-runs after reading `options.signal`, `addEventListener`, `removeEventListener`, `aborted`, and `reason`. Listener methods are read once and bound via `Reflect.apply`. Error details are `Object.freeze`'d with primitive metadata only (`commandId`, `receivedType`).
- Connected callers: All `packages/*/src/` callers (`plugin-interaction`) omit options or pass a real `AbortController.signal`; none are broken.
- Tests assert observable public contracts.

**Judgement calls (non-blocking):**
1. Duplicated inline `receivedType` and missing-method `CommandError` expressions in `command-plugin.ts` are lean and acceptable without a helper.
2. `callerSignal.aborted` boolean type is not checked separately; safe tradeoff preserving single-read `addEventListener` -> `aborted` order.

**Verdict:** Ship.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

**Spec Review Report (Issue #427, Head `48ef3fa5f839266ab577332754290ee33602769a`, Tree `f134461d1ba4abe007d83eeec1718dcec1b337cd`)**

**(a) Missing or partial requirements:** None in code or regression tests.
- AC 1 (`execute()` awaits handler inside `try { return await ... } finally { finishExecution(); }` so native Promises with overridden/missing/single-read `.then` never deadlock disposal, leak abort listeners or `unhandledRejection`, read `.then` twice, or lose original error identity): Implemented at `packages/plugin-command/src/command-plugin.ts:230-234` and verified in `packages/plugin-command/tests/index.test.ts:721-836`.
- AC 2 (Preconditions preserved; rejects invalid non-undefined `options` and `options.signal`; short-circuits invalid `addEventListener` before reading `removeEventListener`; single-read `Reflect.get`/`Reflect.apply`): Implemented at `command-plugin.ts:127-216` and verified in `packages/plugin-command/tests/index.test.ts:838-985` and `tests/boundary-reads.test.ts:1795-1831`.
- AC 3 (Regression tests cover all reproduced cases and `bun run check` passes): All reproduced cases are tested and passing locally (`bun test packages/plugin-command/tests/index.test.ts tests/boundary-reads.test.ts`: 90 pass, 0 fail); full `bun run check` runs in `agents:run verify`.

**(b) Scope creep:** None.

**(c) Incorrect implementations:** None found.

## Behavior evidence

### options-signal-validation-red

red — passed; exit 1; expected exit 1.

Before fixing options/signal validation, execute() accepted invalid non-undefined options (null/primitives/Array) and resolved instead of rejecting with CommandError('INVALID_COMMAND').

Command: `bun test packages/plugin-command/tests/index.test.ts -t "validates execute"`

[Original command output](logs/behavior-1.log)

### plugin-command-suite-green

green — passed; exit 0; expected exit 0.

After both fixes, all 22 @nodebraid/plugin-command tests pass including poisoned native Promise assimilation (null/throwing/single-read .then), custom throwing thenable, options/signal validation, short-circuiting, single-read Reflect.get/Reflect.apply, and precondition precedence.

Command: `bun test packages/plugin-command/tests/index.test.ts`

[Original command output](logs/behavior-2.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
