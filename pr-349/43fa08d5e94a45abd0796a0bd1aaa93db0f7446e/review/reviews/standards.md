## Standards Code Review Report — Issue #341

**Verdict:** `passed`

### Verified Revision Identity
- **Worktree:** `feat/issue-341 worktree`
- **Base:** `eeae07211baf7d21379ba3a5d7455c1c3cd27f5a` (matches `git merge-base`)
- **Head:** `43fa08d5e94a45abd0796a0bd1aaa93db0f7446e` (`fix(plugin-port): harden port array capture and connection target nodeId validation`)
- **Tree:** `e200cc843d74302f767b0f9c6f8b61d297219a0d`
- **Canonical binary patch SHA-256:** `b2465ede617126ac88bf5e8a881d84816ec157c580227c83173e81f7cad8f8f0` (verified via `scripts/local-agent-run.ts` canonical `git diff --binary --full-index ...` flags)
- **Working tree status:** clean (`git status --porcelain` empty, `git diff --check` clean)
- **Changed files:**
  - `packages/plugin-port/src/port-runtime.ts` (+26 / -3)
  - `packages/plugin-port/tests/index.test.ts` (+231 / -0; no existing tests modified, weakened, or deleted)

---

### `ponytail-review` Assessment

**What this change does:**
It hardens two runtime entry boundaries in `@nodebraid/plugin-port` (`packages/plugin-port/src/port-runtime.ts`). First, `isConnectionTargetDefined` now rejects non-object or array `node`/`target` values and missing, non-string, or empty `nodeId` values by returning `false` before invoking Port Contributions, while keeping `SERVICE_DISPOSED` checks first. Second, `resolveNodePorts` replaces `for...of` iteration over a Port Contribution's returned array with a single bounded `length` read (`0 <= length <= 0xffff_ffff`, integer number) and `Object.hasOwn(received, index)` loop so overridden `Symbol.iterator`, sparse holes, inherited prototype entries, and invalid Proxy lengths fail explicitly with `PortError('INVALID_PORT_DEFINITION')`.

**Assumed load:** Single-threaded browser/JS Canvas Runtime serving small to xlarge graphs (up to thousands of Nodes/Edges, frequent `snapshot()` calls on commits and `isConnectionTargetDefined()` calls during interactive pointer moves and edge creation/reconnection). Both edits are O(1) guard checks or O(ports-per-node) indexed iteration with zero extra allocations and avoid iterator-object allocation on the hot path.

#### Nice to have

1. **Out-of-range Proxy length check is shadowed by the missing-index check in subcase 4** (`packages/plugin-port/tests/index.test.ts:957-979`)
   - **What this is:** The new test passes Proxy-backed arrays returning invalid lengths (`NaN`, `-1`, `1.5`, `Infinity`, `0x1_0000_0000`, `'1'`) over a 1-element array `[{ id: 'p1', role: 'source' }]` and asserts `PortError('INVALID_PORT_DEFINITION')`.
   - **Problem:** Because both the length guard and the sparse-hole guard throw `INVALID_PORT_DEFINITION` with the same `details`, deleting `length > 0xffff_ffff` (or the `1.5`/`Infinity` rejections) in `port-runtime.ts:249` would still pass this test by reading index `0` and failing on missing index `1`.
   - **Fix:** Count non-`'length'` property accesses in the Proxy trap (or throw from index `0`) and assert `expect(elementReads).toBe(0)` so invalid lengths must fail before loop entry.
   - **If we skip it:** Production code in `port-runtime.ts:248-253` is still correct today, and `NaN`, `-1`, and `'1'` already fail if the length guard is broken; only a future regression deleting the `0xffff_ffff` upper bound could go unnoticed by this subcase.

**Verdict: Ship.** (0 Must fix, 0 Should fix, 1 non-blocking Nice to have)

**Not checked:** Full monorepo `bun run check`, cross-package test suites, and real Chromium browser tests (excluded per instructions while serial verify is running).

---

### Repo Standards, Edge-Case & Connected-Caller Verification

- **Logic & Edge Cases (`packages/plugin-port/src/port-runtime.ts`):**
  - **Disposal precedence (`L156, L169, L175`):** `assertActive()` runs before object/array guards and after reading `target.nodeId`/`node.id` and `target.portId`/`target.role`, preserving `SERVICE_DISPOSED` precedence even on malformed or empty inputs.
  - **Malformed `node`/`target` & `nodeId` (`L157-172`):** Non-objects (`null`, `undefined`, primitives, functions) and arrays (`Array.isArray`, including Array Proxies) return `false` without throwing raw `TypeError` or calling contributions. Checking `typeof targetNodeId !== 'string' || targetNodeId.length === 0 || actualNodeId !== targetNodeId` ensures both IDs are identical non-empty strings before reading `portId`/`role` or resolving ports.
  - **Single-read semantics:** `target.nodeId`, `node.id`, `target.portId`, `target.role`, `received.length`, and each own `received[index]` are read once. `Array.isArray` and `Object.hasOwn` do not invoke element getters or Proxy `get` traps.
  - **Bounded own-index capture (`L248-260`):** `typeof length !== 'number'` short-circuits before integer/range checks (avoiding BigInt/Symbol `TypeError` or `valueOf()` coercion). `Number.isInteger(length)` combined with `0 <= length <= 0xffff_ffff` is exact (all values in `[0, 2^32 - 1]` are safe integers) and matches `captureCanvasSnapshot` (`L343`) and peer plugins (`plugin-validation`, `plugin-grouping`, `plugin-interaction`, `edge-routing`). Sparse holes, custom prototype entries, global `Array.prototype[0]` pollution, and overridden `Symbol.iterator` are all safely handled without mutating or leaking prototype values.
  - **Error identity (ADR-0029):** Preserves `PortError` (`domain: 'plugin.port'`, `code: 'INVALID_PORT_DEFINITION'`, serializable `details: { contributionId }`) and lets getter/callback exceptions propagate untouched.
