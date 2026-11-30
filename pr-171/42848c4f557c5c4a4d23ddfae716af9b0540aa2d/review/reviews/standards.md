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