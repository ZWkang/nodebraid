---
title: '@nodebraid/plugin-history'
description: 从 Kernel Commit 建立 Activation-scoped Document History，并通过 Command 执行 Undo/Redo。
---

# `@nodebraid/plugin-history`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

Kernel 已能原子提交和反向应用 Change Set，但它不决定哪些变化进入 History、Redo 何时失效，也不提供 UI 可读取的 Undo/Redo 可用性。`@nodebraid/plugin-history` 在 Runtime 层观察 Canvas Commit，为当前 Activation 建立 History Entry，并通过现有 Command Service 执行 Replay。

History 不复制 Document，也不恢复旧 revision。Undo 和 Redo 都是新的 Kernel Transaction，因此 revision 继续单调递增，所有 Kernel 校验与 Commit observer 仍然生效。

## 何时使用

- 你要为 Document Node/Edge 变化提供标准 Undo/Redo；
- 你希望直接 Transaction 与 Command-originated Transaction 采用相同记录规则；
- UI adapter 需要订阅稳定的 `{ canUndo, canRedo, undoCount, redoCount, isDirty }`；
- 你需要在重入 Commit、并发 Replay 或 Required Service 变化时保持明确结果。

如果你要撤销 Selection、Viewport、Renderer 状态、外部网络请求或协作式 CRDT 操作，当前模块不适用。

## 提供的能力

- `historyPlugin`：观察 Kernel Commit，为每次 Activation 拥有独立 undo/redo entries，并支持可选 `HistoryConfig`（`maxEntries`、`maxChanges`、`changeWeight`、`shouldCoalesce`、`shouldRecord` 与可注入时钟 `now`）；
- `historyService`：提供稳定 `HistorySnapshot` 与 future-change subscription；
- `historyGroupService`：提供与当前 Activation 绑定的显式分组（`begin(options?): HistoryGroup`，含可选 `mergeRevision` 续接合并）与自动合并封口（`seal()`）；
- `historySavepointService`：提供与当前 Activation 绑定的保存点标记（`markSaved(): void`），维护 `HistorySnapshot.isDirty`；
- `undoCommand` / `redoCommand`：输入为 `void`、输出为实际 Replay `CanvasCommit`；
- 新 Recordable Commit 自动清空 redo；被 `shouldRecord` 过滤的提交跳过撤销栈且不清空 redo；
- Replay 与 Baseline Commit 不增生新的 History Entry，也不参与过滤或合并；
- 单飞 Replay 与 Kernel catch-up 防护；
- `HistoryError` 与 subscriber / coalesce / record-filter fault diagnostics。

History Entry 只保存源 Commit 的 Change Set。默认情况下所有非 Replay、非 Baseline Commit 都会被记录；应用可通过 `HistoryConfig.shouldRecord(commit)` 显式过滤特定 `origin` 或提交（例如远端同步）。

## 依赖与组合

`historyPlugin` 静态要求 [`KernelService`](/modules/plugin-kernel) 与 [`CommandService`](/modules/plugin-command)，并提供 `HistoryService`、`HistoryGroupService` 与 `HistorySavepointService`。典型 Canvas Runtime 显式安装三个 Provider：

```ts
import { commandPlugin } from '@nodebraid/plugin-command';
import { historyPlugin } from '@nodebraid/plugin-history';
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { createPluginHost } from '@nodebraid/runtime-cordis';

const host = createPluginHost();
const installations = [host.install(kernelPlugin), host.install(commandPlugin), host.install(historyPlugin)];

await Promise.all(installations.map((installation) => installation.whenActive()));

try {
  // Consumer Plugin 通过 Required Services 读取 Snapshot，并执行 undoCommand / redoCommand。
} finally {
  await host.dispose();
}
```

History Installation 在 Kernel 或 Command Service 缺失时保持 pending。它不会偷偷创建缺失依赖，也没有默认 Canvas Composition。

## 公共入口

