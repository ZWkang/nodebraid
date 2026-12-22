**What this change does:** `observeCommits` in `@nodebraid/plugin-kernel` now records the kernel's current revision (`sinceRevision`) on each subscription and skips queued commits with `revision <= sinceRevision` during `dispatch`. It also rejects non-function observers synchronously with a `TypeError` after the `SERVICE_DISPOSED` check, and adds two behavioral tests covering both guards.

**Hard violations / bugs / caller breakage:** None.
- Root cause & monotonicity: Verified `packages/kernel/src/canvas-kernel.ts` (`incrementRevision`): every net-changing `transact` strictly increments `revision` by 1 within a fresh revision-zero activation, and `view` updates only after the transaction callback succeeds. Capturing `sinceRevision: kernel.read().snapshot.revision` prevents replaying already-committed queued commits while still delivering later commits in the same dispatch wave.
- Connected callers: Inspected all five `observeCommits` consumers in `packages/*/src/` (`plugin-history`, `plugin-session`, `plugin-renderer`, `plugin-interaction`, `plugin-validation`). All pass functions and treat `read()` + `observeCommits()` as a forward-only pair.
- Boundary & error discipline: Eager `typeof observer !== 'function'` validation sits at the public entry point after `assertActive()`, keeping `SERVICE_DISPOSED` precedence and avoiding deferred diagnostic faults (ADR-0028).
- Tests & lean check: Both new tests exercise the public `KernelService` seam with ~9 net lines in `src`.

**Baseline smells (judgement calls):** None.
**Looks good. Ship.**