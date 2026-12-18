---
status: accepted
---

# 通过专用 Capability 解析图级校验

图级业务校验与 Kernel 结构不变量、连线前即时 `ConnectionRule`（ADR-0090）职责分离：Kernel 保证同步事务内的基础图一致性，`ConnectionRule` 阻止非法连线提交，而业务图级校验作为按需安装的独立 Capability 在 Document 提交之后同步感知变化并持续产出只读诊断快照，不进入 `preset-basic`，也不依赖 Renderer、Session、Interaction 或 DOM。

值契约（`@nodebraid/validation-api`，仅依赖 `@nodebraid/kernel`）与 Runtime Plugin（`@nodebraid/plugin-validation`，静态依赖 `kernelService` 与 `portService`）沿用 Port Capability（ADR-0081）的 Activation-scoped 贡献模式。领域 Plugin 通过 `validationService.register` 或 `createValidationRulePlugin` 注册同步、具名且按 `node` / `edge` / `graph` 三种作用域声明的规则：

- `scope: 'node'` 仅接收当前 Node 与该 Node 的已解析 Port，按 `(ruleId, nodeId)` 缓存，在 Document 提交时仅增量重算受 `ChangeSet` 影响的 Node，在 `portGeneration` 变化时全量重算。
- `scope: 'edge'` 仅接收当前 Edge 及其起止 Node 与 Port，按 `(ruleId, edgeId)` 缓存，在 Document 提交时仅增量重算受影响 Edge 与受影响 Node 的关联边，在 `portGeneration` 变化时全量重算。
- `scope: 'graph'` 接收完整 `CanvasView` 与对齐的 `PortSnapshot`，在 Document 提交或 Port 变化时重算，并可发出 graph、node（含可选 `portId`）或 edge 目标的问题。

`ValidationSnapshot` 绑定 `documentRevision`、`portGeneration` 与 `ruleGeneration`，深度冻结、按确定性顺序规范排序并保持引用稳定以适配 `useSyncExternalStore`。规则必须同步执行；抛错、返回 thenable、越界目标或畸形结果均按单条规则隔离，通过 `context.diagnostics.reportFault` 上报并记入 `failedRuleIds`，使 `valid` 为 `false`，但不阻塞 Kernel 提交，也不影响其他健康规则的诊断结果。
