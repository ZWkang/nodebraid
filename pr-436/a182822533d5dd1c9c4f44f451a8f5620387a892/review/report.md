# Verification report

Run: issue-429-r2 · ZWkang/nodebraid · issue #429

## Reviewed and published source

- Review base: `e705cbcb6c6d1592ce49786134cef27a242d2c3d`
- Independently prepared append parent: `e705cbcb6c6d1592ce49786134cef27a242d2c3d`
- Published head: `a182822533d5dd1c9c4f44f451a8f5620387a892`
- Reviewed local head: `53e0c5f7c3b3c8ac435915c4d62a117a95457788`
- Tree: `205875a324308dd4081a4367c352ef0857adb973`
- Complete binary patch SHA-256: `6fe7cf7ff143992e50b3b9f8350b545aaef6ea4380b81f40b4b5fed5b3ebebee`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation in packages/layout-api/src and packages/plugin-layout/src (medium path floor), changing runtime boundary validation, config memoization, port-snapshot parsing, and cancel-previous AbortController lifecycle timing without breaking public contracts or touching policy/build/security boundaries.
- spec: medium — Modifies public framework boundary validation in @nodebraid/layout-api and @nodebraid/plugin-layout (packages/*/src/ minimum medium floor) and adjusts cancel-previous AbortController lifecycle ownership around kernel.transact; compatible for valid callers with no breaking contract or policy changes.
- packages/layout-api/src/layout-engine.ts: minimum medium risk.
- packages/plugin-layout/src/layout-plugin.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation in packages/layout-api/src and packages/plugin-layout/src (medium path floor), changing runtime boundary validation, config memoization, port-snapshot parsing, and cancel-previous AbortController lifecycle timing without breaking public contracts or touching policy/build/security boundaries.

Evidence: Verified full diff e705cbcb...53e0c5f7 (tree 205875a3), connected callers, ADR-0026 alignment, and observed green Bun tests: packages/layout-api/tests + packages/plugin-layout/tests (208 pass, 0 fail) and tests/boundary-reads.test.ts + tests/layout-providers.test.ts (75 pass, 0 fail).

Rollback: Revert commits 53e0c5f and c1f285f cleanly via git revert; no persisted data, schema migration, or external state changes are involved.

### spec risk: medium

Impact and reasoning: Modifies public framework boundary validation in @nodebraid/layout-api and @nodebraid/plugin-layout (packages/*/src/ minimum medium floor) and adjusts cancel-previous AbortController lifecycle ownership around kernel.transact; compatible for valid callers with no breaking contract or policy changes.

Evidence: Reviewed full diff (4 files: layout-engine.ts, layout-plugin.ts, and two package test files) against Issue #429 ACs 1-6; verified 208/208 tests pass across packages/layout-api/tests/ and packages/plugin-layout/tests/. Full bun run check pending in agents:run verify.

Rollback: Revert the PR merge commit (or commits 53e0c5f and c1f285f) to restore prior behavior cleanly; no persisted state, migrations, or destructive side effects.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #429: harden options/engine/capabilities/port-service boundaries, non-plain config memoization, and cancel-previous post-commit abort in @nodebraid/plugin-layout and @nodebraid/layout-api.

### harden-layout-boundaries-and-lifecycle

Red/green tests cover all 5 defects in @nodebraid/plugin-layout and @nodebraid/layout-api.

Dependencies: none

### review-and-verify

Independent Standards+Ponytail and Spec+pr-risk reviews pass and agents:run verify exits 0.

Dependencies: harden-layout-boundaries-and-lifecycle

### publish-and-merge

Branch pushed, PR opened, preview/report published to pr-evidence, CI green, squash-merged, and Issue #429 closed.

Dependencies: review-and-verify

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

**What this change does:** Hardens runtime validation in `@nodebraid/layout-api` and `@nodebraid/plugin-layout` by rejecting non-object `options`, `options.engine`, static/resolved `capabilities`, and malformed `getPortService` snapshots with bounded `LayoutError` details; skips proxy memoization for non-plain `config` instances while guarding throwing `getPrototypeOf` traps; and clears `cancel-previous` `inFlightController` and abort listeners before `kernel.transact` so synchronous commit observers cannot abort completed requests.

**Round 1 findings verified (`53e0c5f`):**
- `memoizeObjectForSingleCall` checks `signal?.throwIfAborted()` after top-level/nested `isPlainObject` and `Object.getOwnPropertyDescriptor`.
- `forEachDenseArrayElement` deduplicates dense-array validation for `nodes`/`ports` and checks `signal.throwIfAborted()` immediately after `Object.hasOwn`.
- Regression tests cover abort-in-`getPrototypeOf`, abort-in-`Object.hasOwn`, sparse `nodes`/`ports`, and empty `entry.nodeId`.

**Looks good. Ship.**

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

**Round 2 Spec Review (Issue #429)**

Verified against pinned diff (`e705cbcb...53e0c5f7`, tree `205875a3`).
- AC 1 (`options` & `options.engine`): Met in `layout-plugin.ts:26-46`.
- AC 2 (non-plain `config` & `isPlainObject`): Met in both `layout-engine.ts` and `layout-plugin.ts` with abort checks after Proxy traps.
- AC 3 (`buildPortProjectionOptions`): Met in `layout-plugin.ts` via `forEachDenseArrayElement`, full `LayoutError('INVALID_INPUT')` validation, and abort checks.
- AC 4 (non-object `capabilities`): Met in `captureCapabilities` and `wrapCapabilities`.
- AC 5 (`cancel-previous` post-commit abort): Met before `kernel.transact`.
- AC 6 (regression tests): 208/208 tests pass across `layout-api` and `plugin-layout`; full `bun run check` runs in `agents:run verify`.

**(a) Missing/partial:** None. **(b) Scope creep:** None. **(c) Wrong implementations:** None.

## Behavior evidence

### plugin-layout-api-red

red — passed; exit 1; expected exit 1.

Before fixing, all 5 new regression tests failed across @nodebraid/layout-api and @nodebraid/plugin-layout (non-object options/engine/capabilities, non-plain config Proxy crash, malformed/sparse port-service snapshot, and cancel-previous post-commit abort).

Command: `bun test packages/layout-api/tests/capability-values.test.ts packages/plugin-layout/tests/request-validation.test.ts`

[Original command output](logs/behavior-1.log)

### plugin-layout-api-green

green — passed; exit 0; expected exit 0.

After fixing and addressing Round 1 Standards review findings (abort checks across Proxy traps + deduplicated dense-array reads), all 208 tests across @nodebraid/layout-api and @nodebraid/plugin-layout pass (1520 assertions).

Command: `bun test packages/layout-api/tests packages/plugin-layout/tests`

[Original command output](logs/behavior-2.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
