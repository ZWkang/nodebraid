---
status: accepted
---

# 在无 Session 依赖下为 History 增加栈深度上限与提交合并分组

History Plugin 增加可选安装配置 `HistoryConfig`（`maxEntries`、`shouldCoalesce` 与可注入时钟 `now`），同时保持无参 `install(historyPlugin)` 兼容；`@nodebraid/preset-basic` 通过 `BasicCanvasPluginOptions.history` 透传该配置并在创建期一次性捕获，避免重复读取调用方输入或跨 Host 污染。配置在 `captureConfig` 阶段单次捕获、在 Activation `setup` 校验，未知字段与非法值（非有限正安全整数 `maxEntries`、非函数 `shouldCoalesce`/`now`）抛出 `HistoryError('INVALID_CONFIG')`。当撤销栈超过 `maxEntries` 时，从栈底按 FIFO 淘汰最早的 History Entry。

`HistoryService` 继续只暴露稳定的 `{ canUndo, canRedo }` Snapshot 与订阅，不混入控制方法，也不引入 `@nodebraid/plugin-session` 依赖。显式分组与封口能力通过同 Activation 生命周期的独立 `historyGroupService`（`begin(): HistoryGroup` 与 `seal(): void`）提供：`begin()` 支持嵌套引用计数，句柄 `close()` 幂等且在 Activation 释放后安全无操作；分组区间 `(startRevision, endRevision]` 与 `seal()` 均锚定到调用时的当前 Kernel revision，保证在 `observeCommits` / `subscribe` 队列化重入提交期间的因果分组与封口边界不漂移；分组打开期间拒绝 `undoCommand`、`redoCommand` 与 `establishHistoryBaselineCommand` 并抛出 `HistoryError('HISTORY_GROUP_ACTIVE')`。显式分组覆盖外层连续提交直到最外层 `close()` 封口，空分组不修改现有栈；`seal()` 显式封口当前 revision 之前的条目以打断后续 `shouldCoalesce` 自动合并链，不拆分已打开的显式分组。

连续合并（显式分组内或 `shouldCoalesce` 返回 `true`）在 History 内部按实体级精确语义折叠为最小净 `GraphChange[]`，节点与边字段沿用 Kernel 精确比较并对不透明 `data` 使用 `Object.is`。若折叠后整体净变化为空，立即弹出该 Entry 以保持 `canUndo` 准确并避免空回放，同时不把后续提交合并进下方已封口的旧 Entry。回放继续通过现有 `transaction.applyChangeSet({ beforeRevision: 0, revision: 1, changes }, direction)` 走单次同步 Kernel Transaction，不改动 Kernel 契约，revision 严格单调递增。Replay 与 Baseline Commit 绝不参与合并；`shouldCoalesce` 或 `now()` 抛出异常或返回非法值时，通过 `nodebraid.plugin.history.coalesce.fault` 上报诊断故障并安全降级为独立 Entry，且在求值期间不提前推进 `observedRevision`，保持 ADR-0015/0016/0085 的单飞、追平与重入语义。
