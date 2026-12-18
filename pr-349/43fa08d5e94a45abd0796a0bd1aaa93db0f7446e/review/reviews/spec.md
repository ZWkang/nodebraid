## Spec Review — Issue #341

**Verdict:** `passed`

### Verified Revision Identity
Verified via read-only `git` inspection in `feat/issue-341 worktree` (clean worktree):
- **Base / Merge-base:** `eeae07211baf7d21379ba3a5d7455c1c3cd27f5a`
- **Head:** `43fa08d5e94a45abd0796a0bd1aaa93db0f7446e`
- **Tree:** `e200cc843d74302f767b0f9c6f8b61d297219a0d`
- **Canonical binary patch SHA-256:** `b2465ede617126ac88bf5e8a881d84816ec157c580227c83173e81f7cad8f8f0`
- **Changed files (2):** `packages/plugin-port/src/port-runtime.ts` (+26/-3), `packages/plugin-port/tests/index.test.ts` (+231/-0)
- **Observed targeted check:** `bun test packages/plugin-port/tests/` → 21 pass, 0 fail (165 `expect()` calls across 2 files). Full `bun run check` was intentionally not run in this read-only review.

### Acceptance Criteria Verification

| # | Spec Requirement (Issue #341) | Status | Code / Test Evidence |
| --- | --- | --- | --- |
| AC1 | `resolveNodePorts` validates `received.length` (`typeof length === 'number' && Number.isInteger(length) && length >= 0 && length <= 0xffff_ffff`), traverses `0 .. length - 1` without invoking `Symbol.iterator`, and rejects sparse holes (incl. inherited prototype elements) and invalid lengths with `PortError('INVALID_PORT_DEFINITION', ..., { contributionId })`. | **Met** | `packages/plugin-port/src/port-runtime.ts:248-260` reads `received.length` once, checks `typeof length !== 'number' \|\| !Number.isInteger(length) \|\| length < 0 \|\| length > 0xffff_ffff`, iterates `0 .. length - 1` via numeric index without `for..of`, checks `Object.hasOwn(received, index)` before `received[index]`, and throws `PortError('INVALID_PORT_DEFINITION', ..., { contributionId: contribution.id })` on invalid length or sparse hole. |
| AC2 | `isConnectionTargetDefined(node, target)` returns `false` (without calling contributions) when `node` or `target` is not a non-null object or when `node.id` or `target.nodeId` is not a non-empty string, while preserving single-read capture semantics and existing disposal checks. | **Met** | `packages/plugin-port/src/port-runtime.ts:156-176` runs `assertActive()` first (preserving `SERVICE_DISPOSED` even on malformed inputs), guards non-null non-array objects before reading fields, reads `target.nodeId` and `node.id` once each, runs `assertActive()` again, then returns `false` if `typeof targetNodeId !== 'string' \|\| targetNodeId.length === 0 \|\| actualNodeId !== targetNodeId` (strict equality against a validated non-empty string guarantees `actualNodeId` is also a non-empty string) prior to reading `portId`/`role` or calling contributions. |
| AC3 | Regression tests in `packages/plugin-port/tests/` cover sparse/inherited port arrays, overridden `Symbol.iterator`, non-integer/out-of-range Proxy array lengths (`NaN`, `-1`, `Infinity`, etc.), and empty/missing/non-object `node` / `target` in `isConnectionTargetDefined`. | **Met** | `packages/plugin-port/tests/index.test.ts:822-1051` adds two tests covering: overridden `Symbol.iterator` + single own-index read (`850-880`), bare and custom-prototype sparse arrays across both `snapshot` and `isConnectionTargetDefined` (`882-923`), global `Array.prototype[0]` pollution with `finally` cleanup (`925-954`), Proxy lengths `[NaN, -1, 1.5, Infinity, 0x1_0000_0000, '1']` (`956-979`), and 13 malformed/empty/missing/non-object `node`/`target` cases asserting `false`, `0` contribution calls, valid-path pass, and post-disposal `SERVICE_DISPOSED` (`985-1051`). |
| AC4 | Full `bun run check` passes. | **Pending gate** | Deferred to `agents:run verify` / CI per review instructions (not executed in this read-only review). |

### Findings
- **(a) Missing or partial requirements:** None (AC1–AC3 are completely implemented and verified; AC4 is an execution gate owned by `agents:run verify` / CI).
- **(b) Unrequested behavior / scope creep:** None. (Minor note: `isConnectionTargetDefined` also rejects arrays via `Array.isArray(node)` / `Array.isArray(target)`, which is consistent with `acceptPortDefinition` in `port-runtime.ts:274`, triggers no property reads/traps, and cannot reject any valid `CanvasNode` or `ConnectionTargetReference`.)
- **(c) Wrong implementation or weakened/deleted assertions:** None. No existing test assertions were modified or deleted (`+231/-0` in `packages/plugin-port/tests/index.test.ts`). All callers (`packages/plugin-interaction/src/{select-connection-helpers,create-edge-command,reconnect-edge-command}.ts`) pass committed `CanvasNode` objects and valid `ConnectionAnchorIdentity` references, so normal operation is unaffected.

### Independent `pr-risk` Assessment
```json
{
  "level": "medium",
  "rationale": "Modifies public runtime implementation in packages/plugin-port/src/port-runtime.ts (which carries a mandatory medium path floor) to harden boundary validation on PortContribution return arrays and PortService.isConnectionTargetDefined inputs. The change is localized to two runtime functions, compatible with all valid typed callers, introduces no schema/persistence/lifecycle changes, and adds targeted regression tests without weakening existing assertions.",
  "evidence": "Verified diff at eeae07211baf7d21379ba3a5d7455c1c3cd27f5a..43fa08d5e94a45abd0796a0bd1aaa93db0f7446e (tree e200cc843d74302f767b0f9c6f8b61d297219a0d, patch sha256 b2465ede617126ac88bf5e8a881d84816ec157c580227c83173e81f7cad8f8f0) touching packages/plugin-port/src/port-runtime.ts and packages/plugin-port/tests/index.test.ts; inspected all in-repo callers in packages/plugin-interaction/src/{select-connection-helpers,create-edge-command,reconnect-edge-command}.ts; ran `bun test packages/plugin-port/tests/` (21 pass, 0 fail, 165 assertions). Full `bun run check` remains pending in managed verify/CI.",
  "rollback": "Revert commit 43fa08d5e94a45abd0796a0bd1aaa93db0f7446e (single-commit change to packages/plugin-port/src/port-runtime.ts and packages/plugin-port/tests/index.test.ts). No persisted state, document format, or external API schema changes exist, so rollback is clean with no irreversible effects."
}
```