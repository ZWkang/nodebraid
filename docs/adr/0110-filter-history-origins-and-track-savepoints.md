---
status: accepted
---

# 为 History 增加提交过滤、栈计数与保存点追踪

此决定扩展 ADR-0085 与 ADR-0094，保持 History 不依赖 Session、revision 严格单调递增以及只读 `HistoryService` 不混入控制方法的边界。

`HistoryConfig` 增加可选过滤回调 `readonly shouldRecord?: (commit: CanvasCommit) => boolean`，在 `captureConfig` 阶段单次捕获、在 Activation `setup` 校验（非函数或未知字段抛出 `HistoryError('INVALID_CONFIG')`），并由 `@nodebraid/preset-basic` 的 `snapshotHistoryConfig` 在创建期单次捕获并透传。`shouldRecord` 仅针对非 Replay、非 Baseline 的普通 Canvas Commit 求值：当其返回 `false` 时，跳过压入撤销栈且不清空既有重做栈，封口栈顶条目以防止跨跳过提交做非相邻合并，同步推进 `observedRevision` 并按既有追平规则发布快照；当其抛出异常或返回非布尔值时，通过 `historyDiagnosticEvents.recordFilterFault`（`nodebraid.plugin.history.record-filter.fault`）上报诊断故障并安全降级为 `true`（默认记录，不丢失编辑），求值期间不提前推进 `observedRevision`。显式 `HistoryGroup` 内的跳过提交不参与折叠也不清空重做栈，且在跳过分组末尾提交时正确清理已关闭的分组区间；若跳过提交改动了分组内后续本地提交重叠的实体，`foldIntoHistoryEntry` 按实体级 `existing.after === change.before` 邻接预检拆分出新 Entry，防止撤销静默回滚被忽略提交或误判净零，而不重叠实体的跳过提交仍保持单步分组折叠。

`HistorySnapshot` 向后兼容扩展为不可变的 `{ canUndo, canRedo, undoCount, redoCount, isDirty }`。保存点控制通过同 Activation 生命周期的独立 `historySavepointService`（`markSaved(): void`）提供，继续保持只读 `historyService` 纯净。每次新 Activation 与成功的 `establishHistoryBaselineCommand`（含净零基线）均以干净态（`isDirty: false`）作为初始保存点；任何记录的净变化使 `isDirty` 变为 `true`，经 Undo/Redo 或净零折叠回到保存点对应栈位置时恢复 `isDirty: false`。`markSaved()` 锚定到调用时的当前 Kernel revision（支持重入观察者期间的因果对齐），封口当前栈顶条目以避免后续 `shouldCoalesce` 静默改写保存点，并在立即追平时发布新快照；在 Activation 释放后调用抛出 `HistoryError('SERVICE_DISPOSED')`。当保存点因分叉写入清空重做栈、在已打开分组内原地折叠改写保存点条目，或因 `maxEntries` FIFO 淘汰导致保存点状态不可达时，`isDirty` 持续保持 `true` 直到新的 `markSaved()` 或 Baseline 重建；若单次淘汰仅移除保存点条目本身而保留其后所有条目，使栈底精确对齐原保存点状态，则撤销回栈底仍准确恢复 `isDirty: false`。

`@nodebraid/kernel` 导出单次读取安全的只读实体比较辅助 `canvasNodesEqual` 与 `canvasEdgesEqual`，`@nodebraid/plugin-history` 的 `history-entry.ts` 直接复用它们作为折叠净零判断的单一事实源，消除重复拷贝。`history-plugin.ts` 中剩余的非结构化 `Error` 替换为结构化 `HistoryError('CONTRACT_VIOLATION')`。