```ts
import {
  establishHistoryBaselineCommand,
  historyDiagnosticEvents,
  historyGroupService,
  historyPlugin,
  historySavepointService,
  historyService,
  redoCommand,
  undoCommand,
  HistoryError,
  type HistoryCoalesceContext,
  type HistoryConfig,
  type HistoryErrorCode,
  type HistoryGroup,
  type HistoryGroupOptions,
  type HistoryGroupService,
  type HistorySavepointService,
  type HistoryService,
  type HistorySnapshot,
} from '@nodebraid/plugin-history';
```

这些入口也由 `@nodebraid/core` 重导出。

## 生命周期与错误语义

Activation 建立时，History 读取一次当前 Kernel revision 作为 Baseline；Baseline 以前的 Commit 不会被猜测或补录。公开 Snapshot 只在 History 已观察到 Kernel 当前 revision 时替换并通知，因此 subscriber 不会看到已知过期的 Undo/Redo 可用性。

Replay 只在 History 已追平 Kernel 且没有其他 Replay 或 Baseline 操作时开始。请求不会排队：延后执行可能作用于另一个栈顶，模块选择显式失败。调用方 signal 在 Transaction 前检查；一旦 Replay 已真实提交，晚到取消不会伪造失败或补偿已经发生的 Commit。

失去 Kernel 或 Command Service 会立即结束当前 Activation：旧 Service 失效、Command 被注销、Kernel observer 与 subscriber 被释放、Entry 引用被清空。依赖恢复后，新 Activation 从当时 Kernel revision 建立全新空 Baseline，不继承旧栈。`host.dispose()` 会等待 Command registration 与其他 Owned Resource 清理完成。

| Code                    | 触发条件                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `UNDO_EMPTY`            | 当前没有可撤销 History Entry                                                                                                |
| `REDO_EMPTY`            | 当前没有可重做 History Entry                                                                                                |
| `HISTORY_BUSY`          | 另一个 Replay 或 Baseline 尚未完成                                                                                          |
| `HISTORY_NOT_CAUGHT_UP` | History 尚未观察到 Kernel 当前 revision                                                                                     |
| `HISTORY_GROUP_ACTIVE`  | 显式 History Group 仍处于打开状态时调用 Undo、Redo 或 Rebuild Baseline                                                      |
| `INVALID_CONFIG`        | `HistoryConfig` 包含未知字段或非法 `maxEntries` / `maxChanges` / `changeWeight` / `shouldCoalesce` / `shouldRecord` / `now` |
| `CONTRACT_VIOLATION`    | Kernel 违反连续 revision 或 Replay Commit 契约                                                                              |
| `SERVICE_DISPOSED`      | 旧 History / History Group / History Savepoint Service 所属 Activation 已结束                                               |

Kernel replay error 保持原始身份，不会被包装为 History 成功。subscriber 抛错通过 `nodebraid.plugin.history.subscriber.fault` 进入 Host-scoped diagnostics，不阻断后续 subscriber，也不改变 Snapshot；`shouldCoalesce` 或 `now()` 抛错或返回非法值时通过 `nodebraid.plugin.history.coalesce.fault` 上报，并安全降级为记录独立 Entry；`shouldRecord` 抛错或返回非布尔值时通过 `nodebraid.plugin.history.record-filter.fault` 上报，并安全默认按 `true` 记录。

## 栈深度上限、提交过滤、显式分组与保存点

`historyPlugin` 接受可选的 `HistoryConfig`（无参 `host.install(historyPlugin)` 保持兼容）：

