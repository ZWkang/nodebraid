---
status: accepted
---

# 通过 Interaction Mode 门控画布交互写入与快捷键

查看审批流程图、回放运行态或锁定画布时，用户仍需自由平移、缩放、选择、框选、全选和复制，但不得通过画布交互拖拽节点、新建连线、改接边、放置节点、删除或触发写入类快捷键；同时宿主应用仍需通过编程接口（`kernel.transact`、`commands.execute`）加载、同步或布局文档。若将只读状态塞入 `SessionSnapshot`，会打破既有 `{ selection, viewport }` 契约并迫使不关心交互写门控的 Session 消费者重新适配；若把门控下沉到 `Kernel` 或 `Command` 层，则会阻断宿主应用的编程式文档同步。

因此，`@nodebraid/plugin-interaction` 新增 Activation-scoped 只读写门控契约，并由 `@nodebraid/core` 重导出，保持 `SessionSnapshot` 严格为 `{ selection, viewport }` 不变：

1. **交互模式值与服务（`InteractionMode`、`InteractionModeService`、`interactionModeService`）**：
   - 新增 `type InteractionMode = 'edit' | 'read-only'`，在 `InteractionConfig` 中增加可选 `mode?: InteractionMode`（默认 `'edit'`），`@nodebraid/preset-basic` 在创建期单次快照捕获并透传该字段。
   - 新增 `interactionModeService`（`getSnapshot()`、`subscribe(listener)`、`set(next)`），采用与 `gridSnapService` 一致的 Activation 生命周期、广度优先订阅通知与故障隔离（`interactionDiagnosticEvents.modeFault`）；非法值抛出 `InteractionError('INVALID_INTERACTION_MODE')`（配置期为 `INVALID_CONFIG`），Activation 结束后调用抛出 `InteractionError('INTERACTION_MODE_DISPOSED')`。
2. **快捷键默认安全写门控（`InteractionShortcutBinding.allowInReadOnly`）**：
   - `InteractionShortcutBinding` 新增可选 `allowInReadOnly?: boolean`（严格校验为 `boolean | undefined`，缺省为 `false`），使写入类快捷键（如 `Duplicate`、`Paste` 及示例中的方向键微调）在 `'read-only'` 模式下默认安全阻断；命中被阻断快捷键时仍按 [ADR-0074](./0074-compose-shortcuts-through-interaction-authority.md) 阻止后端默认动作，并发出 `inputRejected`（`reason: 'read-only'`）。
   - `@nodebraid/plugin-clipboard` 的 `createClipboardShortcutPlugin` 将 `copyShortcut` 显式标记为 `allowInReadOnly: true`，而 `pasteShortcut` 保持默认 `false`。内置 `Ctrl/Cmd+A` 全选保持只读可用，内置 `Delete` 在 `'read-only'` 下发出 `inputRejected`（`reason: 'read-only'`）并阻断删除。
3. **只读画布输入与节点放置门控**：
   - `'read-only'` 模式下允许视口平移、滚轮缩放／触控缩放、点击／加选／框选、`Ctrl/Cmd+A` 全选、`Ctrl/Cmd+C` 复制与宿主直接调用 `kernel.transact` / `commands.execute`。
   - `'read-only'` 模式下阻断节点拖拽（按下节点仍可选择，越过拖拽阈值时发出 `inputRejected` `gestureType: 'node-drag'`、`reason: 'read-only'` 且不产生投影或提交）、连线（`gestureType: 'connection'`）、边改接（`gestureType: 'edge-reconnection'`）；`nodePlacementService.begin` 在激活且输入合法的只读状态下抛出 `InteractionError('READ_ONLY')`。
4. **手势进行中切换为 `'read-only'` 的即时取消**：
   - 从 `'edit'` 切换为 `'read-only'` 时，先更新当前模式快照，再同步取消正在进行的编辑手势（`node-drag`、`connection`、`edge-reconnection`、`node-placement`）与非提交中待放置请求（`placementRequest`），清空投影、重置连接反馈、释放指针并记录 `gestureCancelled`（`reason: 'read-only'`）；同时完整保留正在进行的 `viewport-pan`、`viewport-pinch`、`box-selection` 与 `selection` 手势。
