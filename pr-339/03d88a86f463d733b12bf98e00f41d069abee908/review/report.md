# Verification report

Run: issue-331-r2-20261218 · ZWkang/nodebraid · issue #331

## Reviewed and published source

- Review base: `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- Independently prepared append parent: `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- Published head: `03d88a86f463d733b12bf98e00f41d069abee908`
- Reviewed local head: `03d88a86f463d733b12bf98e00f41d069abee908`
- Tree: `95a7b7afee8133f6aacb9e2c19ad2b27afb7e897`
- Complete binary patch SHA-256: `1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation under packages/plugin-history/src/history-plugin.ts (which carries a minimum path floor of medium under pr-risk) and changes Runtime Activation setup abort handling, subscriber registration identity, and reentrant snapshot notification ordering (DFS to BFS). No public signatures, error codes, diagnostic event names, persisted formats, build/CI config, or agent policies change, and existing current-round recipient-snapshot semantics are preserved.
- spec: medium — Modifies public framework runtime implementation under packages/plugin-history/src/history-plugin.ts (triggering the packages/*/src/ medium path floor) affecting Activation setup-abort lifecycle, subscriber registration identity/unsubscription, and breadth-first reentrant snapshot publication. Public TypeScript contracts, existing current-round recipient-snapshot semantics (index.test.ts:335), and connected consumers (preset-basic, adapter-react, plugin-interaction) remain compatible; no permissions, credentials, destructive state, breaking contracts, or agent/build/CI policy files are touched.
- packages/plugin-history/src/history-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation under packages/plugin-history/src/history-plugin.ts (which carries a minimum path floor of medium under pr-risk) and changes Runtime Activation setup abort handling, subscriber registration identity, and reentrant snapshot notification ordering (DFS to BFS). No public signatures, error codes, diagnostic event names, persisted formats, build/CI config, or agent policies change, and existing current-round recipient-snapshot semantics are preserved.

Evidence: Verified at head 03d88a86f463d733b12bf98e00f41d069abee908 (tree 95a7b7afee8133f6aacb9e2c19ad2b27afb7e897, binary patch sha256 1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a, clean tree). Code and peer-subscriber audit completed across history-plugin.ts, plugin-validation, plugin-port, plugin-session, plugin-kernel, runtime-cordis, and adapter-react. Read-only checks passed: bun test packages/plugin-history/tests/ (105/105), oxlint (0 warnings/errors), prettier --check, @nodebraid/plugin-history typecheck:self, git diff --check, plus adapter-react/tests (12/12) and tests/kernel-commit-preparation.test.ts (1/1). Full monorepo check and browser suites remain for agents:run verify.

Rollback: Revert commit 03d88a86f463d733b12bf98e00f41d069abee908 (git revert 03d88a86f463d733b12bf98e00f41d069abee908) to cleanly restore the prior history-plugin.ts and reentrancy-and-disposal.test.ts. All changes are confined to in-memory History Activation runtime state with no persisted data, schema migrations, or irreversible external effects.

### spec risk: medium

Impact and reasoning: Modifies public framework runtime implementation under packages/plugin-history/src/history-plugin.ts (triggering the packages/*/src/ medium path floor) affecting Activation setup-abort lifecycle, subscriber registration identity/unsubscription, and breadth-first reentrant snapshot publication. Public TypeScript contracts, existing current-round recipient-snapshot semantics (index.test.ts:335), and connected consumers (preset-basic, adapter-react, plugin-interaction) remain compatible; no permissions, credentials, destructive state, breaking contracts, or agent/build/CI policy files are touched.

Evidence: Reviewed complete diff at head 03d88a86f463d733b12bf98e00f41d069abee908 (tree 95a7b7afee8133f6aacb9e2c19ad2b27afb7e897, binary patch SHA-256 1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a) across packages/plugin-history/src/history-plugin.ts and packages/plugin-history/tests/reentrancy-and-disposal.test.ts, plus cross-checked packages/plugin-history/tests/index.test.ts:294-374, packages/runtime-cordis/src/plugin-installation.ts, packages/runtime-cordis/src/plugin-activation.ts, packages/adapter-react/src/runtime-snapshots.ts, and peer plugins (plugin-kernel, plugin-validation). Executed bun test packages/plugin-history/tests/: 105 pass, 0 fail (544 expect() calls across 10 files). Full bun run check remains required in agents:run verify.

Rollback: Revert commit 03d88a86f463d733b12bf98e00f41d069abee908 (git revert 03d88a86f463d733b12bf98e00f41d069abee908). Cleanly restores both history-plugin.ts and reentrancy-and-disposal.test.ts with no persistent data, serialized document, schema, or destructive state side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #331: fix(plugin-history): harden subscribe identity/BFS notification and setup-time abort guard

### harden-plugin-history-lifecycle

Give historyService.subscribe per-subscription identity and idempotent unsubscribe, drain publishSnapshot breadth-first with per-subscription notifiedSnapshot deduplication while preserving current-round recipient-snapshot semantics, attach context.signal abort before kernel.read and short-circuit setup registrations if disposed, and add regression tests.

Dependencies: none

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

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

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Compliance Review — Issue #331 (`@nodebraid/plugin-history`)

**Verdict:** `passed`

### Verified Revision Identity
- **Worktree:** `<WORKSPACE>` (clean working tree, `git diff --check` clean)
- **Base / Merge-Base:** `5c1ce97eff3e5ee126c485a785687234c1863c2f`
- **Head:** `03d88a86f463d733b12bf98e00f41d069abee908` (`fix(plugin-history): harden subscribe identity, BFS snapshot notify, and setup abort`)
- **Tree:** `95a7b7afee8133f6aacb9e2c19ad2b27afb7e897`
- **Complete binary patch SHA-256:** `1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a` (verified with `scripts/local-agent-run.ts` canonical `git diff --binary --full-index ...` args)
- **Changed files:**
  - `packages/plugin-history/src/history-plugin.ts`
  - `packages/plugin-history/tests/reentrancy-and-disposal.test.ts`
- **Spec source:** `<LOCAL_STATE>` (`ZWkang/nodebraid#331`, no discussion comments)
- **Observed verification:** `bun test packages/plugin-history/tests/` at `03d88a86f463d733b12bf98e00f41d069abee908` -> `105 pass, 0 fail, 544 expect() calls` across 10 files (including `packages/plugin-history/tests/index.test.ts:335`, untouched).

