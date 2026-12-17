---
status: accepted
---

# 在单一投影权威下组合可扩展 Interaction Tool

`@nodebraid/plugin-interaction` 将交互运行时拆分为核心协调器、内置默认 `'select'` 模式处理器与 Activation-scoped Interaction Tool Host，并通过 `@nodebraid/core` 重导出 `interactionToolService` 及相关契约。该决定修订 ADR-0068、ADR-0074 与 ADR-0088 中暂不引入 Tool Host 的阶段性范围，同时严格守住 ADR-0031、ADR-0058、ADR-0059 与 ADR-0064 的所有权边界：`plugin-interaction` 仍是每个 Renderer Activation 唯一的 `renderer.bindInteractionProjection()` 写入者与唯一的 `renderer.subscribeInput()` 消费者，外部工具插件不得直接持有第二份投影绑定或订阅竞争输入。

首版 Tool Host 聚焦互斥模式切换：`'select'` 保留为内置默认工具，涵盖全部既有选择、框选、拖拽、平移、缩放、连线、改接、删除、快捷键、网格吸附与单次节点放置行为；外部工具以唯一 ID 注册（重复注册或占用 `'select'` 显式抛出 `InteractionError`），通过按激活周期隔离的 `InteractionToolContext` 中介访问投影写入、Pointer Capture、Hit Test、Focus 以及 Kernel、Session、Command、Port 与 Diagnostics 服务。工具切换、`Escape`、Document `reset`（包括 `history.establish-baseline` 及显式 reset 事务）或注册/Activation 释放时，宿主同步撤销旧激活周期、通过单一绑定清空投影、自动释放该工具捕获的全部指针、触发工具取消/失活回调并回退到 `'select'`；任何失活、旧周期或已释放工具的上下文写入与控制调用均显式失败，避免静默覆盖或状态泄漏。

为支持套索选择等自定义瞬态可视化而不引入通用绘图指令（守住 ADR-0031），`@nodebraid/interaction-api` 在 `InteractionProjection` 中新增受控语义变体 `TransientPathOverlayProjection`（`type: 'transient-overlay'`，包含若干带 `kind`、可选 `closed` 与有限世界坐标 `points` 的路径）。`@nodebraid/renderer-svg` 在 `interactionLayer` 中以不可命中的语义分组渲染该投影，并复用既有 DOM 变更日志与重置机制保证校验、回滚与清理的原子性。
