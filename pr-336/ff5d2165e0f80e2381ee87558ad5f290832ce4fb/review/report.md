# Verification report

Run: issue-329-r2-20261218 · ZWkang/nodebraid · issue #329

## Reviewed and published source

- Review base: `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- Independently prepared append parent: `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- Published head: `ff5d2165e0f80e2381ee87558ad5f290832ce4fb`
- Reviewed local head: `ff5d2165e0f80e2381ee87558ad5f290832ce4fb`
- Tree: `082c98dd61de66e30f12d7b7fbb443b5ac38bd5b`
- Complete binary patch SHA-256: `0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework Runtime lifecycle and abort-window synchronization behavior in packages/plugin-renderer/src/renderer-plugin.ts (which also triggers the mandatory medium path floor for packages/*/src/). Preserves compatible RendererService public contracts and ADR-0004 dependent teardown with no breaking API, permission, credential, dependency, build, or agent-policy changes; routes to focused human review (quick-human).
- spec: medium — Modifies public framework Runtime lifecycle and cross-channel synchronization logic in packages/plugin-renderer/src/renderer-plugin.ts (which carries a mandatory medium path floor under pr-risk). The change implements ADR-0004 two-phase abort suppression without altering public exports, service signatures, error codes, permissions, or build/workflow configuration, and keeps dependent teardown (releasePointer and InteractionProjectionBinding.dispose) operational during withdraw(rendererService). Focused human review of the abort guards and drain/recovery boundaries is appropriate.
- packages/plugin-renderer/src/renderer-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework Runtime lifecycle and abort-window synchronization behavior in packages/plugin-renderer/src/renderer-plugin.ts (which also triggers the mandatory medium path floor for packages/*/src/). Preserves compatible RendererService public contracts and ADR-0004 dependent teardown with no breaking API, permission, credential, dependency, build, or agent-policy changes; routes to focused human review (quick-human).

Evidence: Inspected full diff and connected runtime-cordis activation/deactivation and plugin-interaction teardown callers at base 5c1ce97eff3e5ee126c485a785687234c1863c2f, head ff5d2165e0f80e2381ee87558ad5f290832ce4fb, tree 082c98dd61de66e30f12d7b7fbb443b5ac38bd5b, patch SHA-256 0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8. Observed green read-only checks on this exact head: bun test packages/plugin-renderer/tests/ (29/29 pass, 180 expects), oxlint (0 warnings/0 errors), prettier --check (pass), @nodebraid/plugin-renderer typecheck:self (pass), and git diff --check (pass). Full cross-package/browser verification remains for agents:run verify.

Rollback: Revert commit ff5d2165e0f80e2381ee87558ad5f290832ce4fb (git revert ff5d2165e0f80e2381ee87558ad5f290832ce4fb). The change is confined to in-memory runtime synchronization and unit tests in @nodebraid/plugin-renderer with no persisted data, schema migrations, or irreversible side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework Runtime lifecycle and cross-channel synchronization logic in packages/plugin-renderer/src/renderer-plugin.ts (which carries a mandatory medium path floor under pr-risk). The change implements ADR-0004 two-phase abort suppression without altering public exports, service signatures, error codes, permissions, or build/workflow configuration, and keeps dependent teardown (releasePointer and InteractionProjectionBinding.dispose) operational during withdraw(rendererService). Focused human review of the abort guards and drain/recovery boundaries is appropriate.

Evidence: Verified at head ff5d2165e0f80e2381ee87558ad5f290832ce4fb (tree 082c98dd61de66e30f12d7b7fbb443b5ac38bd5b, patch 0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8): clean worktree, only packages/plugin-renderer/src/renderer-plugin.ts and packages/plugin-renderer/tests/index.test.ts changed with zero removed assertions; bun test packages/plugin-renderer/tests/ passed (29 pass, 0 fail, 180 expect() calls) including verified entry into bridgeSessionForView at renderer-plugin.ts:223-224; Issue #329 reproduction against packages/plugin-renderer/src/index.ts returned { resetsDelta: 0, sessionsDelta: 0, inputEvents: 0, projectionEvents: 0 }; connected callers (@nodebraid/plugin-interaction, @nodebraid/adapter-react) checked for teardown compatibility. Full bun run check remains to be confirmed by agents:run verify / CI.

Rollback: Revert commit ff5d2165e0f80e2381ee87558ad5f290832ce4fb (git revert ff5d2165e0f80e2381ee87558ad5f290832ce4fb). Rollback is clean and non-destructive with no persisted state, schema, or breaking public contract changes; reverting simply restores pre-fix post-abort sync/event delivery behavior.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #329: stop inbound synchronization and event dispatch in plugin-renderer once activation context.signal aborts

### guard-plugin-renderer-abort

Clear pendingUpdates on context.signal abort, suppress inbound kernel/session/port sync, mid-drain recovery, and input/projection dispatch once context.signal.aborted is true while keeping dependent teardown cleanup callable until context.own runs, and add regression tests.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

# Standards Code Review Report — Issue #329 (`@nodebraid/plugin-renderer`, R3 Re-verification)

**Verdict:** `passed` (`Verdict: Ship.`)

## Revision Identity (Verified)
- **Worktree:** `<WORKSPACE>`
- **Working Tree:** clean (`git status --short` empty before and after checks)
- **Base:** `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- **Head:** `ff5d2165e0f80e2381ee87558ad5f290832ce4fb` (`fix(plugin-renderer): stop inbound sync and dispatch after context.signal abort`)
- **Tree:** `082c98dd61de66e30f12d7b7fbb443b5ac38bd5b`
- **Patch SHA-256 (canonical `patchDigest`):** `0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8`
- **Changed Files:**
  - `packages/plugin-renderer/src/renderer-plugin.ts` (+45 / -20)
  - `packages/plugin-renderer/tests/index.test.ts` (+540 / -0; 1 import line updated)

