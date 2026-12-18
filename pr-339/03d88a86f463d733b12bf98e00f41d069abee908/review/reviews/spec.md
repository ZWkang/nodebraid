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