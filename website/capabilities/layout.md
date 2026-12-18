---
title: Layout
description: 将异步布局计算与同步 Document 提交分离，并显式选择 Dagre 或 ELK Provider。
---

# Layout

Layout 能力族把“计算候选位置”和“修改权威 Document”拆成两步。`LayoutEngine` 只接收不可变 `LayoutInput` 并异步返回 `LayoutProposal`；Runtime Command 验证 Proposal 仍来自当前 revision 后，才用一个同步 Transaction 提交全部 Node 位置。

```text
Canvas View
    │ createLayoutInput
    ▼
Layout Input ──▶ Layout Engine ──▶ Layout Proposal
                                      │ validate + stale check
                                      ▼
                              one Kernel Transaction
```

这条边界让取消、并发结果、Provider failure 与 History 行为都可见：Layout 不直接持有 Kernel，也不会为每个 Node 产生一次独立提交。

## 你需要哪些 package

| 角色                      | Package                                              | 何时需要                                                                                                      |
| ------------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Provider-neutral contract | [`@nodebraid/layout-api`](/modules/layout-api)       | 定义 Engine、Input、Proposal、capability，或在 Runtime 外只计算 Proposal                                      |
| Runtime integration       | [`@nodebraid/plugin-layout`](/modules/plugin-layout) | 把一个 Engine 静态绑定到强类型 Command，并将 Proposal 提交到 Kernel                                           |
| Dagre Provider            | [`@nodebraid/layout-dagre`](/modules/layout-dagre)   | 需要确定性的全量或子集分层布局、可选边折点，不需要嵌套复合图、Port-aware、incremental 或 Fixed Node           |
| ELK Provider              | [`@nodebraid/layout-elk`](/modules/layout-elk)       | 需要 ELK `layered`（嵌套复合图、Port-aware、子集、边折点、Worker 卸载）或 `stress`（incremental、Fixed Node） |

`@nodebraid/core` 重导出 provider-neutral API 与 Runtime integration，但不依赖或重导出 Dagre、ELK。应用必须显式选择 concrete Provider。

## Provider 选择

| 能力               | Dagre                                       | ELK                                                                                 |
| ------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------- |
| Full layout        | 支持                                        | 支持                                                                                |
| Subset layout      | 支持（锚定子集原包围盒）                    | 支持（锚定子集原包围盒）                                                            |
| Incremental layout | 不支持                                      | 支持，要求 `stress` algorithm                                                       |
| Fixed Node         | 不支持                                      | 支持，要求 `stress` algorithm                                                       |
| Nested compound    | 不支持                                      | 支持，要求 `layered` algorithm（返回容器自适应 `sizes` 与世界坐标）                 |
| Port-aware layout  | 不支持                                      | 支持，要求 `layered` algorithm（四向方位与顺序映射）                                |
| Edge waypoints     | 支持（`emitWaypoints: true`，默认 `false`） | 支持，要求 `layered` algorithm（`emitWaypoints: true`，默认 `false`）               |
| Web Worker offload | 不支持                                      | 支持（`createElkLayoutEngine({ workerFactory })`，支持 `AbortSignal` 立即终止）     |
| Self-loop input    | 支持                                        | 支持                                                                                |
| 配置重点           | direction、spacing、margin、emitWaypoints   | algorithm、direction、spacing、padding、seed、hierarchy/port/routing、emitWaypoints |

NodeBraid 不指定默认 Provider，也没有动态 Layout Registry。Provider ID 是诊断信息；真正的 Runtime 身份是应用为该 Engine 创建并持有的 Command token。

## 输入边界

Layout 支持全图或局部子集（`nodeIds`），并要求：

- 参与布局的每个 Node 都有明确 Size；
- 嵌套复合图（`parentId`）由 `assertLayoutCapabilities` 按引擎或算法级 `resolveCapabilities(config)` 校验 `nested`；
- Fixed Node ID 存在、不重复且位于当前子集内；
- `incremental` 对布局输入提供当前位置软约束；
- Fixed Node 是必须保持绝对 World Position 的硬约束。

不满足这些条件时会在进入 Provider 前失败，不会猜测尺寸。

默认情况下，普通 Edge、单端或双端带 `portId` 的 Edge 按 Node 拓扑布局，不要求安装 Port Plugin。需要 Port-aware 布局时，应用可通过 `createLayoutInput` 的 `ports` / `getNodePorts` 或 `createLayoutPlugin` 的可选 `getNodePorts` / `getPortService` 桥接并显式传入 `portAware: true`，由支持 `ports` 能力的引擎（如 ELK `layered`）使用四向方位与顺序约束；Renderer 仍拥有最终 Port Geometry 权威。

## 提交与并发

有效 Proposal 必须带回捕获的 source revision，并为每个输入 Node 提供且只提供一个有限坐标，同时可按需附带复合容器自适应 `sizes` 与候选边 `edgeWaypoints`。`@nodebraid/plugin-layout` 支持 `'first-commit-wins'`（默认）与 `'cancel-previous'`（自动中止前一个在途计算）两种并发策略；在提交前再次读取当前 Kernel revision，如 Document 已变化则以 `STALE_PROPOSAL` 失败。

Layout Command 在单次同步 Transaction 中仅替换实际变化的 Node position、容器 `size` 与 `edgeWaypoints`（省略 `edgeWaypoints` 时保留 `full` 模式清理手工折点的行为，子集布局仅触碰子集内实体）；其余 Node 字段、Edge、Endpoint、`portId` 和领域 data 保留。它不写 Session，Selection 与 Viewport 保持不变，也不自动 Fit View。一次净变化产生一个 Canvas Commit、一个 Change Set 和一个 History Entry，可单步 Undo/Redo；零净变化时返回 `null`，不推进 revision 或历史。

## 当前不包含

- preview、animation 或交互拖拽策略；
- cache 或 persistence；
- 动态 Provider Registry 或默认 Provider。

## 验证依据

当前实现通过 provider-neutral contract 测试、Proposal/Request validation 测试、Runtime stale/cancellation/commit 测试，以及 Dagre 与 ELK 的真实端到端组合测试验证。两种 Provider 均通过同一 `LayoutEngine` seam 进入真实 Plugin Host、Kernel、Command、History 与 Session，验证不安装 Port Plugin 时的端口保持、单步 Undo/Redo、无净变化和 Session 状态保持。
