---
title: '@nodebraid/layout-elk'
description: 基于 ELK 的 full Layout Provider，并通过 Stress 支持 incremental 与 Fixed Node。
---

# `@nodebraid/layout-elk`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

`@nodebraid/layout-elk` 将 ELK 适配到 NodeBraid `LayoutEngine` seam。它既能执行 Layered full layout，也能使用 Stress algorithm 处理 incremental stability 和 Fixed Node，并把 ELK component-local 结果恢复为 NodeBraid absolute World Position。

## 何时使用

- 你需要 ELK Layered full layout；
- 你需要 incremental layout；
- 你需要一个或多个 Node 保持绝对位置；
- 你希望通过 deterministic random seed 固定同版本、同输入和同配置的结果。

如果只需要更轻量的确定性 full layout，不需要 incremental 或 Fixed Node，可以选择 [`@nodebraid/layout-dagre`](/modules/layout-dagre)。

## 提供的能力

`elkLayoutEngine` 与 `createElkLayoutEngine()` 通过 `resolveCapabilities(config)` 精确声明算法能力：

```ts
// algorithm: 'layered'（默认）
{ incremental: false, fixedNodes: false, selfLoops: true, nested: true, subset: true, ports: true, edgeRouting: true }
// algorithm: 'stress'
{ incremental: true, fixedNodes: true, selfLoops: true, nested: false, subset: true, ports: false, edgeRouting: false }
```

配置支持：

- `algorithm`: `layered` 或 `stress`；
- `direction`: `UP`、`DOWN`、`LEFT` 或 `RIGHT`；
- `nodeSpacing`；
- `layerSpacing`；
- `padding`；
- `randomSeed`：接受 safe integer；省略或设为 `0` 时使用固定默认种子 `1`，非零有符号 32 位整数（`[-2147483648, 2147483647]`）保持原值，超出有符号 32 位范围的 safe integer 会确定性折叠为非零有符号 32 位整数；
- `hierarchyHandling`、`portConstraints`、`edgeRouting`、`containerPadding` 与 `emitWaypoints`（默认 `false`）。

`incremental` mode 与 Fixed Node 要求 `stress`；嵌套复合图、Port-aware 约束与 `emitWaypoints` 要求 `layered`，不匹配时在调用 ELK 前以 `UNSUPPORTED_FEATURE` 明确失败。

## 依赖与组合

该 package 只依赖 `@nodebraid/layout-api` 与 `elkjs`，不依赖 Plugin Host、Kernel Runtime、Command Service 或 `@nodebraid/core`。

直接使用 Engine 可计算未提交 Proposal；在 Canvas Runtime 中，通过 [`@nodebraid/plugin-layout`](/modules/plugin-layout) 将 `elkLayoutEngine` 绑定到强类型 Command。

## 公共入口

```ts
import {
  createElkLayoutEngine,
  elkLayoutEngine,
  type ElkLayoutAlgorithm,
  type ElkLayoutConfig,
  type ElkLayoutDirection,
  type ElkLayoutEngineOptions,
} from '@nodebraid/layout-elk';
```

`@nodebraid/core` 不重导出该 Provider，选择 ELK 的应用显式承担其依赖。

## Fixed Node 与坐标语义

ELK 可能分别平移断连分量。adapter 为每个连接分量计算回到 NodeBraid World Space 的 translation：

- 有 Fixed Node 时，所有 Fixed Node 必须证明同一个 translation，且最终位置完全不变；
- incremental 且没有 Fixed Node 时，使用分量平均 translation 保持整体接近原位置；
- 全图 full layout 且没有 Fixed Node 时，不额外平移结果；子集布局（`isSubset: true`）且无 Fixed Node 时，锚定到子集原包围盒左上角。

如果同一分量的 Fixed Node 无法由一个 translation 同时保持，Proposal 以 `INVALID_PROPOSAL` 失败。

## 生命周期与错误语义

Engine 在加载 ELK、调用布局和返回 Proposal 的异步边界检查取消。algorithm/direction/spacing/padding/seed 配置由 Provider 验证；共享请求与 Proposal 仍由 `@nodebraid/layout-api` 验证。

默认 `elkLayoutEngine` 使用 ELK bundled 实现并包含 Bun loader 兼容路径，初始化失败后会清理缓存允许重试。`createElkLayoutEngine({ workerFactory, elkFactory })` 支持通过 Web Worker 卸载计算并在 `AbortSignal` 中止时安全终止过期 Worker，也支持自定义 ELK 实例工厂。

## 限制与非目标

- `incremental` 与 Fixed Node 不适用于 `layered`；嵌套复合图、Port-aware 约束与 `emitWaypoints` 不适用于 `stress`；
- 不提供 Runtime Plugin、预定义 Command 或默认配置 Registry；
- 不提交 Kernel；
- 不包含 cache、preview 或 persistence。

## 验证依据

Provider tests 覆盖 Layered 与 Stress、方向和配置、empty/zero-size/disconnected/cyclic/self-loop graph、incremental translation、Fixed Node、一致性 rejection、取消和错误值；仓库级组合测试通过真实 Runtime Command 验证 Fixed Node 提交结果。
