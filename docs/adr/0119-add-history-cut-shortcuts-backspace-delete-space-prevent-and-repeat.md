---
status: accepted
---

# 补齐 Undo/Redo 与 Cut 快捷键、跨平台 Backspace 删除、Space 防滚动与连发策略

修订 [ADR-0072](./0072-guard-selection-deletion-with-target-evidence.md)，扩展 [ADR-0074](./0074-compose-shortcuts-through-interaction-authority.md) 与 [ADR-0080](./0080-own-copy-paste-as-one-clipboard-behavior.md)。

画布编辑器需要覆盖主流桌面平台的键盘习惯：聚焦画布时支持 Undo/Redo 与 Cut 快捷键、支持 macOS/Windows 通用的 `Backspace` / `Delete` 删除且避免修饰键误触发、按住 `Space` 临时抓手平移时不触发可滚动页面的原生滚动，并允许方向键微调等需要长按的快捷键显式开启连发；同时必须保持 `@nodebraid/plugin-history` 无头纯净性（不依赖 `@nodebraid/plugin-interaction`）、遵守 [ADR-0116](./0116-gate-canvas-writes-with-interaction-mode.md) 只读写门控与既有调用方兼容性。

因此，本决定在各边界明确以下契约：

1. **快捷键显式连发策略（`@nodebraid/plugin-interaction`，由 `@nodebraid/core` 重导出）**：
   - `InteractionShortcutBinding` 新增可选 `readonly allowRepeat?: boolean`（缺省为 `false`；非 `boolean | undefined` 值在注册边界显式抛出 `InteractionError('INVALID_SHORTCUT')`）。
   - 当 `input.repeat === true` 且 `allowRepeat !== true` 时，继续按 [ADR-0074](./0074-compose-shortcuts-through-interaction-authority.md) 发出 `inputRejected`（`reason: 'repeat'`）并阻止默认动作；当 `allowRepeat === true` 时允许在长按连发下执行绑定 Command，仍受 `isComposing === true`、`'read-only'` 写门控（`allowInReadOnly`）与 Active Gesture 互斥约束。
2. **修订内置删除键策略（修订 ADR-0072，`@nodebraid/plugin-interaction`）**：
   - `select-mode` 在聚焦且无活跃手势、无 IME 组合（`isComposing !== true`）、非只读、非连发（`input.repeat !== true`）时，响应无任何修饰键（`!alt && !control && !meta && !shift`）的 `Delete` 或 `Backspace` `key.down`（`key` 或 `code` 命中），触发 `deleteSelectionCommand`。
   - 携带任意修饰键时不触发内置删除；处于 `'read-only'`、连发或 Active Gesture 时分别发出 `inputRejected`（`reason: 'read-only' | 'repeat' | 'active-gesture'`）；因 `handleShortcutInput` 先于内置按键运行，宿主仍可通过 `interactionShortcutService` 为 `Delete` 或 `Backspace` 注册自定义快捷键以覆盖默认行为。
3. **`Space` 临时抓手防滚动（`@nodebraid/plugin-interaction`）**：
   - `select-mode` 的 `decideDisposition` 与 `handleInput` 在非 IME 组合且无修饰键的 `Space` `key.down` 时同步返回 `{ defaultAction: 'prevent' }`，避免可滚动页面按住空格抓手平移时触发浏览器滚动；`Space` `key.up`、`focus.lost`、工具切换与释放时清除抓手状态。
4. **原子剪贴板剪切与 `Mod+X` 快捷键（扩展 ADR-0080，`@nodebraid/plugin-clipboard`，由 `@nodebraid/core` 重导出）**：
   - 新增无输入 `cutSelectionCommand`（`'clipboard.cut'`，返回 `ClipboardCutResult = CanvasCommit | null`）：空选区或无选中 Node 的选区返回 `null`，不调用 codec/transport 且不修改 Kernel 或 Session；非空时先捕获当前 `CanvasFragment`、目标 Node 与其完整 incident Edge 闭包证据，编码并异步写入 `clipboardTransport`（编码失败、写入失败或 `AbortSignal` 中止时不修改 Kernel 与 Session）；写入成功后再在一个同步 Kernel Transaction（`origin: 'clipboard-cut'`）内基于同一快照守卫校验 Selection 与目标/incident Edge 实体 identity（竞争修改或同值 ABA 替换以 `ClipboardError('TARGET_CONFLICT')` 拒绝），按规范顺序删除 incident Edge 与选中 Node，并在提交后确保 Selection 清空，从而在 History 中产生单条 Entry 以支持单步 Undo/Redo 完整恢复。
   - `CreateClipboardShortcutPluginOptions` 新增可选 `readonly cutShortcut?: InteractionKeyboardShortcut`（默认 `Mod+X`：`KeyX` + 仅 `Control` 或仅 `Meta`），由 `createClipboardShortcutPlugin` 以 `allowInReadOnly: false` 绑定至 `cutSelectionCommand`。
5. **可组合 History 快捷键与 Basic Preset 可选开关（扩展 ADR-0074，`@nodebraid/preset-basic`，由 `@nodebraid/core` 重导出）**：
   - `@nodebraid/plugin-history` 继续保持严格无头，不引入 `@nodebraid/plugin-interaction` 依赖。
   - `@nodebraid/preset-basic` 新增 `createHistoryShortcutPlugin(options?: CreateHistoryShortcutPluginOptions)`，仅依赖 `interactionShortcutService`，默认将 `undoCommand` 绑定至 `Mod+Z`、`redoCommand` 绑定至 `Mod+Shift+Z` 与可选 `secondaryRedoShortcut`（默认 `Mod+Y`，传 `null` 可禁用），全部采用 `allowInReadOnly: false` 并对未知字段与非法快捷键做严格校验。
   - `BasicCanvasPluginOptions` 新增可选 `readonly historyShortcuts?: boolean | CreateHistoryShortcutPluginOptions`（默认 `false` 以保持既有 `preset-basic` 调用方与测试完全向后兼容）。
