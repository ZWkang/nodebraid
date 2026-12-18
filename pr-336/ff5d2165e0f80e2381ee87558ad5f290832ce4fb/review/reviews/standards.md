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