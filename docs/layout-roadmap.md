# NodeBraid Layout 范围记录

> 状态：首版、带 Port 图的 Node 拓扑布局、Basic SVG 手动布局与嵌套复合图／子集／Port-aware／折点／Worker 卸载扩展（ADR-0118）已实现
>
> 更新：2026-12-18
>
> 本文记录当前能力边界，不是详细接口手册。首版四个 Layout 包、Node 拓扑兼容以及 [#259](https://github.com/ZWkang/nodebraid/issues/259) / [ADR-0118](./adr/0118-extend-layout-for-nesting-subsets-ports-waypoints-and-workers.md) 扩展均已实现；“后续单独设计与实现”中的能力仍未实现。

## 已实现设计范围

当前实现保持以下边界：

- 支持整张 Canvas View 或选定非空 Node 子集（`nodeIds`）参与一次布局计算；子集布局仅投影子集内节点、内部父子关系与两端均在子集内的连线，子集外节点与外部连线保持不变。
- Layout Engine 只返回候选 Layout Proposal（节点位置，以及可选复合容器自适应 `sizes` 与候选边 `edgeWaypoints`），不直接修改 Kernel。
- Layout Input 是从已提交 Canvas View 生成的 Provider-neutral 规范化投影。
- Node 缺少 Size 时整体失败，不猜测默认尺寸。
- Layout Engine 使用统一异步接口并接收 `AbortSignal`。
- Layout Proposal 精确覆盖输入 Node，并绑定计算时的 Kernel revision；提交时 revision 不同则整体失败。
- 增量布局仍重新计算整张图，并把非固定 Node 的现有位置作为减少移动的软约束。
- 固定 Node 的原有绝对世界坐标是硬约束；它仍参与计算，且 Proposal 必须返回相同坐标。
- 未显式启用端口投影时，Edge 只投影 ID 与两端 Node ID，不投影 `type`、`portId` 或不透明 `data`；普通 Edge 与单端、双端带 Port 的 Edge 可以混用，平行 Edge 保留独立身份。开启端口投影（`ports` / `getNodePorts` 或 `portAware: true`）时，投影四向端口方位／顺序与边端口 ID。
- `createLayoutInput` 规范投影 `parentId` 而不再硬拒嵌套，交由 `assertLayoutCapabilities` 按引擎或算法级 `resolveCapabilities(config)` 校验 `nested`、`subset` 与 `ports`；不支持嵌套的引擎（如 Dagre 与 ELK `stress`）仍显式以 `UNSUPPORTED_FEATURE` 失败，不扁平化嵌套图。Port Geometry 仍由 Renderer 拥有最终权威。
- Layout Input 保留自环；不支持自环的 Provider 必须显式失败，不得静默删除。
- Layout Request 显式区分 full 与 incremental 模式；每个 Node 投影 `id`、`size`、`position` 与本次请求的 fixed 约束。
- Proposal 直接表达 Kernel Node 的绝对世界坐标，不引用 Viewport，Runtime 不自动居中。
- Kernel Node position 是 Node 边界左上角的绝对世界坐标；Provider Adapter 必须在进入 Proposal 前将自身坐标语义归一化到该锚点。
- Proposal 位置的数组顺序没有语义，Node ID 是唯一对应依据；实现可以按 ID 规范排序。
- 首版不建立 LayoutService Registry，也不设默认 Provider；每个 Provider 通过独立 typed Command 提供 Runtime 能力。
- full/incremental 模式与 Fixed Node 属于共享 Layout Request 约束；方向、间距和算法选项由各 Provider 定义强类型配置。
- Layout 层只为结构性失败定义稳定 LayoutError；Provider 的其他错误和 `AbortSignal` 取消原因保持原值。
- Provider 的稳定字符串 ID 只用于诊断；精确 Command token 是 Runtime 注册身份，同名 Command 由现有 Command Service 显式拒绝。
- Provider Command 的调用方提供 `mode`、`fixedNodeIds`、可选子集 `nodeIds`、可选 `portAware` 与 Provider 配置；handler 在开始执行时读取当前 Canvas View 并捕获起点 revision。
- Provider Command 计算并直接提交，返回 `CanvasCommit | null`；不向调用方返回未提交 Proposal。
- 一份 Proposal 在一次同步 Transaction 中原子替换实际变化的 Node 位置、容器自适应 `size` 与 `edgeWaypoints`（省略 `edgeWaypoints` 时保留 `full` 模式清理手工折点行为），产生一个 Change Set 和一个 History Entry；`commandId` 使用 Provider Command 的诊断 ID。
- 所有 Provider 都支持 full 布局；ELK `layered` 支持嵌套复合图、子集、Port-aware 与边折点，ELK `stress` 支持 incremental、Fixed Node 与子集，Dagre 支持 full、子集与可选边折点。Provider 明确声明能力，不支持的请求在计算前失败。
- Layout Engine 以不可变 capability 与可选 `resolveCapabilities(config)` 显式声明 `incremental`、`fixedNodes`、`selfLoops`、`nested`、`subset`、`ports` 与 `edgeRouting` 支持；full 是所有 Provider 的必备契约。
- 共享投影层验证 Layout Request、Fixed Node ID、子集范围、Size 与端口投影；`assertLayoutCapabilities` 校验能力；Provider 验证配置及算法约束；Runtime 验证 Proposal 和提交时 revision。
- Layout Command 在输入投影前、Provider 调用前、Provider 返回后及 Transaction 前检查取消；同步 Transaction 开始后不可取消或倒销。
- 空图与全部 Node 固定的图仍调用 Provider 并要求完整 Proposal，不绕过配置、capability 或 Provider 契约验证；最终可产生 `null` Commit。
- `@nodebraid/plugin-layout` 是静态绑定一个 Layout Engine 与一个 typed Command 的 Runtime 集成工厂，不提供 LayoutService；Provider 包仍保持 Runtime-free。
- Layout Commit 使用 `origin: 'layout'`，并用 Provider Command 诊断 ID 区分具体算法。
- LayoutError 只稳定 `INVALID_REQUEST`、`INVALID_INPUT`、`UNSUPPORTED_FEATURE`、`INVALID_PROPOSAL` 与 `STALE_PROPOSAL` 五种 code；details 不复制完整图、Provider 配置或不透明 `data`。
- 并发 Layout Command 默认按 `first-commit-wins` 提交，不让后返回结果覆盖新 revision；同时支持可选 `concurrency: 'cancel-previous'`，在新请求通过校验进入计算时自动中止同一 Activation 内的前一个在途任务。
- Provider Command 要求调用方显式传入类型化配置对象，允许 `{}`；Provider 将公开、确定的默认值解析为完整且冻结的 effective config。
- Layout Engine 仍保持无常驻服务生命周期；单次 Web Worker 计算在完成、出错或 `AbortSignal` 触发时自动终止 Worker，Command 注销负责取消并等待在途计算。
- 除自环 capability 外，所有 full Provider 必须支持空图、单 Node、断连分量、平行 Edge 和有向环。
- Layout Proposal 包含起点 revision、完整 Node `positions` 及可选容器 `sizes` 与候选边 `edgeWaypoints`，不复制 Provider ID、mode、effective config 或 capability。
- NodeBraid 复制并冻结 Layout Input、Capability 与验证后的 Proposal；Provider 负责冻结自己定义的 effective config。
- 同一 Provider 版本对相同规范化输入和 effective config 必须产生确定坐标；需要随机时必须使用显式 seed。
- Layout 接受 Kernel 合法的显式零宽或零高；它与缺少 Size 是不同语义。
- `@nodebraid/layout-api` 只依赖 `@nodebraid/diagnostics` 的结构化错误契约与 `@nodebraid/kernel` 的 ID 与几何类型；Provider 只依赖 `layout-api`；`plugin-layout` 依赖 layout API、Kernel Plugin、Command Plugin 与 Plugin Host seam，内部包不依赖 `@nodebraid/core`。

## 首版包边界

首版设计包含四个发布包：

- `@nodebraid/layout-api`：公开 Layout Input、Layout Proposal、Layout Engine、capability、共享验证与结构错误。
- `@nodebraid/plugin-layout`：将一个 Engine 与一个 typed Command 静态绑定到 Runtime 提交链路。
- `@nodebraid/layout-dagre`：Dagre Layout Provider 与其类型化配置。
- `@nodebraid/layout-elk`：ELK Layout Provider 与其类型化配置。

Dagre 与 ELK 都必须真实验证 `layout-api` seam，两者都支持 full，且至少一个真正支持 incremental 与 Fixed Node。

`@nodebraid/core` 重导出 `layout-api` 与 `plugin-layout` 的通用能力，但不依赖或重导出 Dagre、ELK。高级消费者可以直接调用低层 Layout Engine 获得未提交 Proposal；官方 Runtime 写入路径仍是 `plugin-layout` Provider Command。

## 带 Port 图的 Node 拓扑兼容

[已确认规格 #37](https://github.com/ZWkang/nodebraid/issues/37) 的 [headless 切片 #41](https://github.com/ZWkang/nodebraid/issues/41) 取消了首版对 Endpoint `portId` 的拒绝。默认不启用 `portAware` 时，Dagre 与 ELK 使用同一 Node 拓扑投影；只改变 Port ID 不改变候选位置。Layout API 不依赖 PortService、Port Snapshot 或 Contribution generation，也不针对 Port Snapshot 验证边端 Port 存在性或 role；现有 Port、Interaction 与 Renderer 的验证责任保持（启用端口投影时的结构扩展见下文 #259 / ADR-0118）。

默认未返回容器 `sizes` 或 `edgeWaypoints` 时，Runtime 只替换实际变化的 Node position（并在 `full` 模式下清理手工折点），保留其他 Node 字段、Edge、Endpoint、`portId` 和领域 data；当 `LayoutProposal` 提供 `sizes` / `edgeWaypoints` 时，则在同一原子事务中一并提交。布局不写 Session，不修改 Selection 或 Viewport，也不自动 Fit View；净变化对应一次 Commit、一次 History Entry 和单步 Undo/Redo，无净变化返回 `null`，不推进 revision 或历史。包括 Endpoint `portId` 修改在内的 Document revision 变化仍使旧 Proposal 整体 stale；只有 Contribution generation 变化不构成 Layout 失败条件。Layout 成功不额外承诺某个 Renderer 能绘制该图。

Basic SVG 通过 [#42](https://github.com/ZWkang/nodebraid/issues/42) 接入单个手动“自动布局”（Auto layout）按钮。应用定义自己的 typed Command，显式安装 Dagre Layout Plugin 并在 Runtime Factory 就绪前等待其 active；按钮通过现有 CommandService 以 `full`、`LR` 和空 Fixed Node 集合布局整张 Canvas，其他参数沿用公开默认值。框架同时支持 Dagre 与 ELK，示例只选择 Dagre，不增加默认 Provider 或算法、方向选择器。

页面初始化及拖动、连线、复制粘贴等普通编辑不自动触发布局。按钮保持 Selection 和 Viewport，不自动 Fit View；沿用现有 Command 错误卡片，不增加专门 busy 状态、重复点击禁用、排队、去重、全局锁、自动取消或重试。真实 Chromium 场景验证布局后 Node 与 Port 同步移动、原连接保持、布局单步 Undo/Redo，以及随后从移动后的 Port 新建连线；中英文示例指引配有真实 UI 截图。

## 嵌套复合图、子集、Port-aware、折点与 Worker 扩展（#259 / ADR-0118）

在保持既有扁平图与调用方 100% 向后兼容的前提下，[#259](https://github.com/ZWkang/nodebraid/issues/259) 与 [ADR-0118](./adr/0118-extend-layout-for-nesting-subsets-ports-waypoints-and-workers.md) 落地了以下演进：

- **嵌套复合图布局**：`createLayoutInput` 放开首版 `UNSUPPORTED_NESTING` 硬拒，规范投影 `parentId` 并交由 `assertLayoutCapabilities` 校验 `nested`；`@nodebraid/layout-elk` 的 `layered` 算法支持多层嵌套、父容器内边距与自适应包围盒 `sizes`，并转换回世界坐标。
- **局部子集布局**：`LayoutInputOptions` 与 `LayoutCommandInput` 新增可选 `nodeIds`，保留子集内父子关系与内部连线；Dagre 与 ELK 锚定子集原包围盒左上角，未选中节点与外部连线保持不变。
- **Port-aware 布局**：`LayoutInputOptions` 支持 `ports` / `getNodePorts`，`@nodebraid/plugin-layout` 提供可选 `getNodePorts` / `getPortService` 桥接与 `portAware` 开关（不要求安装 `@nodebraid/plugin-port`）；ELK `layered` 映射四向方位与顺序约束。
- **算法边折点与单事务提交**：`LayoutProposal` 新增可选 `sizes` 与 `edgeWaypoints`；Dagre 与 ELK `layered` 通过可选 `emitWaypoints`（默认 `false`）输出中间折点；`@nodebraid/plugin-layout` 在同一次原子 Transaction 中提交节点位置、容器尺寸与边折点，支持单步 Undo/Redo 与零净变化返回 `null`。
- **精确算法能力声明与 Worker 卸载／并发取消**：`LayoutEngine` 新增可选 `resolveCapabilities(config)`；ELK 新增 `createElkLayoutEngine({ workerFactory, elkFactory })` 支持 Web Worker 卸载、`AbortSignal` 立即终止过期 Worker 与初始化失败后重试；`@nodebraid/plugin-layout` 支持 `concurrency: 'first-commit-wins' | 'cancel-previous'`。

## 后续单独设计与实现

以下能力本次只保留路线记录，尚未实现：

- Layout Proposal 预览与人工接受、拒绝流程。
- Layout Input 或 Proposal 缓存。
- Layout Proposal、Provider 选择或计算中间状态的持久化。
- 动态 Layout Provider Registry、运行时 Provider 查询与默认 Provider 选择。
- Provider 选择 UI 与 Provider 配置持久化。
- stale Proposal 的自动重算、重试或重基。

## 设计结论

本次 design tree 的 frontier 已全部确认，当前没有未访问或默认接受的 Layout 设计分支。首版、Node 拓扑兼容以及 [#259](https://github.com/ZWkang/nodebraid/issues/259) / [ADR-0118](./adr/0118-extend-layout-for-nesting-subsets-ports-waypoints-and-workers.md) 扩展均已按 TDD 完成，Dagre 与 ELK 均使用真实依赖；ELK `layered` 提供嵌套复合图、子集、Port-aware 与边折点，ELK `stress` 提供 incremental、Fixed Node 与子集，ELK 同时支持通过 `createElkLayoutEngine({ workerFactory })` 进行 Web Worker 卸载，其他未证明的算法组合显式失败。
