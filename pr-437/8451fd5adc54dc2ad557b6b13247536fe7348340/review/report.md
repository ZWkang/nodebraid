# Verification report

Run: issue-430-r1 · ZWkang/nodebraid · issue #430

## Reviewed and published source

- Review base: `19b255416332e5fbd2a128d03de1e9c15a7df17a`
- Independently prepared append parent: `19b255416332e5fbd2a128d03de1e9c15a7df17a`
- Published head: `8451fd5adc54dc2ad557b6b13247536fe7348340`
- Reviewed local head: `8451fd5adc54dc2ad557b6b13247536fe7348340`
- Tree: `941052d0834e068a10d9aeffdc1071147adb7ab5`
- Complete binary patch SHA-256: `04b39903e230c19f49da627d6aff9a1c61590d3f23c64485729a9571cb5dad62`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Modifies public framework implementation in packages/plugin-grouping/src/group-bounds.ts and packages/plugin-grouping/src/grouping-input.ts (medium path floor under pr-risk), introducing bit-level IEEE-754 binary64 dyadic arithmetic and directed rounding plus stricter evidence.nodes geometry validation. No breaking public API signature changes and no high-floor paths are touched.
- spec: medium — Modifies public framework implementation in packages/plugin-grouping/src/group-bounds.ts and packages/plugin-grouping/src/grouping-input.ts (medium path floor under pr-risk). Replaces float64 bounds math with exact dyadic evaluation + outward rounding and tightens evidence.nodes geometry validation while keeping ADR-0093 groupNode deferral intact. No breaking API, permission, lifecycle, or workflow/policy changes.
- packages/plugin-grouping/src/group-bounds.ts: minimum medium risk.
- packages/plugin-grouping/src/grouping-input.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Modifies public framework implementation in packages/plugin-grouping/src/group-bounds.ts and packages/plugin-grouping/src/grouping-input.ts (medium path floor under pr-risk), introducing bit-level IEEE-754 binary64 dyadic arithmetic and directed rounding plus stricter evidence.nodes geometry validation. No breaking public API signature changes and no high-floor paths are touched.

Evidence: Verified full diff 19b255416332e5fbd2a128d03de1e9c15a7df17a..8451fd5adc54dc2ad557b6b13247536fe7348340 (tree 941052d0834e068a10d9aeffdc1071147adb7ab5), full source files and ADR-0093; ran bun test packages/plugin-grouping/tests/index.test.ts tests/boundary-reads.test.ts (91 pass, 0 fail, 385 expects) plus an 8,464-case exact-rational IEEE-754 boundary and nested-grouping round-trip sweep (0 violations).

Rollback: Revert commit 8451fd5adc54dc2ad557b6b13247536fe7348340 cleanly with git revert; pure in-memory geometry calculation and input validation with no persisted state, schema changes, or external side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation in packages/plugin-grouping/src/group-bounds.ts and packages/plugin-grouping/src/grouping-input.ts (medium path floor under pr-risk). Replaces float64 bounds math with exact dyadic evaluation + outward rounding and tightens evidence.nodes geometry validation while keeping ADR-0093 groupNode deferral intact. No breaking API, permission, lifecycle, or workflow/policy changes.

Evidence: Verified HEAD 8451fd5adc54dc2ad557b6b13247536fe7348340 (tree 941052d0834e068a10d9aeffdc1071147adb7ab5), full diff, CONTEXT.md, and ADR-0093; ran bun test packages/plugin-grouping/tests/index.test.ts (23 pass, 0 fail, 315 assertions), typecheck:self (exit 0), tests/boundary-reads.test.ts (68 pass, 0 fail), and 5,508-case exact-arithmetic BigInt property fuzzing (0 violations, 100% nested-grouping closure).

Rollback: Revert single commit 8451fd5adc54dc2ad557b6b13247536fe7348340 cleanly with git revert; no persistent state, schema, or external migration impact.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #430: avoid float64 absorption and downward rounding in computeGroupBounds and validate evidence node geometry in @nodebraid/plugin-grouping.

### fix-group-bounds-and-evidence-geometry

Red/green tests prove computeGroupBounds uses exact dyadic arithmetic with outward IEEE-754 rounding without absorption/downward rounding and throws GroupingError(INVALID_INPUT) on true finite-range overflow, and captureEvidenceNode rejects non-finite positions and non-finite/negative sizes while preserving captureGroupNode ADR-0093 deferral to KernelError.