- **Connected Callers Inspected:**
  - `packages/plugin-port/src/port-runtime.ts` (`snapshot`, `isConnectionTargetDefined`) — both share `resolveNodePorts`.
  - `packages/plugin-interaction/src/create-edge-command.ts:55`, `reconnect-edge-command.ts:61`, `select-connection-helpers.ts:178`, `connection-rule.ts:75` — fully compatible; `select-connection-helpers.ts` benefits from empty `nodeId` rejection.
  - `packages/plugin-renderer/src/renderer-plugin.ts:119,148` — calls `ports.snapshot(...)`, compatible.
  - `packages/plugin-layout/src/layout-plugin.ts:466` — calls `service.snapshot(...)`, compatible.
  - `packages/plugin-validation/src/validation-runtime.ts:354` — catches `ports.snapshot(...)` faults via `portResolutionFault`, compatible.
  - `packages/port-api/src/port-query.ts:50-56` — pure `PortSnapshot` query unchanged; semantics aligned for valid targets.
- **Documented Standards & Principles:**
  - `AGENTS.md`, `CONTEXT.md`, ADR-0026/0029/0081/0082/0115: 0 hard violations.
  - `principle-boundary-discipline` & `principle-type-system-discipline`: runtime validation enforced at `@nodebraid/plugin-port`'s public boundary without relying on TS annotations.
  - `principle-laziness-protocol` & Fowler smell baseline: minimal +26/-3 implementation; keeping the 4-line check inline rather than abstracting a shared helper with `captureCanvasSnapshot` (which returns `null` instead of throwing two distinct `PortError` messages) avoids unnecessary indirection.
  - `principle-test-behavior-not-implementation`: new tests drive the public `PortService` seam (`snapshot`, `isConnectionTargetDefined`, `register`, `dispose`), restore `Array.prototype[0]` in `finally`, and leave all existing tests untouched.
- **Read-Only Local Checks Observed on `43fa08d5e94a45abd0796a0bd1aaa93db0f7446e`:**
  - `bun test packages/plugin-port/tests/`: **21 pass, 0 fail** (165 `expect()` calls across `index.test.ts` and `property-values.test.ts`).
  - `bunx tsgo --noEmit -p packages/plugin-port/tsconfig.json`: **exit 0**.
  - `bunx oxlint packages/plugin-port/src/port-runtime.ts packages/plugin-port/tests/index.test.ts`: **0 warnings, 0 errors**.
  - `bunx prettier --check packages/plugin-port/src/port-runtime.ts packages/plugin-port/tests/index.test.ts`: **passed**.
  - `git diff --check eeae07211baf7d21379ba3a5d7455c1c3cd27f5a..HEAD`: **clean**.

---

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime validation in packages/plugin-port/src/port-runtime.ts (which carries a mandatory medium path floor under pr-risk) affecting PortService.snapshot and PortService.isConnectionTargetDefined consumed by plugin-interaction, plugin-renderer, plugin-layout, and plugin-validation. The change hardens malformed runtime inputs (sparse/inherited/invalid-length arrays and non-object/array/empty-nodeId connection targets) while preserving all valid public contracts, error codes, and disposal semantics; it introduces no breaking contract changes, destructive state mutations, or policy/build/security changes that would raise risk to high.",
  "evidence": "Verified clean git revision eeae07211baf7d21379ba3a5d7455c1c3cd27f5a..43fa08d5e94a45abd0796a0bd1aaa93db0f7446e (tree e200cc843d74302f767b0f9c6f8b61d297219a0d, canonical binary patch SHA-256 b2465ede617126ac88bf5e8a881d84816ec157c580227c83173e81f7cad8f8f0) touching only packages/plugin-port/src/port-runtime.ts (+26/-3) and packages/plugin-port/tests/index.test.ts (+231/-0, additive only). Inspected connected callers in plugin-port, plugin-interaction, plugin-renderer, plugin-layout, and plugin-validation. Observed read-only checks on HEAD: bun test packages/plugin-port/tests/ (21 pass, 0 fail, 165 expect() calls), tsgo --noEmit -p packages/plugin-port/tsconfig.json (exit 0), oxlint (0 warnings, 0 errors), prettier --check (passed), and git diff --check (clean). Full bun run check and browser suites were not run in this review pass and remain covered by the separate serial verify run.",
  "rollback": "Run `git revert 43fa08d5e94a45abd0796a0bd1aaa93db0f7446e` to cleanly restore packages/plugin-port/src/port-runtime.ts and packages/plugin-port/tests/index.test.ts. No persistent storage, document schema, or external state is modified, so rollback has no irreversible effects."
}
```