- `maxChanges?: number` 为正安全整数，与 `maxEntries` 同时生效。默认每个节点或边的净变化计 1。每次记录（含分组中途和自动合并）按折叠结果重算，按 FIFO 淘汰至满足两项限制。最新条目始终完整保留，即使单条超限。后续折叠可减少权重，净零会移除该条目，已淘汰的条目不会恢复。撤销和重做沿用原权重。
- `changeWeight?: (change: GraphChange) => number` 仅在配置 `maxChanges` 时调用。使用同步纯函数根据变化前后的值返回正安全整数。折叠后可能重新遍历该条目的净变化，直到首次超限。异常或非法结果通过 `historyDiagnosticEvents.changeWeightFault` 上报，该项计 1。History 不遍历不透明 data 估算大小。
- `maxEntries?: number`：有限正安全整数（`>= 1`），撤销栈超出上限时按 FIFO 从栈底淘汰最早 Entry；
- `shouldCoalesce?: (context: HistoryCoalesceContext) => boolean` 与可注入时钟 `now?: () => number`：决定显式分组之外的连续 Recordable Commit 是否折叠到栈顶 Entry；
- `shouldRecord?: (commit: CanvasCommit) => boolean`：过滤非 Replay、非 Baseline 的提交；返回 `false` 时跳过入栈且不清空重做栈，并推进 `observedRevision`。

显式分组、封口与保存点通过同 Activation 生命周期的独立服务提供，以保持 `HistoryService` 只读且不依赖 Session：

- `historyGroupService`：
  - `begin(options?: HistoryGroupOptions): HistoryGroup`：开启可嵌套的引用计数分组，复用 `@nodebraid/kernel` 的 `canvasNodesEqual` / `canvasEdgesEqual`（不透明 `data` 使用 `Object.is`）折叠最小净 `GraphChange[]`；传入 `options.mergeRevision` 时，若当前未封口栈顶条目恰好终止于该 revision 且无插入提交，则将本次提交原地续接折叠并在 `close()` 后保持可续接状态（无须跨空闲时间持有打开分组，不阻塞即时 Undo/Redo 也不吸收外部提交）；空分组不入栈，净变化为空的折叠条目立即弹出；`close()` 幂等且在 Activation 释放后安全无操作；
  - `seal(): void`：显式封口当前栈顶条目，打断后续 `shouldCoalesce` 自动合并链，不拆分已打开的显式分组。
- `historySavepointService`：
  - `markSaved(): void`：将当前已观察状态标为干净保存点（`isDirty: false`）并封口当前栈顶条目；撤销或重做回到保存点时恢复 `isDirty: false`，分叉写入、分组内原地折叠保存点条目或 FIFO 淘汰越过保存点后保持 `isDirty: true`，直到再次调用 `markSaved()` 或成功执行 `establishHistoryBaselineCommand`。

## 限制与非目标

- `HistoryService` 不公开内部 History Entry 列表、标签、时间戳或跳转接口；
- 不支持选择性撤销、分支时间线（branching timeline）或旧 revision 回退；
- 不持久化、序列化、水合或跨 Activation 迁移 History；
- 不处理协作式 Undo、CRDT 或远端 Commit authority；
- 不记录 net-zero 或失败 Transaction，因为它们没有 Canvas Commit；
- 不撤销 Session、Selection、Viewport、Renderer 或外部副作用。

## 验证依据

package tests 通过真实 Plugin Host、Kernel Plugin 与 Command Plugin 验证非零 Baseline、首个 Recordable Commit、Undo/Redo 返回值、revision metadata、Redo 分支失效、空栈错误、Snapshot identity、subscriber fault、observer 重入、catch-up publication、单飞 Replay、取消、已提交 Replay 的收口、Kernel/Command Provider 消失与全新 Activation。类型测试锁定只读 Snapshot、窄 Service surface 与 `void -> CanvasCommit` Command 类型。

## 显式重建 History Baseline

`establishHistoryBaselineCommand` 接受同步 `(transaction: TransactionContext) => void`，返回 `CanvasCommit | null`。
它在同一次成功 Transaction 的边界清空旧 Undo/Redo 并将保存点重置为干净态（`isDirty: false`），自身 Baseline Commit 不入栈；后继普通 Commit 继续记录。
失败不改变旧图或旧历史，净零事务也清空旧历史并重置保存点。此操作与 Undo/Redo 共用 busy/caught-up、取消与释放语义；
不能传异步 callback，基线识别依据真实 Commit identity 而非可伪造的 `origin` 标记。完整文件恢复用法见 [Document](/modules/document)。