## What this change does
When a renderer plugin activation starts shutting down, its `AbortSignal` (`context.signal`) fires before dependent plugins (like `plugin-interaction`) finish their async cleanup. This change stops `@nodebraid/plugin-renderer` from accepting or delivering new document, session, port, input, or projection updates during that shutdown window, clears queued updates immediately on abort, and skips recovery resets and `SYNC_FAILED` latching while leaving `RendererService` cleanup methods usable for dependent teardown (per ADR-0004). It also registers the cleanup disposer before setup subscriptions so setup-time aborts skip remaining subscriptions and cleanly unwind.

**R3 delta verification (`packages/plugin-renderer/tests/index.test.ts:1306-1380`):**
Traced against `packages/plugin-kernel/src/kernel-plugin.ts` (breadth-first `commitQueue` dispatch) and `packages/plugin-renderer/src/renderer-plugin.ts:180-230`. On revision 2 (`add(x)`), `deliverCommit(2)` records `'document:commit:2'`; the reentrant observer queues revision 3 (`remove(a), add(b)`) and immediately triggers `session([b])`, producing `pendingUpdates = [session([b]), commit(rev 3)]`. On revision 3, `deliverNextUpdate()` enters the `bridgeSessionForView(queuedCommit.commit.after)` branch (`renderer-plugin.ts:219-227`), delivers the bridged empty selection (`'session:0:0:1'`), triggers `rInst.dispose()`, and returns `false` at line 224 before splicing or calling `deliverCommit(3)`. Asserting `['document:commit:2', 'session:0:0:1']` and `faults = []` genuinely proves both entry into `bridgeSessionForView()` and suppression of `document:commit:3` (following `principle-test-behavior-not-implementation`).

## Findings

### Must fix
None.

### Should fix
None.

### Nice to have (non-blocking)
1. **Unblock gated dependent teardown in `finally` on early assertion failure** (`packages/plugin-renderer/tests/index.test.ts:1014,1093-1095`)
   - **What this is:** Test 1 pauses `abort-window-dependent`'s async cleanup on a `releaseDependent` promise to hold open the abort window while assertions run.
   - **Problem:** `releaseDependent()` is only called at line 1086 after lines 1078–1083 assert. If a future regression fails one of those assertions, `finally` runs `await host.dispose()`, which waits forever for `releaseDependent` and turns the assertion failure into a 5-second test timeout instead of immediately surfacing the failure cause (`AGENTS.md` test guideline).
   - **Fix:** Type `let releaseDependent: (() => void) | undefined;` and call `releaseDependent?.();` at the start of `finally` before `await host.dispose();`.
   - **If we skip it:** All tests still pass cleanly today; only a future failure in lines 1078–1083 would hit a timeout instead of an immediate assertion diff.

