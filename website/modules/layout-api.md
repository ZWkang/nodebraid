---
title: '@nodebraid/layout-api'
description: Provider-neutral Layout Input、Engine、Proposal、capability 与验证契约。
---

# `@nodebraid/layout-api`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

布局库通常拥有不同的配置、坐标和输出模型。`@nodebraid/layout-api` 定义 NodeBraid 自己的最小语义 seam，让 Dagre、ELK 或第三方 Engine 都围绕同一份不可变 Canvas 投影计算候选 Node 位置，而不获得 Document 写权。

## 何时使用

- 你要实现一个新的 Layout Provider；
- 你要在 Runtime 之外计算尚未提交的 Layout Proposal；
- 你要验证 Provider capability 或不可信 Proposal；
- 你需要共享 full、incremental 与 Fixed Node 请求语义。

一般应用若只想在 Canvas Runtime 中执行布局，会同时使用 `@nodebraid/plugin-layout` 和一个 concrete Provider。

## 提供的能力

- `LayoutInput`：revision、mode、Node/Edge 投影、Fixed Node 标记以及可选 `parentId`、`ports`、边端口引用与 `isSubset` 标记；
- `LayoutEngine<Config>`：稳定 ID、不可变静态 capability、可选算法级 `resolveCapabilities(config)` 与可取消的异步 `compute()`；
- `LayoutProposal`：source revision、完整 Node `positions` 及可选容器自适应 `sizes` 与候选边 `edgeWaypoints`；
- `defineLayoutEngine()`：规范化 capability、取消检查与 Proposal validation；
- `createLayoutInput()`：从 committed Canvas View 创建 NodeBraid-owned immutable input；
- `assertLayoutCapabilities()`：拒绝 Provider 未声明支持的请求；
- `validateLayoutProposal()`：验证 revision、完整 Node coverage、有限坐标与 Fixed Node；
- `LayoutError`：稳定 `layout + code` 错误身份。

`createLayoutInput()` 默认接受普通 Edge 与单端、双端带 `portId` 的 Edge，在未提供 `ports`/`getNodePorts` 时保持扁平 Node 拓扑投影；提供 `nodeIds` 时支持子集局部投影；提供 `ports` 或 `getNodePorts` 时投影四向端口方位／顺序及边端口 ID，并由 `assertLayoutCapabilities()` 统一按 Engine 能力校验 `nested`、`subset` 与 `ports`。

## 依赖与组合

该 package 依赖 `@nodebraid/kernel` 的 identity、geometry 与 Canvas View，以及 `@nodebraid/diagnostics` 的结构化错误契约。它不依赖 Plugin Host、Command Service、PortService、具体 Provider 或 `@nodebraid/core`；不读取 Port Snapshot/generation，也不针对 Port Snapshot 验证边端 Port 存在性或 role（仅在调用方启用端口投影时校验传入 `LayoutInputPort` 的结构合法性）。

Runtime 提交通常由 [`@nodebraid/plugin-layout`](/modules/plugin-layout) 完成；[`@nodebraid/layout-dagre`](/modules/layout-dagre) 和 [`@nodebraid/layout-elk`](/modules/layout-elk) 都实现这套 Engine seam。

## 公共入口

```ts
import {
  assertLayoutCapabilities,
  createLayoutInput,
  defineLayoutEngine,
  LayoutError,
  validateLayoutProposal,
  type LayoutEngine,
  type LayoutInput,
  type LayoutProposal,
} from '@nodebraid/layout-api';
```

这些入口也由 `@nodebraid/core` 重导出。

## 验证与错误语义

共享结构错误只使用五个 code：

| Code                  | 含义                                                                 |
| --------------------- | -------------------------------------------------------------------- |
| `INVALID_REQUEST`     | mode、Fixed Node、子集 `nodeIds` 或端口投影选项无效                  |
| `INVALID_INPUT`       | Canvas 投影缺少 Size 或端口定义无效                                  |
| `UNSUPPORTED_FEATURE` | Provider capability 不覆盖请求（含 `nested`、`subset`、`ports` 等）  |
| `INVALID_PROPOSAL`    | Proposal revision、Node coverage、尺寸、折点、坐标或 Fixed Node 无效 |
| `STALE_PROPOSAL`      | Runtime 提交前发现 Kernel revision 已变化                            |

`STALE_PROPOSAL` 由 Runtime integration 使用，但错误身份归 Layout contract 所有。Provider-specific config error 与底层 failure 保留自己的值，不被强行包装成共享错误。

## 限制与非目标

- Engine 不写 Kernel；
- Proposal 不携带 Provider ID、mode、配置或任意 entity patch；
- 缺少 Size 的 Node 仍被拒绝；
- 不提供 Registry、默认 Provider、cache 或 persistence。

## 验证依据

package tests 覆盖 request projection、capability、proposal validation、错误身份、取消、immutable ownership 与 declaration boundary；Runtime 和两个官方 Provider 进一步通过相同 seam 验证其可组合性。