---

### AC-by-AC Verification

- **AC 1 — Per-subscription identity & idempotent unsubscribe:** **PASS**
  - `packages/plugin-history/src/history-plugin.ts:27-31, 81, 115-116, 645-658` replaces `Set<() => void>` with `Set<SubscriptionRegistration>` (`{ listener, active: true, notifiedSnapshot: snapshot }`). Each `subscribe()` allocates an independent registration; the returned handle guards on `if (!subscription.active) return;` before flipping `active = false` and deleting only that registration. `close()` also marks all registrations inactive before clearing. Duplicate registrations of the same function remain independent, and repeated calls to an old unsubscribe handle cannot cancel newer registrations.
- **AC 2 — BFS `publishSnapshot()`, per-subscription `notifiedSnapshot` dedup, current-round recipient-snapshot preservation, and omitting unsubscribed listeners in later rounds:** **PASS**
  - `packages/plugin-history/src/history-plugin.ts:92-93, 117, 168-204` guards reentrant `publishSnapshot()` calls with `if (notifying) { notifyPending = true; return; }` (no synchronous DFS recursion) and drains changes breadth-first via `do { notifyPending = false; for (const subscription of Array.from(subscriptions)) { ... } } while (notifyPending && !disposed);` with `finally` reset.
  - Per-subscription `subscription.notifiedSnapshot === deliveredSnapshot` prevents duplicate notifications for the same `HistorySnapshot` reference (including newly registered listeners initialized with `notifiedSnapshot: snapshot`), and subscriber faults report against `deliveredSnapshot`.
  - Iterating `Array.from(subscriptions)` per round without mid-round `active` filtering preserves current-round recipient-snapshot semantics (`packages/plugin-history/tests/index.test.ts:335` passes untouched), while unsubscribed listeners (deleted from `subscriptions`) are omitted from subsequent BFS rounds and future commits.