## Standards, Principles & Smell Baseline Check
- **Documented repo standards (`AGENTS.md`, `CONTEXT.md`, ADR-0004, ADR-0044):** Zero violations. Lifecycle ownership keeps `assertActive()` bound to `disposed` so dependent teardown (`releasePointer`, `binding.dispose`, `stopInput`, `stopProjection`) still works during the abort window (verified against callers in `packages/plugin-interaction/src/` and `packages/runtime-cordis/src/plugin-installation.ts`). Moving `context.own(...)` before the three subscriptions also fixes a latent setup-error unsubscribe leak if a later subscription throws.
- **Project principles applied:** `principle-boundary-discipline` (abort suppression stays owned by `plugin-renderer` without weakening public `RendererService` contracts or ADR-0004 dependent teardown), `principle-laziness-protocol` (single `isClosing()` predicate + `{ once: true }` abort listener clearing `pendingUpdates`, no speculative abstractions), `principle-test-behavior-not-implementation` (all 4 tests drive real `createPluginHost` seams and observe public deliveries/controls/faults; Subtest 3 now genuinely exercises `bridgeSessionForView`).
- **Fowler smell baseline:** No actionable smells found. Centralizing `isClosing()` avoids repeating `disposed || context.signal.aborted`, and the explicit `if (isClosing()) return` checkpoints after external calls keep control flow direct and readable under expected single-user interactive canvas load (including rapid React Strict Mode mount/unmount cycles).

## Observed Checks (at `ff5d2165e0f80e2381ee87558ad5f290832ce4fb`)
- `bun test packages/plugin-renderer/tests/`: **pass** — 29 pass, 0 fail, 180 `expect()` calls across 2 files (`index.test.ts`, `types.test.ts`) in 68ms.
- `bunx oxlint packages/plugin-renderer/src/renderer-plugin.ts packages/plugin-renderer/tests/index.test.ts`: **pass** — 0 warnings, 0 errors (96 rules).
- `bunx prettier --check packages/plugin-renderer/src/renderer-plugin.ts packages/plugin-renderer/tests/index.test.ts`: **pass** — all matched files use Prettier code style.
- `bun run --filter '@nodebraid/plugin-renderer' typecheck:self` (`tsgo --noEmit -p tsconfig.json`): **pass** — exit code 0.
- `git diff --check 5c1ce97eff3e5ee126c485a785687234c1863c2f..HEAD`: **pass** — exit code 0, no whitespace/conflict issues.
- **Not checked:** Downstream consumer test suites (`@nodebraid/plugin-interaction`, `@nodebraid/preset-basic`, `tests/boundary-reads.test.ts`), browser suites (`@nodebraid/renderer-svg`, `@nodebraid/adapter-react`, Examples App), and full workspace build/typecheck were not run in this read-only review pass because sibling workspace `dist/` artifacts are not built in this worktree (covered by `agents:run verify` / full `bun run check`).

## PR Risk Assessment (`pr-risk`)
```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime lifecycle and abort-window synchronization behavior in packages/plugin-renderer/src/renderer-plugin.ts (which also triggers the mandatory medium path floor for packages/*/src/). Preserves compatible RendererService public contracts and ADR-0004 dependent teardown with no breaking API, permission, credential, dependency, build, or agent-policy changes; routes to focused human review (quick-human).",
  "evidence": "Inspected full diff and connected runtime-cordis activation/deactivation and plugin-interaction teardown callers at base 5c1ce97eff3e5ee126c485a785687234c1863c2f, head ff5d2165e0f80e2381ee87558ad5f290832ce4fb, tree 082c98dd61de66e30f12d7b7fbb443b5ac38bd5b, patch SHA-256 0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8. Observed green read-only checks on this exact head: bun test packages/plugin-renderer/tests/ (29/29 pass, 180 expects), oxlint (0 warnings/0 errors), prettier --check (pass), @nodebraid/plugin-renderer typecheck:self (pass), and git diff --check (pass). Full cross-package/browser verification remains for agents:run verify.",
  "rollback": "Revert commit ff5d2165e0f80e2381ee87558ad5f290832ce4fb (git revert ff5d2165e0f80e2381ee87558ad5f290832ce4fb). The change is confined to in-memory runtime synchronization and unit tests in @nodebraid/plugin-renderer with no persisted data, schema migrations, or irreversible side effects."
}
```

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review (R3 Re-verification) — Issue #329 (`@nodebraid/plugin-renderer`)

