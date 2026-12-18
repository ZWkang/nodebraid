## Spec Review — Issue #251 / PR #333 (`feat/issue-251`)

- **Verdict**: `passed`
- **Checked Identity**:
  - `base`: `3cd3234b604ce51bd162fbfcdc1c156254332fa8` (`HEAD^2`)
  - `expectedParent`: `c9c6516afdb7d5bf81060a6eaa67622ec14557e3` (`HEAD^1`)
  - `head`: `450e035c7945df6cdffea7eff40a8450462bd0ac`
  - `tree`: `77bf29de66e1cedbbd327663526eec04c20fde4c`
  - `patch`: `6ee1319069677d6625e4eeb3a2446125d9831887197c713b303d5821930102b8`
- **Findings**: 0 missing/partial requirements, 0 scope-creep items, 0 spec-incorrect implementations. Merge commit `450e035c` cleanly preserves both PR #330 (`#259`) and Issue #251 changes across all three overlapping files (`CONTEXT.md`, `packages/core/artifacts/check-declarations.ts`, `tests/boundary-reads.test.ts`).

### Requirement Verification Checklist (against Issue #251, `issuecomment-7832740616`, and ADR-0119)

1. **ADR-0119, `CONTEXT.md`, READMEs, ZH/EN website docs — PASS**
   - `docs/adr/0119-add-history-cut-shortcuts-backspace-delete-space-prevent-and-repeat.md:1-27` accepted without colliding with PR #330's `docs/adr/0118-extend-layout-for-nesting-subsets-ports-waypoints-and-workers.md`.
   - `CONTEXT.md:316` (`Interaction Shortcut Binding` `allowRepeat`) and `CONTEXT.md:552-554` (`Clipboard Cut`) added while preserving PR #330 layout terms (`CONTEXT.md:23-25, 564-586`).
   - Updated consistently across `packages/plugin-interaction/README.md:24-37`, `packages/plugin-clipboard/README.md:3-16`, `packages/preset-basic/README.md:7-17`, `website/modules/plugin-interaction.md:39, 102`, `website/en/modules/plugin-interaction.md:33, 39, 102`, `website/modules/plugin-clipboard.md:14-20`, `website/en/modules/plugin-clipboard.md:14-20`, `website/modules/preset-basic.md:21-22`, and `website/en/modules/preset-basic.md:21-22`.

2. **`@nodebraid/plugin-interaction` (`allowRepeat`, `Delete`/`Backspace`, `Space` preventDefault) — PASS**
   - `InteractionShortcutBinding.allowRepeat?: boolean` added in `packages/plugin-interaction/src/shortcut-contracts.ts:13`; validated once at registration (throwing `InteractionError('INVALID_SHORTCUT')` on non-boolean, defaulting to `false`) in `packages/plugin-interaction/src/shortcut-runtime.ts:219-235`; gated after `isComposing` and `'read-only'` checks and alongside active-gesture checks in `shortcut-runtime.ts:97-128`.
   - Built-in deletion in `packages/plugin-interaction/src/select-mode.ts:630-659, 1482-1489` matches unmodified (`!alt && !control && !meta && !shift`) logical/physical `Delete` or `Backspace` `key.down` when non-composing, non-repeat, non-read-only, and idle; emits `inputRejected` (`read-only` / `repeat` / `active-gesture`) without cancelling gestures; runs after `handleShortcutInput` (`select-mode.ts:612-613`) so host shortcuts override it; preserves PR #325 Escape/Delete hardening (`select-mode.ts:591, 607, 1493`).
   - Unmodified non-composing `Space` `key.down` synchronously returns `{ defaultAction: 'prevent' }` in `decideDisposition` (`select-mode.ts:596`) and `handleInput` (`select-mode.ts:660-663, 1491-1496`), clearing `spacePressed` on `Space` `key.up` (`664-666`), `focus.lost` (`669-671`), `cancelForToolSwitch` (`1436-1437`), and `dispose` (`1462`).

3. **`@nodebraid/plugin-clipboard` (`cutSelectionCommand`, `cutShortcut`) — PASS**
   - `cutSelectionCommand` (`'clipboard.cut'`, `ClipboardCutResult = CanvasCommit | null`) exported and registered in `packages/plugin-clipboard/src/contracts.ts:40`, `clipboard-commands.ts:22, 40-126`, `clipboard-plugin.ts:29-33`, `index.ts:1, 8`.
   - Empty and edge-only selections return `null` without codec/transport/Kernel/Session side effects (`clipboard-commands.ts:47-50`); non-empty selection captures nodes and full incident-edge closure, awaits `encodeAndWriteFragment` before mutating state (`52-62, 128-164`), then verifies selection identity, node/edge reference identity (blocking ABA/stale targets with `ClipboardError('TARGET_CONFLICT')`), and incident-edge closure inside one synchronous transaction (`origin: 'clipboard-cut'`, `66-93`), producing a single History Entry and ensuring empty Selection post-commit (`107-123`).
   - `CreateClipboardShortcutPluginOptions.cutShortcut` (`contracts.ts:36`) defaults to `Mod+X` with `allowInReadOnly: false` and strict validation (`clipboard-shortcut-plugin.ts:29-35, 55-60, 68-81`).

