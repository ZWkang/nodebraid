## Spec Review — Issue #253

- **Verdict**: `passed`
- **Pinned identity**: base `d98ec1a132973b51b1973faab1df89d13780d8f8` → head `57f545235b98c2f2452ec7bf388d67fc32fbff78` (`tree ee492429ce565d2deb1af1f505bde0323612512f`, `patch bbf0208524ceaebffd75970f249c4dcc28503a3bf4cfccc45d9f7577bb9957c9`)
- **Risk**: `high` (path floor on `packages/core/artifacts/check-declarations.ts` and `packages/plugin-interaction/artifacts/check-declarations.ts`; behavioral changes in `packages/plugin-interaction/src/` and `packages/preset-basic/src/` are opt-in, backward-compatible `medium` scope)

### Missing or Partial Requirements
None. Every approved requirement from Issue #253, its owner confirmation comment, and ADR-0122 is implemented:
1. **ADR-0122 & Domain Docs**: `docs/adr/0122-add-auto-pan-shift-axis-lock-and-box-selection-modes.md` extends ADR-0071 opt-in; `CONTEXT.md` adds `Auto-Pan`, `Axis Lock`, `Box Selection Mode` and updates `Projection Baseline` while preserving all #192 and #264 additions.
2. **Opt-in `InteractionConfig.autoPan`**: `AutoPanConfig` (`enabled`, `edgeMargin` default `36`, `maxSpeed` default `640`, default disabled) is exported via `@nodebraid/plugin-interaction` and `@nodebraid/core`, single-read validated with `InteractionError('INVALID_CONFIG')` (rejecting unknown keys before getter reads), and snapshot-forwarded by `@nodebraid/preset-basic`. `packages/plugin-interaction/src/auto-pan.ts` and `select-mode.ts` smoothly pan via `session.setViewport` (obeying `translateExtent`, clamping `dt` to `50ms`, guarding non-positive/non-finite `targetSize`, using `requestAnimationFrame` with `setTimeout` fallback) across active `node-drag`, `box-selection`, `connection`, and `edge-reconnection`, recomputing world coordinates/projections/hits, avoiding false stale cancellation on internal `box-selection` auto-pan while preserving external/re-entrant stale cancellation, and stopping cleanly on `pointer.up`, `pointer.cancel`, `Escape`, `focus.lost`, `'read-only'`, tool switch, stale cancel, leaving edge margin, and `dispose()`.
3. **Node Drag `Shift` Axis Lock**: Live tracking across `pointer.move` and `ShiftLeft`/`ShiftRight` `key.down`/`key.up` (ignoring IME composition), locking Y when `|rawDx| >= |rawDy|` else X, restoring 2D on release, preserving exact `basePosition` without `gridSnap` drift on the locked axis, and working cleanly with #192 nested descendant closure.
4. **Opt-in `InteractionConfig.boxSelection`**: `BoxSelectionMode` (`'intersect' | 'contain' | 'directional'`) and `includeEdges` (default `{ mode: 'intersect', includeEdges: false }` for ADR-0071 parity), strict single-read validation, directional L→R `contain` / R→L `intersect`, backend-neutral node-center/`edge.waypoints` polyline matching, canonical ID sorting, and additive `Shift` merge.
5. **Verification, Docs & Hygiene**: Declaration checks, `tests/boundary-reads.test.ts`, package READMEs, ZH/EN `website/` docs (preserving #192/#264 updates in `status.md`), unit tests, and Chromium `agent-browser` tests are all in place; commit message uses `Refs #253` (not `Fixes #253`) with zero PII or local paths.

### Scope Creep
None. `Alt/Option`-drag duplicate remains explicitly deferred out of this PR.

### Incorrect Implementations
None found. Non-blocking notes: ADR-0122 intentionally reuses `session.setViewport` (as `SessionService` has no `panViewport`); `connection`/`edge-reconnection` engage auto-pan on `pointer.move` rather than `pointer.down` to avoid accidental panning on clicks near edges.