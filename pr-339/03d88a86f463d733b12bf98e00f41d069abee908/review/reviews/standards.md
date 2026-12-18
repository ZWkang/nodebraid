## Independent Standards Code Review — Issue #331 (`@nodebraid/plugin-history`)

**Verdict:** `passed` (0 blocker, 0 major, 3 minor)
**Ponytail Verdict:** Ship. (Optional lean/test-strength polish in minor findings below; `Lean: -6 lines possible`.)

### Revision Identity (Verified)
- **Worktree:** `<WORKSPACE>`
- **Base:** `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- **Head:** `03d88a86f463d733b12bf98e00f41d069abee908` (`fix(plugin-history): harden subscribe identity, BFS snapshot notify, and setup abort`)
- **Tree:** `95a7b7afee8133f6aacb9e2c19ad2b27afb7e897`
- **Canonical Binary Patch SHA-256 (`patchDigest`):** `1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a` (matches expected)
- **Working Tree:** Clean (`git status --short` empty; `git diff --check` clean)
- **Changed Files:**
  - `packages/plugin-history/src/history-plugin.ts`
  - `packages/plugin-history/tests/reentrancy-and-disposal.test.ts`

### What this change does
`packages/plugin-history/src/history-plugin.ts` replaces the bare `Set<() => void>` listener store with per-registration records (`SubscriptionRegistration`) so duplicate registrations of the same function get independent, idempotent unsubscribe handles; replaces depth-first reentrant `publishSnapshot()` recursion with a breadth-first drain loop keyed by per-registration `notifiedSnapshot` so reentrant updates (e.g., `markSaved()`, net-zero baseline, or synchronous commits outside `kernel.dispatch`) converge without duplicate identical-snapshot delivery while preserving the existing current-round recipient-snapshot contract (`index.test.ts:294-336`); and moves `context.signal` abort handling + `context.own(...)` ahead of `kernel.read()` with `if (!disposed)` guards before `kernel.read()`, `kernel.observeCommits()`, and each `commands.register()` call. `packages/plugin-history/tests/reentrancy-and-disposal.test.ts` adds regression tests for all three behaviors.

**Assumed load:** Single-threaded in-browser/Node Canvas Runtime activation with typical UI/plugin subscriber counts (tens of subscribers) and synchronous reentrant callbacks from `markSaved()`, `establishHistoryBaselineCommand`, `kernel.transact()`, or setup-time disposal/dependency loss.

---

### Findings by Severity

#### Blocker
None.

#### Major
None.

#### Minor

1. **Redundant `active` flag and widened `notifiedSnapshot` union on `SubscriptionRegistration`** (`packages/plugin-history/src/history-plugin.ts:L27-L31`, `L115`, `L647-L657`) — *Lean / Type System Discipline / Minimize Reader Load*
   - **What this is:** `SubscriptionRegistration` defines `active: boolean` and `notifiedSnapshot: HistorySnapshot | undefined`. `close()` iterates over `subscriptions` setting `subscription.active = false` before `subscriptions.clear()`, and the unsubscribe closure checks `if (!subscription.active) return; subscription.active = false;`.
   - **Problem:** First, `publishSnapshot()` intentionally does **not** check `subscription.active` (preserving `index.test.ts:L294-L336`'s current-round recipient-snapshot contract). Because each `subscribe()` creates a unique object in a private `Set`, `subscriptions.delete(subscription)` is already O(1) and idempotent even after repeated unsubscribes or `close()` clearing `subscriptions`. Keeping `active` + the `close()` loop adds 5 lines of unused state and misleads maintainers comparing with `plugin-validation`/`plugin-kernel` (where `active` suppresses mid-round delivery) into wondering whether `publishSnapshot()` forgot `if (!subscription.active) continue;`. Second, `notifiedSnapshot` is always initialized to `snapshot` (`L650`) and updated to `deliveredSnapshot` (`L189`), never `undefined` (compare `packages/plugin-validation/src/validation-runtime.ts:L66`, which types `notifiedSnapshot: ValidationSnapshot`).
   - **Fix:** Narrow `SubscriptionRegistration` to `{ readonly listener: () => void; notifiedSnapshot: HistorySnapshot }`, drop the `for` loop on `L115`, and simplify the unsubscribe closure to `() => { subscriptions.delete(subscription); }` (`-6` lines, zero behavior change).
   - **If we skip it:** Runtime behavior remains completely correct; maintainers only carry a misleading unused flag and an imprecise type union.

2. **BFS unsubscribe-omission test cannot detect hoisting `Array.from(subscriptions)` outside the BFS loop** (`packages/plugin-history/tests/reentrancy-and-disposal.test.ts:L351-L378`) — *Test Behavior, Not Implementation*
   - **What this is:** The test `'publishSnapshot preserves current-round recipient snapshot while omitting unsubscribed listeners from subsequent BFS rounds'` registers `sub1` (which calls `unsub2()` then `markSaved()`) before `sub2` and asserts `sub2Snapshots` has length 1 with `isDirty: false`.
   - **Problem:** Because `sub2` runs *after* `sub1` in Round 1, `sub2` receives the post-`markSaved()` snapshot (`S2`) in Round 1 and sets `sub2.notifiedSnapshot = S2`. In Round 2, even if `Array.from(subscriptions)` were erroneously hoisted outside `do ... while`, `subscription.notifiedSnapshot === deliveredSnapshot` would still skip `sub2`, so the test would still pass despite Round 2 failing to omit unsubscribed listeners.
   - **Fix:** Register an earlier listener `sub0` *before* `sub1`, have `sub1` call `unsub0()` alongside `unsub2()` before `markSaved()`, and assert `sub0Snapshots` has length 1 with `isDirty: true` (proving Round 2 genuinely omits `sub0` rather than skipping it via snapshot equality).
   - **If we skip it:** Production code is currently correct (`Array.from(subscriptions)` is inside `do ... while`), but a future refactor hoisting it out would not be caught by this test.

3. **Mid-setup abort sub-cases 2 and 3 do not verify rollback cleanup of already-acquired resources** (`packages/plugin-history/tests/reentrancy-and-disposal.test.ts:L485-L582`) — *Test Behavior, Not Implementation*
   - **What this is:** Sub-cases 2 and 3 of `'setup attaches context.signal abort before kernel.read and short-circuits registrations after disposal'` assert that subsequent registrations are skipped (`registerCalls === 0` / `registerCalls === 1`) when disposal happens during `observeCommits` or the first `commands.register`.
   - **Problem:** The fake hooks return silent no-ops (`() => undefined` at `L504`, `{ dispose: async () => undefined }` at `L562`) without checking that `context.own` rollback actually invoked them. (Note also minor test-harness duplication across the three sub-cases in `L422-L582`.)
   - **Fix:** Track invocation counts on the returned `unsubscribe()` (sub-case 2) and first registration `dispose()` (sub-case 3) and assert each equals `1` after `await disposePromise`.
   - **If we skip it:** Production cleanup in `context.own` (`L137-L157`) does invoke `unsubscribe?.()` and `registration?.dispose()`, and post-activation disposal is covered in `index.test.ts`, so this only leaves mid-setup rollback cleanup unasserted directly.

---

### Correctness & Standards Verification Notes
- **Reentrancy & Disposal Audit:** Verified `publishSnapshot()` `notifying`/`notifyPending` reset in `finally` (including on mid-notify disposal or `reportFault` throw), preservation of `deliveredSnapshot` in `subscriberFault` attributes, alignment with `index.test.ts:294-336` recipient-snapshot contract, convergence for reentrant `markSaved()`, net-zero `establishHistoryBaselineCommand`, and synchronous commits outside `kernel.dispatch()`. Verified `setup()` attaches `abort` / `context.own` before `kernel.read()` and guards `kernel.read()`, `observeCommits()`, and all three `commands.register()` calls against pre-aborted or mid-setup disposal without leaking listeners or registrations.
- **Peer Alignment Checked:** Compared against `packages/plugin-validation/src/validation-runtime.ts`, `packages/plugin-port/src/port-runtime.ts`, `packages/plugin-session/src/session-plugin.ts`, `packages/plugin-kernel/src/kernel-plugin.ts`, `packages/plugin-command/src/command-plugin.ts`, `packages/plugin-interaction/src/{hover-service,grid-snap,interaction-mode}.ts`, `packages/adapter-react/src/runtime-snapshots.ts`, and `packages/runtime-cordis/src/{plugin-activation,plugin-installation}.ts`.
- **ADR-0110 & Domain Terminology (`CONTEXT.md`):** Preserves read-only `HistoryService`, separate `HistorySavepointService`/`HistoryGroupService`, stable `HistorySnapshot`, and `HistoryError`/`historyDiagnosticEvents` contracts without widening public APIs.

### Observed Read-Only Checks (at `03d88a86f463d733b12bf98e00f41d069abee908`)
- `bun test packages/plugin-history/tests/` → **PASS** (`105 pass, 0 fail`, `544 expect() calls` across 10 files)
- `bunx oxlint packages/plugin-history/src/history-plugin.ts packages/plugin-history/tests/reentrancy-and-disposal.test.ts` → **PASS** (`0 warnings, 0 errors`, 96 rules)
- `bunx prettier --check packages/plugin-history/src/history-plugin.ts packages/plugin-history/tests/reentrancy-and-disposal.test.ts` → **PASS** (`All matched files use Prettier code style`)
- `bun run --filter '@nodebraid/plugin-history' typecheck:self` (`tsgo --noEmit -p tsconfig.json`) → **PASS** (exit 0)
- `git diff --check 5c1ce97eff3e5ee126c485a785687234c1863c2f..HEAD` → **PASS** (exit 0, clean)
- Downstream unit checks (already-built targets only): `tests/kernel-commit-preparation.test.ts` (`1 pass`) and `packages/adapter-react/tests/` (`12 pass`, including `useHistorySnapshot` selector tests).
- **Not checked:** Full monorepo workspace build/test (`bun run check`), sibling packages without built `dist/` in this worktree (`@nodebraid/preset-basic`, `@nodebraid/plugin-interaction`), and real browser suites (deferred to `agents:run verify`).

---

### `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework implementation under packages/plugin-history/src/history-plugin.ts (which carries a minimum path floor of medium under pr-risk) and changes Runtime Activation setup abort handling, subscriber registration identity, and reentrant snapshot notification ordering (DFS to BFS). No public signatures, error codes, diagnostic event names, persisted formats, build/CI config, or agent policies change, and existing current-round recipient-snapshot semantics are preserved.",
  "evidence": "Verified at head 03d88a86f463d733b12bf98e00f41d069abee908 (tree 95a7b7afee8133f6aacb9e2c19ad2b27afb7e897, binary patch sha256 1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a, clean tree). Code and peer-subscriber audit completed across history-plugin.ts, plugin-validation, plugin-port, plugin-session, plugin-kernel, runtime-cordis, and adapter-react. Read-only checks passed: bun test packages/plugin-history/tests/ (105/105), oxlint (0 warnings/errors), prettier --check, @nodebraid/plugin-history typecheck:self, git diff --check, plus adapter-react/tests (12/12) and tests/kernel-commit-preparation.test.ts (1/1). Full monorepo check and browser suites remain for agents:run verify.",
  "rollback": "Revert commit 03d88a86f463d733b12bf98e00f41d069abee908 (git revert 03d88a86f463d733b12bf98e00f41d069abee908) to cleanly restore the prior history-plugin.ts and reentrancy-and-disposal.test.ts. All changes are confined to in-memory History Activation runtime state with no persisted data, schema migrations, or irreversible external effects."
}
```