4. **`@nodebraid/preset-basic` & headless `@nodebraid/plugin-history` — PASS**
   - `packages/plugin-history/package.json:52-58` remains strictly headless with no `@nodebraid/plugin-interaction` dependency (asserted in `packages/preset-basic/tests/history-shortcuts.test.ts:38-48`).
   - `createHistoryShortcutPlugin` (`packages/preset-basic/src/history-shortcut-plugin.ts:9-104`, exported at `packages/preset-basic/src/index.ts:1`) requires only `interactionShortcutService`, binds `Mod+Z` (`undoCommand`), `Mod+Shift+Z` and optional `secondaryRedoShortcut` (default `Mod+Y`, `null` disables) to `redoCommand`, all with `allowInReadOnly: false` and strict option/shortcut validation.
   - `BasicCanvasPluginOptions.historyShortcuts` (`packages/preset-basic/src/preset-basic-plugin.ts:24, 50, 70, 78, 82-92`) defaults to `false` (uninstalled for full backward compatibility) and accepts `boolean | CreateHistoryShortcutPluginOptions` with strict validation.

5. **`@nodebraid/core` re-exports & declaration checks — PASS**
   - `packages/core/src/index.ts:9, 13, 21` re-exports all additions without collision.
   - `packages/core/artifacts/check-declarations.ts:159, 198, 206-214` retains both PR #330 layout export assertions and Issue #251 assertions (`cutSelectionCommand`, `createHistoryShortcutPlugin`); `packages/plugin-clipboard/artifacts/check-declarations.ts:13, 28`, `packages/preset-basic/artifacts/check-declarations.ts:17-18, 27, 29`, and `packages/core/tests/index.test.ts:609-622` verify exact exports.

6. **`examples/app` enablement — PASS**
   - `examples/app/src/example-runtime/create-example-runtime.ts:96, 129, 364-366` enables `historyShortcuts: true` (alongside `createClipboardShortcutPlugin` providing `Mod+X`) and filters `HistoryError('UNDO_EMPTY' | 'REDO_EMPTY')` in `faultReporter`.
   - `examples/app/src/example-runtime/arrow-nudge-plugin.ts:70-74` enables `allowRepeat: true`; `examples/app/src/routes/basic-svg.tsx:695-697, 755-757` updates EN/ZH shortcut copy; `examples/app/package.json:40` adds `keyboard-shortcuts.browser.ts` to `test:browser:self`.

7. **Test coverage (boundary-reads, unit/type/declaration, Chromium browser suites) — PASS**
   - `tests/boundary-reads.test.ts` retains both PR #330 (`#259`) layout boundary checks (`398-735`) and Issue #251 checks (`1049-1145`).
   - Unit/type tests cover all acceptance criteria across `packages/plugin-interaction/tests/delete-selection-input.test.ts`, `packages/plugin-interaction/tests/types.test.ts`, `packages/plugin-clipboard/tests/cut.test.ts`, `packages/plugin-clipboard/tests/shortcut.test.ts`, `packages/plugin-clipboard/tests/types.test.ts`, `packages/preset-basic/tests/history-shortcuts.test.ts`, `packages/preset-basic/tests/package-import.test.ts`, `packages/preset-basic/tests/types.test.ts`, `packages/core/tests/index.test.ts`, and `examples/app/tests/arrow-nudge.test.ts`.
   - Real Chromium CDP tests verify Space scroll prevention, Backspace/Delete + modifiers + native `<input>` + read-only + custom override, Cut + Undo/Redo + clipboard-write failure isolation, and `allowRepeat` in `packages/renderer-svg/browser-tests/keyboard-shortcuts.entry.ts`, `packages/renderer-svg/browser-tests/renderer-contract.browser.ts:247-426`, `examples/app/browser-tests/keyboard-shortcuts.browser.ts`, and `examples/app/browser-tests/arrow-nudge.browser.ts`.

### Risk Assessment (`pr-risk`)

```json
{
  "risk": {
    "level": "high",
    "rationale": "The complete patch modifies three declaration validation scripts (packages/core/artifacts/check-declarations.ts, packages/plugin-clipboard/artifacts/check-declarations.ts, packages/preset-basic/artifacts/check-declarations.ts) and examples/app/package.json, which trigger the repository pr-risk high path floor (full-human review/merge). At the specification and runtime level, the change introduces compatible opt-in public APIs (allowRepeat, cutSelectionCommand/cutShortcut, createHistoryShortcutPlugin, BasicCanvasPluginOptions.historyShortcuts defaulting to false) and revises ADR-0072 built-in deletion behavior (enabling unmodified Backspace deletion and rejecting modified/repeated Delete) plus external-clipboard write-before-delete Cut.",
    "evidence": "Verified full diff 3cd3234b604ce51bd162fbfcdc1c156254332fa8..450e035c7945df6cdffea7eff40a8450462bd0ac (45 files, exact tree 77bf29de66e1cedbbd327663526eec04c20fde4c and binary patch SHA-256 6ee1319069677d6625e4eeb3a2446125d9831887197c713b303d5821930102b8) and inspected source, ADR-0119, CONTEXT.md, READMEs, ZH/EN website docs, declaration checks, boundary-read tests, unit/type tests, and real Chromium browser tests in packages/renderer-svg and examples/app; full test/build/browser execution at head 450e035c is verified separately via agents:run verify and CI.",
    "rollback": "Revert the squash merge commit on main cleanly in a single git revert; all changes are code, docs, and tests with no persistent data migrations, external state mutations, or schema changes (new preset-basic historyShortcuts defaults to false and plugin-history remains unchanged)."
  }
}
```