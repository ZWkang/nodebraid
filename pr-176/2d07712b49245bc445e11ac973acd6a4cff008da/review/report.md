# Verification report

Run: 20261130-issue-165 · ZWkang/nodebraid · issue #165

## Reviewed and published source

- Review base: `dffb9ac1b01aa258dedecc654ad5af749877eab9`
- Independently prepared append parent: `dffb9ac1b01aa258dedecc654ad5af749877eab9`
- Published head: `2d07712b49245bc445e11ac973acd6a4cff008da`
- Reviewed local head: `2d07712b49245bc445e11ac973acd6a4cff008da`
- Tree: `b2b50aa1aa43154598b6c702addb6db7c7621d5e`
- Complete binary patch SHA-256: `03cd06c3f9e286a79393e680b1fcd9655cf45cc7cc4570e6da34a98af9f8b06d`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: high. Route: full-human.

- standards: high — Functional edits remain localized to the private Examples Application UI, tests, and skill reference doc with no public @nodebraid/* package changes and all prior Standards findings resolved. Both examples/app/package.json (test:browser:self) and .agents/skills/control-nodebraid/references/capabilities.md hit the mandatory high path floor under pr-risk/SKILL.md (scripts/pr-risk.ts), routing to full-human review.
- spec: high — Functional changes are scoped to private Basic SVG Examples Application toolbar behavior and tests with no public framework package or API contract changes, but two changed files trigger high-risk path floors under pr-risk: .agents/skills/control-nodebraid/references/capabilities.md (skill reference) and examples/app/package.json (validation script test:browser:self). Full bun run check runs separately in agents:run verify.
- .agents/skills/control-nodebraid/references/capabilities.md: minimum high risk.
- examples/app/package.json: minimum high risk.

### standards risk: high

Impact and reasoning: Functional edits remain localized to the private Examples Application UI, tests, and skill reference doc with no public @nodebraid/* package changes and all prior Standards findings resolved. Both examples/app/package.json (test:browser:self) and .agents/skills/control-nodebraid/references/capabilities.md hit the mandatory high path floor under pr-risk/SKILL.md (scripts/pr-risk.ts), routing to full-human review.

Evidence: Reviewed immutable diff at head 2d07712b49245bc445e11ac973acd6a4cff008da (base dffb9ac1b01aa258dedecc654ad5af749877eab9, tree b2b50aa1aa43154598b6c702addb6db7c7621d5e, patch 03cd06c3f9e286a79393e680b1fcd9655cf45cc7cc4570e6da34a98af9f8b06d), full changed files, connected callers, and caller-reported passing unit, Chromium (example:check), lint, format:check, agents:check, and git diff --check results.

Rollback: Revert commit 2d07712b49245bc445e11ac973acd6a4cff008da (or squash merge commit); no persisted Document schema, localStorage format, or public package contract requires migration.

### spec risk: high

Impact and reasoning: Functional changes are scoped to private Basic SVG Examples Application toolbar behavior and tests with no public framework package or API contract changes, but two changed files trigger high-risk path floors under pr-risk: .agents/skills/control-nodebraid/references/capabilities.md (skill reference) and examples/app/package.json (validation script test:browser:self). Full bun run check runs separately in agents:run verify.

Evidence: Read-only inspection of immutable patch 03cd06c3f9e286a79393e680b1fcd9655cf45cc7cc4570e6da34a98af9f8b06d (base dffb9ac -> head 2d07712, tree b2b50aa), all 7 committed files under .tmp/review-165/files/, archived Issue #165 (current.md, digest d6d03a4a), @nodebraid/layout-dagre contracts/engine, @nodebraid/plugin-layout, @nodebraid/adapter-react runtime-mount, and existing Basic SVG browser suites.

Rollback: Revert commit 2d07712b49245bc445e11ac973acd6a4cff008da (or revert the 7 changed files across examples/app/ and .agents/skills/control-nodebraid/references/capabilities.md) to restore fixed LR Auto layout, the prior test:browser:self command, and the previous capability map; no persistent storage schema, public API, or destructive state changes exist.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #165: spec: 选择自动布局方向 (confirmed 2026-11-30: LR default and TB toggle in Basic SVG toolbar reusing DagreDirection, manual execution only on Auto layout click, preserving ports/edges/selection/viewport with 1-step undo)

### layout-direction-ui-and-tests

Basic SVG toolbar offers LR (default) and TB toggle reusing DagreDirection without auto-triggering layout on switch; public-seam Dagre+Layout+History tests and Chromium browser suite verify 3-node path LR/TB axes, port/edge/selection/viewport preservation, and 1-step undo.

Dependencies: none

### independent-two-axis-review

Independent Standards (with ponytail-review and pr-risk) and Spec (with pr-risk) reviews both pass at the pinned head/tree/patch.

Dependencies: layout-direction-ui-and-tests

### verify-publish-and-evidence

agents:run verify passes bun run check, feat/issue-165 is pushed with publication verified, non-draft [local-agent] PR opened targeting main, and preview + report evidence published and read back.

Dependencies: independent-two-axis-review

### post-merge-main-acceptance

Merge to main, verify main push CI green, and close Issue #165.

Dependencies: verify-publish-and-evidence

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

What this change does: Adds a bilingual LR/TB layout-direction toggle (LayoutDirectionControl) to the Basic SVG Example toolbar, forwards the chosen direction to exampleLayoutCommand only on manual Auto layout, resets selection on Reset example, updates the control-nodebraid capability map, and adds unit + real Chromium browser tests.

Re-review verification (head 2d07712):
1. Duplicate sibling key resolved (basic-svg.tsx:126-149): <Fragment key={generation}> wraps <NodeCreation> and <CanvasToolbar> with both redundant child keys removed.
2. Language-switch ready race resolved (layout-direction.browser.ts:296-317): waitForHeading requires both expected h1 text and [data-example-status] === 'ready'.
3. Capability map updated (capabilities.md:19-70): lists all five Basic SVG browser suites, documents LR/TB direction group and selectors, and links both new test files.

Nice to have (non-blocking): Possible Duplicated Code smell in layout-direction.browser.ts CDP/DOM helpers matching existing per-suite pattern.

Verdict: passed.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

Spec Re-Review - Issue #165 (base dffb9ac -> head 2d07712, tree b2b50aa, patch 03cd06c3, 7 files).

Prior Finding Resolution: layout-direction.browser.ts now gates waitForHeading on currentHeading === expected && status === 'ready', eliminating the post-navigation async mount race.
(a) Missing or partial requirements: None. Basic SVG toolbar LR (default) and TB toggle reusing DagreDirection, configuration-only switch with manual Auto layout execution, 3-node path LR/TB main axis verification preserving ports/edges/selection/viewport with 1-step undo, and unit + Chromium suites are all satisfied.
(b) Scope creep: None.
(c) Implemented-but-wrong behavior: None.

Verdict: passed.

## Behavior evidence

### unit-red-layout-direction

red — passed; exit 1; expected exit 1.

Red phase before implementing ExampleLayoutDirection LR/TB configuration and 3-node path unit tests.

Command: `bun test examples/app/tests/layout-direction.test.ts`

[Original command output](logs/behavior-1.log)

### unit-green-layout-direction

green — passed; exit 0; expected exit 0.

Green phase verifying LR default, 3-node path LR and TB axes, preservation of ports/edges/selection/viewport, and 1-step undo.

Command: `bun test examples/app/tests/layout-direction.test.ts`

[Original command output](logs/behavior-2.log)

### browser-red-layout-direction

red — passed; exit 1; expected exit 1.

Red phase before adding Basic SVG toolbar LR/TB direction selector.

Command: `bun run examples/app/browser-tests/layout-direction.browser.ts`

[Original command output](logs/behavior-3.log)

### browser-green-layout-direction

green — passed; exit 0; expected exit 0.

Green phase verifying Chromium LR/TB selection, configuration-only toggle, manual Auto layout, and 1-step undo.

Command: `bun run examples/app/browser-tests/layout-direction.browser.ts`

[Original command output](logs/behavior-4.log)

### review-fix-green-targeted-checks

green — passed; exit 0; expected exit 0.

Post-review fix checks verifying Fragment key fix, locale readiness gate, capabilities.md sync, unit tests, example:check (all 5 Chromium suites), lint, format:check, and agents:check.

Command: `bun test examples/app/tests/layout-direction.test.ts && bun run example:check && bun run lint && bun run format:check && bun run agents:check`

[Original command output](logs/behavior-5.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