Dependencies: none

### review-and-verify

Independent Standards+Ponytail and Spec+pr-risk reviews pass and managed agents:run verify completes with exitCode 0.

Dependencies: fix-group-bounds-and-evidence-geometry

### publish-and-merge

Branch pushed, PR opened, preview/report published to pr-evidence, CI green, squash-merged, and Issue #430 closed.

Dependencies: review-and-verify

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

**What this change does:** Replaces float64 bounding-box arithmetic in `computeGroupBounds` (`packages/plugin-grouping/src/group-bounds.ts`) with exact IEEE-754 binary64 dyadic (`BigInt`) arithmetic, outward directed rounding, and exact dyadic finite-range checks on member inputs, padded bounds, and rounded output bounds. Also tightens `captureEvidenceNode` (`packages/plugin-grouping/src/grouping-input.ts`) to reject forged `evidence.nodes` with non-finite positions or negative/non-finite sizes eagerly with `GroupingError('INVALID_INPUT')` while preserving `captureGroupNode`'s ADR-0093 deferral to `KernelError`.

**Round 1 -> Round 2 resolution:** Round 1 identified that the final rounded output bounds check still used float64 `x + width` / `y + height`, which could absorb small positive `x` into `Number.MAX_VALUE` and break nested-grouping closure. Round 2 replaced that check with exact dyadic comparisons (`compareDyadic(addDyadic(toDyadic(x), toDyadic(width)), MAX_VALUE_DYADIC) > 0` and analogously for `y`/`height`) and added regression tests for rounded right/bottom `MAX_VALUE` overflow closure, negative downward rounding, and 53-bit significand carry.

**Hard violations / bugs / caller breakage:** None.
- Dyadic arithmetic & outward rounding: Verified `toDyadic`, `addDyadic`, `subDyadic`, `compareDyadic`, `roundDyadicDown`, `roundDyadicUp`, and `roundPositiveDyadic` across `±0`, subnormals, normal boundaries, 53-bit carry, and `±Number.MAX_VALUE`. An 8,464-case exact-rational IEEE-754 boundary & nested-grouping round-trip sweep produced 0 violations across containment, tightness, `-0`, exact `x + width <= Number.MAX_VALUE`, float64 finiteness, and round-trip closure.
- Evidence geometry validation & single-read discipline: Verified `captureEvidenceNode` rejects `NaN`/`±Infinity` positions and negative/`NaN`/`±Infinity` sizes eagerly with `GroupingError('INVALID_INPUT')`, preserves single-read property access (`tests/boundary-reads.test.ts`), and preserves ADR-0093 `KernelError` deferral for `groupNode`.

**Looks good. Ship.**

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

**Spec Review Report (Issue #430, Round 2, Head `8451fd5adc54dc2ad557b6b13247536fe7348340`, Tree `941052d0834e068a10d9aeffdc1071147adb7ab5`)**

- **(a) Missing or partial requirements:** None in implementation or unit tests (full `bun run check` gate runs in `agents:run verify`).
  - AC 1 (`computeGroupBounds` exact bounds & outward rounding): Verified `packages/plugin-grouping/src/group-bounds.ts` eliminates float64 absorption (`1e20 + 140`) and non-enclosing rounding (`-(2**53)` & `1`, `2**53 + 2` with `left: 1`), preserves exact representable float64 values (normals, subnormals, `±Number.MAX_VALUE`, `+0`), and rejects all true finite-range overflows including rounded right/bottom `MAX_VALUE` overflow closure with `GroupingError('INVALID_INPUT')`.
  - AC 2 (`captureEvidenceNode` geometry validation preserving ADR-0093 deferral): Verified `packages/plugin-grouping/src/grouping-input.ts` strictly rejects non-finite `position` and negative/non-finite `size` across `groupNodesCommand`, `reparentNodesCommand`, and `ungroupNodeCommand` (both unrelated extra forged nodes and forged target nodes) while preserving `captureGroupNode`'s ADR-0093 deferral to `KernelError`.
  - AC 3 (Regression tests): Verified `packages/plugin-grouping/tests/index.test.ts` covers extreme/large-span/subnormal/negative/carry `computeGroupBounds` cases, true finite-range overflows, forged `evidence.nodes` geometry across commands, and `groupNode` `KernelError` deferral.
- **(b) Scope creep:** None.
- **(c) Wrongly implemented requirements:** None.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