- **Verdict**: `passed`
- **Spec Source**: `<LOCAL_STATE>` (`ZWkang/nodebraid#329`), `CONTEXT.md`, ADR-0004, ADR-0044, ADR-0065
- **Reviewed Worktree**: `<WORKSPACE>` (clean working tree; `git status --short` empty; `git diff --check` clean)
- **Revision Identity (verified directly)**:
  - `base`: `5c1ce97eff3e5ee126c485a785687234c1863c2f` (confirmed `merge-base`)
  - `head`: `ff5d2165e0f80e2381ee87558ad5f290832ce4fb` (`fix(plugin-renderer): stop inbound sync and dispatch after context.signal abort`)
  - `tree`: `082c98dd61de66e30f12d7b7fbb443b5ac38bd5b`
  - `patch` (canonical `patchDigest`): `0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8`
  - `changedFiles`:
    - `packages/plugin-renderer/src/renderer-plugin.ts`
    - `packages/plugin-renderer/tests/index.test.ts`

### Checks Executed at Reviewed Revision
1. `bun test packages/plugin-renderer/tests/` -> **29 pass, 0 fail, 180 `expect()` calls** across `index.test.ts` and `types.test.ts`.
2. Issue #329 executable reproduction script run directly against `./packages/plugin-renderer/src/index.ts` -> `{ resetsDelta: 0, sessionsDelta: 0, inputEvents: 0, projectionEvents: 0 }` (matches expected).

### Prior R2 Finding Re-verification (Subtest 3)
- **Confirmed fixed**: `packages/plugin-renderer/tests/index.test.ts:1306-1380` installs `sessionPlugin`, `rendererPlugin`, and a reentrant `kernel.observeCommits` observer on rev 2 that runs `transact(remove a; add b)` (queued as rev 3 while `kernelPlugin` is `dispatching`) and `session.setSelection([b])` (enqueued in `rendererPlugin` ahead of rev 3). When rev 3 arrives, `pendingUpdates` is `[session([b]), commit(rev 3)]` with `deliveredView = rev 2 ({a, x})` and `deliveredSession = [a]`. `deliverNextUpdate()` takes the `first.type === 'session'` branch, fails `isSessionResolvable([b], rev 2)`, fails `isSessionResolvable([a], rev 3)`, matches `hasQueuedSessionDroppingRemovedEntities([a], rev 3)`, and genuinely enters `bridgeSessionForView(queuedCommit.commit.after)` at `packages/plugin-renderer/src/renderer-plugin.ts:223`.
- Inside `bridgeSessionForView`, `AbortOnBridgeRenderer.updateSession` records bridged empty selection `'session:0:0:1'` and triggers `disposeRenderer()` (aborting `context.signal` and clearing `pendingUpdates`). The guard `if (isClosing()) return false;` at `renderer-plugin.ts:224` halts before `deliverCommit(queuedCommit.commit)`. Assertion `expect(recording.deliveries).toEqual(['document:commit:2', 'session:0:0:1'])` proves both entry into `bridgeSessionForView()` (`session:0:0:1` cannot originate from queued `[b]`) and suppression of `document:commit:3`.

### Acceptance Criteria Verification (AC 1–4)
- **AC 1 — Pass**:
  - `context.signal.throwIfAborted()` (`renderer-plugin.ts:41`) handles already-aborted signal before setup subscriptions; `isClosing = () => disposed || context.signal.aborted` (`L57`) and `onAbort` (`pendingUpdates.length = 0`, `L58-L60`) registered via `context.signal.addEventListener('abort', onAbort, { once: true })` (`L300`) clear `pendingUpdates` synchronously on abort.
  - Setup-time subscriptions (`kernel.observeCommits`, `session.subscribe`, `ports.subscribe`) and initial `resetToCurrentState()` are gated by `if (!isClosing())` (`L322-L338`), and all three inbound callbacks check `!isClosing()` before calling `enqueueUpdate` (and before `session.getSnapshot()` on `L329`).
  - `enqueueUpdate` (`L295`), `drainUpdates` (`L265`, `L268`), `deliverNextUpdate` (`L188`, `L190`, `L224`, `L256`), `deliverCommit` (`L149`), and `resetToCurrentState` (`L115`, `L117`, `L120`, `L122`, `L124`) stop mid-drain and multi-step delivery immediately once aborted.
  - `drainUpdates` catch paths skip post-abort recovery `resetToCurrentState(true)` (`L274`) and avoid latching/reporting `SYNC_FAILED` if abort occurs during recovery (`L278`).
  - `subscribeProjection` (`L389`) and `subscribeInput` (`listener` at `L433`, `decideDisposition` returning `undefined` at `L446`) suppress event dispatch once `isClosing()` is true.
