## Independent Spec Review — Issue #341 (PR #349)

- **Verdict:** `passed`
- **Reviewed Artifact:**
  - Run: `issue-341-r3-20261218` | Branch: `feat/issue-341`
  - Base (`main`): `60be0f4ba7f94f53b3049e54017538b0798351f3`
  - Expected Parent: `43fa08d5e94a45abd0796a0bd1aaa93db0f7446e`
  - Head: `3e5d18d097a808342ed808be5c612ef74470b85e`
  - Tree: `0617554fdc36bf1ddbe079480f1066b2afab4797`
  - Binary Patch Digest (`base..head`): `1a784c0c7a6abd06cf3bac4634b3d1b50b4b617f074566ed3b86d237709f2734`
  - Changed Files: `packages/plugin-port/src/port-runtime.ts`, `packages/plugin-port/tests/index.test.ts`
- **Spec & Domain Sources:** Issue #341 snapshot (`digest: 2063480f2f15aec2d8a13726a316da72ffc036d8501ddec89c81a106a433f9c3`, 0 comments), `CONTEXT.md`, `docs/adr/0081-resolve-ports-through-a-dedicated-capability.md`, `docs/adr/0082-split-port-connection-ownership-by-semantics.md`, `docs/adr/0115-extend-port-placement-order-invalidation-and-caching.md`.

### Acceptance Criteria Trace

1. **`resolveNodePorts` bounded own-index capture (`packages/plugin-port/src/port-runtime.ts:323-335`):** **Satisfied.**
   - Captures `received.length` once and validates `typeof length === 'number' && Number.isInteger(length) && length >= 0 && length <= 0xffff_ffff`, throwing `PortError('INVALID_PORT_DEFINITION', ..., { contributionId: contribution.id })` on failure.
   - Iterates `0 .. length - 1` via indexed `for` loop (never invoking `Symbol.iterator`), enforces `Object.hasOwn(received, index)` (rejecting bare holes, custom prototype entries, and `Array.prototype[0]` pollution with `PortError('INVALID_PORT_DEFINITION', ..., { contributionId: contribution.id })`), and reads `received[index]` once into `acceptPortDefinition`.
2. **`isConnectionTargetDefined(node, target)` validation (`packages/plugin-port/src/port-runtime.ts:232-258`):** **Satisfied.**
   - Runs `assertActive()` before any input check and after each property capture group, preserving existing disposal checks.
   - Returns `false` before calling contributions when `node` or `target` is non-object, `null`, or an array (consistent with `acceptPortDefinition`'s record guard at line 349).
   - Captures `target.nodeId` and `node.id` once each, then returns `false` before reading `portId`/`role` or invoking `resolveNodePorts` when `typeof targetNodeId !== 'string' || targetNodeId.length === 0 || actualNodeId !== targetNodeId` (strict equality guarantees both IDs are identical non-empty strings).
3. **Regression tests (`packages/plugin-port/tests/index.test.ts:909-1138`):** **Satisfied.**
   - Covers overridden `Symbol.iterator` with single-read own getter verification (`lines 937-967`), bare and custom-prototype sparse arrays via both `snapshot` and `isConnectionTargetDefined` (`lines 969-1010`), global `Array.prototype[0]` pollution with cleanup (`lines 1012-1041`), Proxy arrays with invalid/out-of-range lengths `[NaN, -1, 1.5, Infinity, 0x1_0000_0000, '1']` (`lines 1043-1066`), and non-object/array/empty/missing/non-string `node`/`target` inputs without invoking contributions plus post-disposal `SERVICE_DISPOSED` checks (`lines 1072-1138`).
4. **Full `bun run check`:** **Pending verification gate.** Managed full `bun run check` is executed by `agents:run verify` after independent two-axis reviews complete; not executed in this read-only Spec review.

### Merge Integrity & Scope Check

- Confirmed `git diff --name-status 60be0f4ba7f94f53b3049e54017538b0798351f3 3e5d18d097a808342ed808be5c612ef74470b85e` contains only `packages/plugin-port/src/port-runtime.ts` and `packages/plugin-port/tests/index.test.ts`, and its `+`/`-` lines are byte-for-byte identical to the pre-merge Issue #341 delta (`eeae0721..43fa08d5`).
- Confirmed zero upstream changes from `60be0f4ba7f94f53b3049e54017538b0798351f3` were lost: PR #327's `nodePortCache`, `verifiedImmutableNodes`, `sortedContributions`, `resetGenerationCache`, `getSortedContributions`, `resolvedByIndex`, `immutableDocument`, `isImmutableCanvasNode` plain-prototype/own-`id` checks, and per-node cache tests (`packages/plugin-port/tests/index.test.ts:822-907`) remain intact, and `resolveNodePorts` errors abort before mutating `nodePortCache` or `cachedSnapshot`.
- Connected callers (`packages/plugin-interaction/src/select-connection-helpers.ts`, `create-edge-command.ts`, `reconnect-edge-command.ts`, `connection-rule.ts`; `packages/plugin-renderer/src/renderer-plugin.ts`; `packages/plugin-validation/src/validation-runtime.ts`) and `tests/boundary-reads.test.ts` remain compatible.

### Findings

None. No missing requirements (aside from the pending post-review `bun run check` gate), no scope creep, and no behavioral mismatches against Issue #341 or the port ADRs.

### Independent `pr-risk` Assessment

```json
{
  "level": "medium",
  "rationale": "Modifies public framework runtime validation and array capture in packages/plugin-port/src/port-runtime.ts (triggering the packages/*/src/ medium path floor) for PortService.snapshot and PortService.isConnectionTargetDefined, which are consumed by plugin-interaction, plugin-renderer, and plugin-validation. The change is backward-compatible for valid callers, tightens malformed-input boundaries to match captureCanvasSnapshot and ADR-0081/0082/0115, and preserves all upstream main PR #327 nodePortCache behavior without breaking contracts or touching sensitive policy/build paths.",
  "evidence": "Verified commit identity (head 3e5d18d097a808342ed808be5c612ef74470b85e, parents 43fa08d5e94a45abd0796a0bd1aaa93db0f7446e and 60be0f4ba7f94f53b3049e54017538b0798351f3, tree 0617554fdc36bf1ddbe079480f1066b2afab4797, binary patch sha256 1a784c0c7a6abd06cf3bac4634b3d1b50b4b617f074566ed3b86d237709f2734), inspected full packages/plugin-port/src/port-runtime.ts, packages/plugin-port/tests/index.test.ts, packages/port-api/src/port-query.ts, tests/boundary-reads.test.ts, and connected callers in plugin-interaction, plugin-renderer, and plugin-validation, and confirmed byte-for-byte delta equivalence against pre-merge Issue #341 with zero loss of upstream PR #327 caching code. Full bun run check has not yet been observed on 3e5d18d097a808342ed808be5c612ef74470b85e and remains required via agents:run verify.",
  "rollback": "Revert merge commit 3e5d18d097a808342ed808be5c612ef74470b85e with git revert -m 1 (or revert the two hunks in packages/plugin-port/src/port-runtime.ts and the two regression tests in packages/plugin-port/tests/index.test.ts). No persisted data, schema, or public type changes exist, so rollback is clean with no irreversible effects."
}
```