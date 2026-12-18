# Verification report

Run: issue-257-m3 · ZWkang/nodebraid · issue #257

## Reviewed and published source

- Review base: `60be0f4ba7f94f53b3049e54017538b0798351f3`
- Independently prepared append parent: `60be0f4ba7f94f53b3049e54017538b0798351f3`
- Published head: `f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84`
- Reviewed local head: `f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84`
- Tree: `e9a77666125a009ae4e1e7b01b8af497ff6bec27`
- Complete binary patch SHA-256: `2b9093791d7844e8462f4d3598dee56366324ecdf05686afec788ce2552b3118`

The publication record matches the reviewed tree and expected parent. Remote PR freshness is checked separately by the publisher.

## PR risk and merge route

Risk: medium. Route: quick-human.

- standards: medium — Adds backward-compatible public contracts across packages/renderer-api/src, packages/plugin-renderer/src, and packages/renderer-svg/src (meeting the medium floor for packages/*/src/), and updates plugin-renderer sync/disposal orchestration plus SVG DOM projection, rollback, hit-testing, and viewport-culling paths. No breaking contracts, no permission/security/workflow/build/artifact-tool changes, and no persistent state migrations.
- spec: medium — Modifies public framework implementation under packages/*/src/ (minimum medium path floor) with backward-compatible public API additions across @nodebraid/renderer-api, @nodebraid/plugin-renderer, and @nodebraid/renderer-svg, Runtime Activation lifecycle/recovery/reentrant-notification handling for multi-contributor decoration layers, and SVG DOM/culling/background/edge-styling/rollback projection logic. No breaking contracts, destructive state changes, or workflow/policy changes.
- packages/plugin-renderer/src/contracts.ts: minimum medium risk.
- packages/plugin-renderer/src/decorations.ts: minimum medium risk.
- packages/plugin-renderer/src/diagnostic-events.ts: minimum medium risk.
- packages/plugin-renderer/src/index.ts: minimum medium risk.
- packages/plugin-renderer/src/renderer-plugin-error.ts: minimum medium risk.
- packages/plugin-renderer/src/renderer-plugin.ts: minimum medium risk.
- packages/renderer-api/src/contracts.ts: minimum medium risk.
- packages/renderer-api/src/index.ts: minimum medium risk.
- packages/renderer-api/src/renderer-error.ts: minimum medium risk.
- packages/renderer-svg/src/contracts.ts: minimum medium risk.
- packages/renderer-svg/src/edge-geometry.ts: minimum medium risk.
- packages/renderer-svg/src/edge-projection.ts: minimum medium risk.
- packages/renderer-svg/src/index.ts: minimum medium risk.
- packages/renderer-svg/src/svg-background.ts: minimum medium risk.
- packages/renderer-svg/src/svg-config.ts: minimum medium risk.
- packages/renderer-svg/src/svg-decorations.ts: minimum medium risk.
- packages/renderer-svg/src/svg-projection.ts: minimum medium risk.
- packages/renderer-svg/src/svg-renderer.ts: minimum medium risk.
- packages/renderer-svg/src/viewport-culling.ts: minimum medium risk.

### standards risk: medium

Impact and reasoning: Adds backward-compatible public contracts across packages/renderer-api/src, packages/plugin-renderer/src, and packages/renderer-svg/src (meeting the medium floor for packages/*/src/), and updates plugin-renderer sync/disposal orchestration plus SVG DOM projection, rollback, hit-testing, and viewport-culling paths. No breaking contracts, no permission/security/workflow/build/artifact-tool changes, and no persistent state migrations.

Evidence: Re-inspected the full diff at f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84 (tree e9a77666125a009ae4e1e7b01b8af497ff6bec27) against 60be0f4ba7f94f53b3049e54017538b0798351f3, connected callers (renderer-canvas2d, plugin-interaction, adapter-react, preset-basic, core), and new unit/browser regression tests; verified all 4 prior Standards findings and the edge-arrow hit-test fix, alongside observed green plugin-renderer, renderer-svg, boundary-reads, and lint-staged checks.

Rollback: Single-commit git revert of f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84 cleanly removes the additive decoration channel, SVG background/edge-style extensions, ADR-0123, and doc updates with no irreversible or persisted-document side effects.

### spec risk: medium

Impact and reasoning: Modifies public framework implementation under packages/*/src/ (minimum medium path floor) with backward-compatible public API additions across @nodebraid/renderer-api, @nodebraid/plugin-renderer, and @nodebraid/renderer-svg, Runtime Activation lifecycle/recovery/reentrant-notification handling for multi-contributor decoration layers, and SVG DOM/culling/background/edge-styling/rollback projection logic. No breaking contracts, destructive state changes, or workflow/policy changes.

Evidence: Read-only inspection of the full diff 60be0f4ba7f94f53b3049e54017538b0798351f3...f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84 (head f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84, tree e9a77666125a009ae4e1e7b01b8af497ff6bec27) and the incremental fix delta across all 9 amended files against Issue #257, comment #7836568549, ADR-0123, ADR-0050/0064/0086/0117/0121, connected callers (packages/edge-routing/src/geometry.ts, packages/renderer-svg/src/hit-test.ts, packages/core/src/index.ts), and unit/browser test suites; this read-only review did not execute builds or browser tests directly.

Rollback: Revert commit f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84 cleanly with git revert. All changes are additive non-persistent runtime contracts and opt-in SVG rendering features with no document schema, serialization, or destructive state impact.

Automatic routing is a candidate only. The coordinator still checks current PR status, report publication, pre-merge acceptance and authorization immediately before a head-bound merge.

## Acceptance plan

Implement Issue #257 (comment #7836568549): add decoupled non-persistent runtime Decoration channel (@nodebraid/renderer-api + @nodebraid/plugin-renderer), SVG Renderer decoration consumption, opt-in world-aligned background grid, extended edge styling, semantic entity type attributes (@nodebraid/renderer-svg), ADR-0123, facade/docs updates, and unit + Chromium verification.

### decoration-contracts-and-runtime

@nodebraid/renderer-api publishes immutable Decoration value types, optional CanvasRenderer.updateDecorations?, and INVALID_DECORATION_SNAPSHOT; @nodebraid/plugin-renderer publishes multi-contributor registerDecorationLayer/getDecorationSnapshot/subscribeDecorations with strict validation, fault isolation, disposal cleanup, and single-pass boundary read tests.

Dependencies: none

### svg-decorations-background-and-edge-styling

@nodebraid/renderer-svg implements incremental in-place updateDecorations (zero createNodeContent rebuilds, non-interactive overlay layer, culling/nesting/rollback compatibility), data-nodebraid-node-type/edge-type, opt-in adaptive world-aligned background grid, and extended SvgEdgePresentation (dashed/animated/arrow/labelStyle) with unit and real Chromium browser tests.

Dependencies: decoration-contracts-and-runtime

### adr-facade-and-bilingual-docs

ADR-0123 created, CONTEXT.md, @nodebraid/core tests, package READMEs, and bilingual website docs updated and verified.

Dependencies: svg-decorations-background-and-edge-styling

### dual-review-and-full-verify

Independent Standards and Spec reviews pass on exact head/tree/patch with pr-risk assessments; agents:run verify runs full bun run check with exit 0 and stable: true.

Dependencies: adr-facade-and-bilingual-docs

### push-evidence-and-open-pr

Branch pushed to origin, publication recorded, privacy-clean preview and report generated, and non-draft PR targeting main opened with Refs #257.

Dependencies: dual-review-and-full-verify

## Full engineering check

`bun run check` — exit 0; checked source remained unchanged.

[Original command output](logs/full-check.log)

## Standards review

Verdict: passed. [Original report](reviews/standards.md)

### Standards Review Report

What this change does: Adds a backend-neutral multi-contributor runtime decoration channel (`@nodebraid/renderer-api`, `@nodebraid/plugin-renderer`) and implements SVG in-place decoration projection, optional world-aligned background grid/dots, extended edge styling/arrows/multiline pill labels, and entity type attributes in `@nodebraid/renderer-svg`.

Looks good. Ship.

What was checked at `f3f29656c62e4701ff327f5ef4a8e1e6c5da1b84` (tree `e9a77666125a009ae4e1e7b01b8af497ff6bec27`):
- **All 4 prior Standards findings resolved cleanly:**
  1. `packages/plugin-renderer/src/renderer-plugin.ts:L146-151`, `L373-417`: `deliverDecorationSnapshotToRenderer()` captures `const snapshot = decorationSnapshot` before calling `renderer.updateDecorations?.(snapshot)` and records `snapshot.layers.length`; `flushDecorationNotifications()` defers subscriber callbacks until queued delivery succeeds and suppresses them on `SYNC_FAILED` (verified with regression test in `packages/plugin-renderer/tests/index.test.ts:L1850-1909`).
  2. `packages/plugin-renderer/src/decorations.ts:L369-373` and `packages/renderer-svg/src/svg-decorations.ts:L701-705`: `isPlainObject` enforces `prototype === Object.prototype || prototype === null`, rejecting `Date`/`Map`/`Set`/`Object.create({...})` while accepting `Object.create(null)` (covered in both test suites).
  3. `packages/renderer-svg/src/svg-renderer.ts:L1623`, `L2117-2124`: `hasDirtyBadgedNode()` skips rebuilding `.nodebraid-renderer-svg__decorations` on unbadged node drags when `!cullingBoundsChanged` (with browser DOM identity test).
  4. `packages/renderer-svg/src/edge-projection.ts:L101-104` and `packages/renderer-svg/src/svg-decorations.ts:L358-359`: replaced spread max with a loop and clamped badge coordinates via `clampFiniteCoordinate`.
- **Edge-arrow hit-testing alignment (`packages/renderer-svg/src/edge-geometry.ts:L409-429`, `L439-476`, `L612-616`):** suppresses end-arrow geometry (`arrowLength: 0, arrowHalfWidth: 0`) for `'none' | 'start'` and reuses `distanceToEdgeRoute(point, { segments: [], arrow: geometry.startArrow })` for start-arrow hits and bounds without duplicating triangle math.
- **Standards & boundaries:** declaration/type isolation in `renderer-api` and `plugin-renderer` intact, privacy redline clean across all 47 files (zero local paths/usernames/hostnames/emails), PR #327 in-place fast paths and O(1) idle skips preserved, and optional `CanvasRenderer.updateDecorations?` keeps `renderer-canvas2d` and all existing callers backward compatible.
- **Not checked:** full `bun run check` (delegated to `agents:run verify`).

Verdict: Ship.

## Spec review

Verdict: passed. [Original report](reviews/spec.md)

### Spec Compliance Review — Issue #257 (`f3f29656`)

**(a) Missing or partial requirements**
None. All confirmed spec items (Issue #257 & comment #7836568549) are implemented across `docs/adr/0123-add-runtime-decorations-and-svg-background-edge-styling.md`, `@nodebraid/renderer-api`, `@nodebraid/plugin-renderer`, `@nodebraid/renderer-svg`, `@nodebraid/core` re-exports, `CONTEXT.md`, package READMEs, bilingual `website/` docs, and unit/browser verification suites.

**(b) Unrequested behaviour (scope creep)**
None. All 47 changed files remain strictly within scope; `packages/plugin-interaction`, `packages/interaction-api`, `packages/preset-basic/src`, `packages/renderer-canvas2d`, `packages/plugin-arrange`, and `examples/app` are untouched, and the three mock updates in `packages/adapter-react` and `packages/preset-basic/tests/lifecycle.test.ts` minimally satisfy the expanded `RendererService` interface.

**(c) Implemented but looks wrong**
None. The previous finding in `packages/renderer-svg/src/edge-geometry.ts` is resolved: `createEdgeGeometry()` now passes `{ arrowLength: 0, arrowHalfWidth: 0 }` to `routeEdge()` for `arrow: 'none' | 'start'`, retains `startArrow` on `EdgeGeometry` for `'start' | 'both'`, and includes `startArrow` in `distanceToEdge()`, with matching unit (`packages/renderer-svg/tests/decorations-background-edge-style.test.ts`) and browser `hitTest` assertions (`packages/renderer-svg/browser-tests/decorations-background-edge-style.entry.ts`). The amended `plugin-renderer` deferred notification, plain-object validation, badge coordinate clamping, and unbadged-drag overlay skip also preserve all spec contracts.

## Behavior evidence

Behavior evidence: not provided. The full engineering check does not establish regression red/green coverage.

## Feedback dispositions

No feedback dispositions were included in this run.

## Scope and limitations

The two original review reports above retain their scope, evidence and untested areas. Their separate fields do not authenticate reviewer identity or prove independence.

Only explicitly recorded commands and reports are included. Missing behavior evidence, browser coverage or platform checks are not inferred to have passed.

A red result records the supplied behavior explanation and expected nonzero exit. The original output must still be reviewed to distinguish a behavior assertion from a compile, setup or infrastructure failure.