- **AC 2 — Pass**:
  - `context.signal.addEventListener('abort', onAbort, { once: true })` (`L300`) is immediately paired with `context.own(...)` (`L301-L320`), which unconditionally executes `context.signal.removeEventListener('abort', onAbort)` (`L302`) before `if (disposed) return;`. Because `context.own` is registered before `observeCommits`/`subscribe`/`resetToCurrentState`, listener detachment and partial subscription cleanup also run if setup aborts or throws.
- **AC 3 — Pass**:
  - `assertActive()` / `assertOperational()` (`L62-L71`) and `InteractionProjectionBinding.dispose()` (`L365`) continue checking `disposed` (and `syncFailure`), not `isClosing()`. During `withdraw(rendererService)` (`context.signal.aborted === true`, `disposed === false`), dependent teardown (`stopInput`, `stopProjection`, `renderer.releasePointer(...)`, `binding.dispose()` -> `renderer.updateInteraction(null)`) continues working cleanly per ADR-0004 (verified by Tests 1 & 3.4, and connected callers `@nodebraid/plugin-interaction` and `@nodebraid/adapter-react`).
- **AC 4 — Pass (with managed-verify boundary noted)**:
  - `packages/plugin-renderer/tests/index.test.ts` adds 4 focused regression tests (`L1006-L1542`, no existing assertions weakened or removed) covering post-abort inbound sync/event suppression and dependent teardown (`L1006-L1096`), mid-drain non-throwing and throwing aborts (`L1098-L1203`), multi-step delivery/recovery aborts including `ports.snapshot`, `resetToCurrentState`, `bridgeSessionForView` (`L223-L224`), and recovery abort without `SYNC_FAILED` latch (`L1205-L1455`), and setup-time abort (`L1457-L1542`). All 29 tests in `packages/plugin-renderer/tests/` pass.
  - Verification boundary: full `bun run check` (last clause of AC 4) was not run in this read-only review subagent and remains owned by `agents:run verify` / CI.

### Findings
- **(a) Missing or partial requirements**: None.
- **(b) Scope creep**: None. Every hunk in `renderer-plugin.ts` and `tests/index.test.ts` maps directly to Issue #329 AC 1–4.
- **(c) Wrong implementation**: None.

### Risk Assessment (`pr-risk`)
```json
{
  "level": "medium",
  "rationale": "Modifies public framework Runtime lifecycle and cross-channel synchronization logic in packages/plugin-renderer/src/renderer-plugin.ts (which carries a mandatory medium path floor under pr-risk). The change implements ADR-0004 two-phase abort suppression without altering public exports, service signatures, error codes, permissions, or build/workflow configuration, and keeps dependent teardown (releasePointer and InteractionProjectionBinding.dispose) operational during withdraw(rendererService). Focused human review of the abort guards and drain/recovery boundaries is appropriate.",
  "evidence": "Verified at head ff5d2165e0f80e2381ee87558ad5f290832ce4fb (tree 082c98dd61de66e30f12d7b7fbb443b5ac38bd5b, patch 0587572a69b878fe492507d81e7c1d3a336f9483b600677a3a2d4c2092a62ca8): clean worktree, only packages/plugin-renderer/src/renderer-plugin.ts and packages/plugin-renderer/tests/index.test.ts changed with zero removed assertions; bun test packages/plugin-renderer/tests/ passed (29 pass, 0 fail, 180 expect() calls) including verified entry into bridgeSessionForView at renderer-plugin.ts:223-224; Issue #329 reproduction against packages/plugin-renderer/src/index.ts returned { resetsDelta: 0, sessionsDelta: 0, inputEvents: 0, projectionEvents: 0 }; connected callers (@nodebraid/plugin-interaction, @nodebraid/adapter-react) checked for teardown compatibility. Full bun run check remains to be confirmed by agents:run verify / CI.",
  "rollback": "Revert commit ff5d2165e0f80e2381ee87558ad5f290832ce4fb (git revert ff5d2165e0f80e2381ee87558ad5f290832ce4fb). Rollback is clean and non-destructive with no persisted state, schema, or breaking public contract changes; reverting simply restores pre-fix post-abort sync/event delivery behavior."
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
