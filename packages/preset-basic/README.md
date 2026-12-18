# @nodebraid/preset-basic

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/preset-basic) · [简体中文](https://zwkang.github.io/nodebraid/modules/preset-basic)

Backend-neutral Basic Canvas Composition for NodeBraid. Applications explicitly
create a Plugin Host, select a Renderer Factory, and install the returned Plugin
with Provider-specific configuration. Optional `BasicCanvasPluginOptions` pass
through `interaction` (including `autoPan`, `boxSelection`, `gridSnap`, `mode`, `wheelMode`, `touchGestures`, and connection policies), `history`, and `session` configuration, and can opt into
focused History shortcuts (`Mod+Z`, `Mod+Shift+Z`, optional `Mod+Y`) via
`historyShortcuts` (default `false`) or by installing the standalone
`createHistoryShortcutPlugin()` directly while keeping `@nodebraid/plugin-history`
strictly headless. Because those shortcuts invoke `undoCommand` and `redoCommand`
directly, pressing them on an empty undo or redo stack rejects with
`HistoryError('UNDO_EMPTY' | 'REDO_EMPTY')` and reports
`interactionDiagnosticEvents.commandFault` to the Host `faultReporter`; filter
those codes in `faultReporter` when empty-stack keypresses should be silent
no-ops. The Composition owns Kernel, Port, Command, Node Editing,
Session, Renderer, Interaction, and History through one lifecycle.

The package does not select a default Renderer, create a Host, expose a Service
Locator, or install Layout and product capabilities. Concrete Renderer Providers
and optional sibling Plugins remain explicit application dependencies.

## License

[MIT](./LICENSE)