- **AC 3 — Setup-time `context.signal` abort handling (including already-aborted) before `kernel.read()` / `kernel.observeCommits()` / `commands.register()` and short-circuiting after `disposed`:** **PASS**
  - `packages/plugin-history/src/history-plugin.ts:86, 132-160, 437-508, 594-638` defers `kernel.read()` until after `if (context.signal.aborted) { close(); } else { context.signal.addEventListener('abort', close, { once: true }); }` and `context.own(...)`, and guards `kernel.read()`, `kernel.observeCommits()`, and all three `commands.register()` calls (`undo`, `redo`, `baseline`) with `if (!disposed)`.
  - Cross-checked with `packages/runtime-cordis/src/plugin-installation.ts:297-310`: disposal during `setup()` synchronously aborts `context.signal` (setting `disposed = true` via `close()`) while deferring `context.own` cleanup until after `setup()` returns, ensuring any already-returned `unsubscribe` or `CommandRegistration` handle is cleaned up on rollback.
- **AC 4 — Automated regression tests for all three defects & full `bun run check`:** **PASS (unit/package suite verified; full `bun run check` deferred to `agents:run verify`)**
  - `packages/plugin-history/tests/reentrancy-and-disposal.test.ts:321-582` adds 4 focused regression tests covering H-1 (`subscribe` identity & idempotent unsubscribe), H-2 (recipient snapshot preservation + BFS reentrant `markSaved` without duplicate identical-snapshot delivery + late-subscriber behavior), and H-3 (setup-time disposal during `kernel.read()`, `kernel.observeCommits()`, and first `commands.register()`).
  - No existing tests or assertions were weakened, removed, or skipped. Full `bun run check` was not run by this read-only subagent and remains an explicit `agents:run verify` gate.

---

### Findings

- **(a) Missing or partial requirements:** None (blocking).
- **(b) Scope creep:** None. Every hunk in both files directly addresses Issue #331 defects H-1, H-2, H-3.
- **(c) Incorrect implementations / contract violations:** None.
- **Non-blocking test-coverage observations:**
  1. In `packages/plugin-history/tests/reentrancy-and-disposal.test.ts:351-378` (re: AC 2 *"omitting unsubscribed listeners from subsequent rounds"*), `sub1` calls `unsub2()` and `markSaved()` before `sub2` runs in Round 1, so `sub2` receives the clean snapshot in Round 1 and no subsequent listener mutates state to a distinct third snapshot (`S3`) before Round 2. The implementation (`history-plugin.ts:185`) genuinely re-reads `Array.from(subscriptions)` each BFS round and satisfies AC 2, but this specific test would not distinguish omitting `sub2` in Round 2 from skipping it via `sub2.notifiedSnapshot === deliveredSnapshot` unless another state change occurs after `sub2` runs in Round 1.
  2. The `if (context.signal.aborted)` branch (`history-plugin.ts:132-133`, AC 3) is defensive and unreachable through `createPluginHost()` (`plugin-installation.ts:177` short-circuits before calling `setup()`), so it is verified by code inspection rather than runtime execution.

---

### PR Risk Assessment (`pr-risk`)

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime implementation under packages/plugin-history/src/history-plugin.ts (triggering the packages/*/src/ medium path floor) affecting Activation setup-abort lifecycle, subscriber registration identity/unsubscription, and breadth-first reentrant snapshot publication. Public TypeScript contracts, existing current-round recipient-snapshot semantics (index.test.ts:335), and connected consumers (preset-basic, adapter-react, plugin-interaction) remain compatible; no permissions, credentials, destructive state, breaking contracts, or agent/build/CI policy files are touched.",
  "evidence": "Reviewed complete diff at head 03d88a86f463d733b12bf98e00f41d069abee908 (tree 95a7b7afee8133f6aacb9e2c19ad2b27afb7e897, binary patch SHA-256 1f7dc52406a206858cce751ed1ad15e4763e91d51aa146b185a863251b9b287a) across packages/plugin-history/src/history-plugin.ts and packages/plugin-history/tests/reentrancy-and-disposal.test.ts, plus cross-checked packages/plugin-history/tests/index.test.ts:294-374, packages/runtime-cordis/src/plugin-installation.ts, packages/runtime-cordis/src/plugin-activation.ts, packages/adapter-react/src/runtime-snapshots.ts, and peer plugins (plugin-kernel, plugin-validation). Executed bun test packages/plugin-history/tests/: 105 pass, 0 fail (544 expect() calls across 10 files). Full bun run check remains required in agents:run verify.",
  "rollback": "Revert commit 03d88a86f463d733b12bf98e00f41d069abee908 (git revert 03d88a86f463d733b12bf98e00f41d069abee908). Cleanly restores both history-plugin.ts and reentrancy-and-disposal.test.ts with no persistent data, serialized document, schema, or destructive state side effects."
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
