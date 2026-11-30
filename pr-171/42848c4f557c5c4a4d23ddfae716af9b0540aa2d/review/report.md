# Verification report

Run: 20261130-issue-160 · ZWkang/nodebraid · issue #160

## Reviewed and published source

- Review base: `03e33ab643731da0b7d3a642bf035cf1fbcccd71`
- Independently prepared append parent: `03e33ab643731da0b7d3a642bf035cf1fbcccd71`
- Published head: `42848c4f557c5c4a4d23ddfae716af9b0540aa2d`
- Reviewed local head: `42848c4f557c5c4a4d23ddfae716af9b0540aa2d`
- Tree: `be9bb2273a591f3e7928dadc58301119e3b19dfe`
- Complete binary patch SHA-256: `0149c6f2e98a78d60553794672d2f5e73ff1fde42aa49a25bb0995618c01df5e`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: high. Route: full-human.

- standards: high — High path floor applies under pr-risk because the diff modifies Agent skill/verification docs (.agents/skills/control-nodebraid/references/capabilities.md, .agents/skills/verify-nodebraid/features/document-files.md, .agents/skills/verify-nodebraid/features/node-authoring.md) and preview collector script (scripts/collect-preview.ts). Product code changes are scoped to the private Examples Application runtime lifecycle and browser localStorage persistence (medium inherent impact; zero public src/ or packages/*/src/ changes).
- spec: high — Mandatory pr-risk path floors raise this change to high because it modifies scripts/collect-preview.ts and three skill/reference files under .agents/skills/ (control-nodebraid and verify-nodebraid). Beyond path floors, Basic SVG reload and Reset example semantics change to persist and restore localStorage drafts across refreshes, which affects Examples runtime startup/disposal and preview-collection flows; no public framework packages under src/ or packages/*/src/ are modified.
- .agents/skills/control-nodebraid/references/capabilities.md: minimum high risk.
- .agents/skills/verify-nodebraid/features/document-files.md: minimum high risk.
- .agents/skills/verify-nodebraid/features/node-authoring.md: minimum high risk.
- scripts/collect-preview.ts: minimum high risk.

### standards risk: high

Impact and reasoning: High path floor applies under pr-risk because the diff modifies Agent skill/verification docs (.agents/skills/control-nodebraid/references/capabilities.md, .agents/skills/verify-nodebraid/features/document-files.md, .agents/skills/verify-nodebraid/features/node-authoring.md) and preview collector script (scripts/collect-preview.ts). Product code changes are scoped to the private Examples Application runtime lifecycle and browser localStorage persistence (medium inherent impact; zero public src/ or packages/*/src/ changes).

Evidence: Reviewed immutable diff (patch sha256 0149c6f2e98a78d60553794672d2f5e73ff1fde42aa49a25bb0995618c01df5e) and full committed files at 42848c4 (tree be9bb2273a591f3e7928dadc58301119e3b19dfe) plus connected callers (packages/adapter-react/src/runtime-mount.ts, packages/plugin-kernel/src/kernel-plugin.ts, packages/plugin-history/src/history-plugin.ts, examples/app/browser-tests/*, scripts/preview-scenarios.ts). Provided verification passed targeted tests (examples/app/tests/local-draft.test.ts 5 pass, bun run example:check with all 4 Chromium suites, lint, format:check, agents:typecheck, agents:check, preview-scenes.test.ts). Full bun run check and live agents:preview execution remain pending for agents:run verify.

Rollback: Revert commit 42848c4 cleanly via git revert. No public API, schema migration, or server-side state is affected; any existing localStorage entry under key nodebraid.basic-svg.document-v1 in developer browsers becomes inert and harmless.

### spec risk: high

Impact and reasoning: Mandatory pr-risk path floors raise this change to high because it modifies scripts/collect-preview.ts and three skill/reference files under .agents/skills/ (control-nodebraid and verify-nodebraid). Beyond path floors, Basic SVG reload and Reset example semantics change to persist and restore localStorage drafts across refreshes, which affects Examples runtime startup/disposal and preview-collection flows; no public framework packages under src/ or packages/*/src/ are modified.

Evidence: Reviewed immutable diff and full committed files at 42848c4f557c5c4a4d23ddfae716af9b0540aa2d (tree be9bb2273a591f3e7928dadc58301119e3b19dfe, patch 0149c6f2e98a78d60553794672d2f5e73ff1fde42aa49a25bb0995618c01df5e) plus connected runtime/kernel/history/document/react-adapter modules. Observed passing checks provided: bun test examples/app/tests/local-draft.test.ts (5 pass), bun run example:check (build, typecheck, 4 Chromium suites), format:check, lint, agents:typecheck, agents:check, packages/document/tests/, packages/plugin-history/tests/baseline.test.ts, and tests/preview-scenes.test.ts. Full bun run check and live preview collection have not yet run and remain gated on agents:run verify.

Rollback: Revert commit 42848c4f557c5c4a4d23ddfae716af9b0540aa2d to restore stateless Basic SVG reload behavior, prior preview collector steps, and prior skill docs with no public API or data-contract breakage. Any browser localStorage value already stored under key nodebraid.basic-svg.document-v1 remains inert after revert until cleared by the user.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Issue #160: spec: 刷新后恢复本地画布草稿 (approved 2026-11-27 #issuecomment-7208604344 + 2026-11-30 #issuecomment-7272773794)

### draft-autosave-restore-and-reset

Commit-triggered localStorage autosave, atomic refresh restore via Document + History Baseline, corrupted-draft preservation with paused autosave and error display, and explicit Reset example recovery clearing corrupted drafts and resuming autosave.

Dependencies: none

### seam-and-browser-tests

Real-runtime Document + History Baseline unit tests and Chromium browser suites verify save/refresh/edit/undo, quota save failure, corrupted draft pause/reset recovery, and preview collector compatibility.

Dependencies: draft-autosave-restore-and-reset

### independent-two-axis-review

Independent Standards (with ponytail-review and pr-risk) and Spec (with pr-risk) reviews both pass at the pinned head/tree/patch.

Dependencies: seam-and-browser-tests

### verify-publish-and-evidence

agents:run verify passes bun run check cleanly, feat/issue-160 is pushed with publication verified, non-draft [local-agent] PR opened targeting main, and preview + report evidence published and read back on the current head.

Dependencies: independent-two-axis-review

### post-merge-main-acceptance

Requires human review/merge to main (high risk) and post-merge main CI verification before closing #160.

Dependencies: verify-publish-and-evidence

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

## Standards Review — Issue #160 (42848c4)

What this change does: Adds same-browser localStorage draft autosave and refresh restoration to the private Basic SVG Examples Application by observing committed Kernel changes (openExampleDraft), restoring via atomic establishHistoryBaselineCommand, pausing autosave on unreadable drafts until explicit Reset example, and updating browser tests, preview collection, and verification docs.

### (a) Hard Violations / Bugs / Contract & Data-Loss Risks
None found.
- Architecture & ADRs: Follows ADR-0084 (zero public framework/package changes; reuses serializeCanvasDocument/deserializeCanvasDocument with exampleDataCodec) and ADR-0085 (atomic establishHistoryBaselineCommand, no skip-next flags, original graph/History preserved on restore error). Follows CONTEXT.md terminology and ADR-0028 boundary discipline (observer catches storage faults and reports via callback without crashing Kernel dispatch).
- Lifecycle & Races: Traced useRuntimeMount (packages/adapter-react/src/runtime-mount.ts) under StrictMode, remounts, and unmounts. RuntimeMountSequence strictly serializes #start -> #dispose -> next #start and skips inactive attempts. clearLocalDraft() removes the key before calling dispose(), preventing late commits on a retiring runtime from writing cleared drafts back while keeping the subscription intact if removeItem fails. All callers of createExampleRuntime and all six preview scenes (scripts/collect-preview.ts) were checked.
- Edge Cases & Tests: Empty-string drafts (saved !== null), storage getter SecurityError retry, QuotaExceededError preservation/recovery, simultaneous file + draft alerts, and real Kernel/Command/History seam tests (examples/app/tests/local-draft.test.ts) are properly handled.

### (b) Judgement Calls / Baseline Smells
1. Delayed failure assertion locality (examples/app/browser-tests/document.browser.ts:L360,L381-382 — judgement call): combinedErrors is captured at L360 and asserted at L381-382 after reload/reset; moving those two assertions right after L360 would make failure screenshots more local.

Verdict: passed

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

## Spec Review — Issue #160 (42848c4)

Reviewed: 03e33ab...42848c4 (tree be9bb2273a591f3e7928dadc58301119e3b19dfe, patch SHA-256 0149c6f2e98a78d60553794672d2f5e73ff1fde42aa49a25bb0995618c01df5e)

### (a) Missing or partial requirements
None. Every requirement from Issue #160 and both confirmed comments is implemented and verified:
- Same-browser local draft autosave on every committed edit and auto-restore on refresh via existing Document format + exampleDataCodec (document-adapters.ts, create-example-runtime.ts).
- Full graph restoration (nodes, positions, sizes, parentId, business data, port-qualified edges) with a fresh History Baseline (establishHistoryBaselineCommand) so post-refresh edits and Undo work cleanly (local-draft.test.ts, document.browser.ts, node-authoring.browser.ts).
- Corrupted-draft restore failure displays the cause, keeps the usable initial graph and raw corrupted bytes, pauses autosave across edits/Undo, and resumes autosave after explicit Reset example (document-adapters.ts, basic-svg.tsx, local-draft.test.ts, document.browser.ts).
- Save failure (real Chromium quota overflow) displays the cause alongside independent file errors while preserving the usable graph and last saved draft (basic-svg.tsx, local-draft.test.ts, document.browser.ts).

### (b) Unrequested behavior (scope creep)
None. Product changes stay strictly inside examples/app/ (no framework package changes). Updates to scripts/collect-preview.ts and .agents/skills/{control-nodebraid,verify-nodebraid}/ are necessary maintenance because existing document-files and node-authoring preview scenes previously assumed reload reset to the initial 3-node graph, and repo rules require keeping browser feature/capability maps in sync.

### (c) Implemented but looks wrong
None found after tracing openExampleDraft, createExampleRuntime, BasicSvgExample, RuntimeMountSequence (including StrictMode serialization), kernelPlugin.observeCommits, historyPlugin (establishHistoryBaselineCommand), and deserializeCanvasDocument.

Verdict: passed

## Behavior evidence

### red-corrupted-draft-reset-browser

red — passed; exit 1; expected exit 1.

Before fixing openExampleDraft return/clear contract, clicking Reset example failed to clear corrupted localStorage draft ('{broken' remained after reset and move).

Command: `bun run examples/app/browser-tests/document.browser.ts`

[Original command output](logs/behavior-1.log)

### red-local-draft-unit-seam

red — passed; exit 1; expected exit 1.

Before fixing openExampleDraft, real Document + History Baseline unit tests failed on corrupted-draft clear, blocked storage getter clear, and post-clear late commit suppression.

Command: `bun test examples/app/tests/local-draft.test.ts`

[Original command output](logs/behavior-2.log)

### green-local-draft-unit-seam

green — passed; exit 0; expected exit 0.

Real Kernel + Command + History + Document tests pass for autosave/restore, corrupted draft pause + explicit clear recovery, blocked storage getter, and quota save failure preservation.

Command: `bun test examples/app/tests/local-draft.test.ts`

[Original command output](logs/behavior-3.log)

### green-document-browser

green — passed; exit 0; expected exit 0.

Chromium document suite verifies edit/refresh restore, post-refresh edit/undo, real localStorage quota failure preservation, corrupted draft pause, and Reset example recovery.

Command: `bun run --cwd examples/app build:self && bun run examples/app/browser-tests/document.browser.ts`

[Original command output](logs/behavior-4.log)

### green-example-check

check — passed; exit 0; expected exit 0.

Full Examples Application build, typecheck, and all four Chromium suites (basic-svg, clipboard, document, node-authoring) pass.

Command: `bun run example:check`

[Original command output](logs/behavior-5.log)


## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
