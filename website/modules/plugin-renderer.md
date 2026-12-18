---
title: '@nodebraid/plugin-renderer'
description: 将 Renderer Factory 接入 Kernel 与 Session，并只向 Interaction 暴露窄 Runtime Service。
---

# `@nodebraid/plugin-renderer`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

Renderer Provider 不应了解 Plugin Host，也不应自行订阅 Kernel、协调 Session 或管理 Runtime cleanup。`@nodebraid/plugin-renderer` 是这两层之间的深 adapter：它为每次 Activation 创建一份 Renderer Instance，建立初始状态，串行协调更新，并把 Interaction 真正需要的能力收口成 `RendererService`。

Document/Session 投影方法和 dispose authority 保持私有。Interaction 只能通过一份排他的 `InteractionProjectionBinding` 更新瞬态语义 Projection。

## 何时使用

- 你已经有一个满足 `RendererFactory<Config>` 的 concrete Provider；
- 你要让 Renderer 跟随 Kernel Commit 与 Session Snapshot；
- Interaction Plugin 需要订阅输入、Hit Test、Pointer Capture、Focus 或发布瞬态 Projection；
- 你需要让 Renderer、订阅与 Target 资源随 Canvas Runtime Activation 清理。

当前官方 concrete Provider 是 [`@nodebraid/renderer-svg`](/modules/renderer-svg) 与 [`@nodebraid/renderer-canvas2d`](/modules/renderer-canvas2d)；本模块自身仍只负责 Runtime integration，不绘制可见画布。

## 提供的能力

- `createRendererPlugin(factory)`：把一个显式选择的 Factory 绑定为 Runtime Plugin；
- `rendererService`：Interaction Plugin 的强类型 Required Service token；
- `RendererService`：暴露一份排他的 Interaction Projection Binding，多贡献者运行态装饰接口 `registerDecorationLayer(layerId?)` / `getDecorationSnapshot()` / `subscribeDecorations(listener)`，只读 `getProjectionSnapshot()` / `subscribeProjection()` / `resolveOverlayGeometry()`，以及 Input、Hit Test、Pointer Capture、Focus 与 `setCursor`；
- 初始 Document reset 后再交付当前 Session Snapshot；
- Kernel Commit 与 Session update 的串行、可解析协调；
- 任意内部同步失败的一次当前权威状态 reset+Session recovery；恢复再失败进入 terminal `SYNC_FAILED`；
- Input listener fault 隔离和 Host-scoped diagnostics；
- Activation-owned subscription 与 Renderer Instance cleanup。

## 依赖与组合

生成的 Renderer Runtime Plugin 静态要求 [`KernelService`](/modules/plugin-kernel)、[`PortService`](/modules/plugin-port) 与 [`SessionService`](/modules/plugin-session)，并提供唯一 `rendererService`。它把 revision 对齐的 Port Snapshot 与 Document update 一起交付 Provider，不依赖 `@nodebraid/core`。

```ts
import { kernelPlugin } from '@nodebraid/plugin-kernel';
import { portPlugin } from '@nodebraid/plugin-port';
import { createRendererPlugin } from '@nodebraid/plugin-renderer';
import { sessionPlugin } from '@nodebraid/plugin-session';
import { createPluginHost } from '@nodebraid/runtime-cordis';

// providerFactory 与 providerConfig 来自应用显式选择的 concrete Provider。
const rendererPlugin = createRendererPlugin(providerFactory);
const host = createPluginHost();
const installations = [
  host.install(kernelPlugin),
  host.install(portPlugin),
  host.install(sessionPlugin),
  host.install(rendererPlugin, providerConfig),
];

await Promise.all(installations.map((installation) => installation.whenActive()));

try {
  // Interaction Plugin 通过 rendererService 使用输入和命中能力。
} finally {
  await host.dispose();
}
```

当前可将 `@nodebraid/renderer-svg` 的 `createSvgRenderer` 或 `@nodebraid/renderer-canvas2d` 的 `createCanvas2dRenderer` 作为 `providerFactory`；其他后端仍由应用显式选择并提供。

## 公共入口

```ts
import {
  createRendererPlugin,
  rendererDiagnosticEvents,
  rendererService,
  RendererPluginError,
  type DecorationLayerBinding,
  type DecorationLayerInput,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type EdgeDecoration,
  type InteractionProjectionBinding,
  type NodeDecoration,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type RendererPluginErrorCode,
  type RendererProjectionSnapshot,
  type RendererService,
  type ScreenRect,
  type WorldDecoration,
  type WorldDecorationKind,
} from '@nodebraid/plugin-renderer';
```

这些入口也由 `@nodebraid/core` 重导出。

## 生命周期与错误语义

Renderer Installation 在 Kernel、Port 或 Session Service 缺失时保持 pending。Activation 会等待 async Factory 返回，立即把 Renderer 登记为 Owned Resource，再建立当前 Document reset 与 Session Snapshot；`whenActive()` 不会在 Renderer 尚未准备好时提前成功。

后续更新经过单一 drain 协调：

- 删除已选实体时，先交付已经协调好的 Session，再交付删除 Commit；
- 选中新实体时，先交付创建它的 Commit，再交付 Session；
- 任意同步 fault 通过 `nodebraid.plugin.renderer.sync.fault` 报告，并且只尝试一次当前 Kernel View reset 加 Session recovery；
- recovery 也失败时保留两条原始错误并进入 `SYNC_FAILED`，停止 Input forwarding，Hit/Focus/Capture/Projection update 都显式拒绝，不循环重试。

`RendererService.subscribeInput()` 隔离 Consumer listener error，并通过 `nodebraid.plugin.renderer.input-listener.fault` 报告；`RendererService.subscribeProjection()` 与 `RendererService.subscribeDecorations()` 同样隔离 listener error 并分别通过 `nodebraid.plugin.renderer.projection-listener.fault` 与 `nodebraid.plugin.renderer.decoration-listener.fault` 报告；一个 listener 失败不会阻断后续 listener。多个装饰贡献者可通过 `registerDecorationLayer(layerId?)` 获取独立的 `DecorationLayerBinding`（`update(input | null)` / `dispose()`），非法输入或重复 `layerId` 以 `RendererPluginError('INVALID_DECORATION', ...)` 同步拒绝，不写入 Document、History、Session 或 `InteractionProjection`；释放后的 Binding 调用以 `SERVICE_DISPOSED` 拒绝，Activation 结束时自动清空并释放所有装饰层。Service 不公开 `updateDocument`、`updateSession` 或 `dispose`，只有唯一 Interaction Binding 拥有瞬态 `updateInteraction` 权限。

Activation 结束时，Runtime 先标记 Service disposed、清空待交付更新，停止 Session、Kernel、Input 与 Projection subscriptions，再异步等待 Renderer `dispose()`。旧 Service 调用以 `RendererPluginError` 的 `SERVICE_DISPOSED` 失败；已有活跃 Binding 时再次绑定 Interaction Projection 以 `INTERACTION_ALREADY_BOUND` 失败，已释放 Binding 上的更新以 `INTERACTION_BINDING_DISPOSED` 失败。Factory 与 dispose 原始错误保留身份，并参与 Plugin Host 的显式 cleanup failure 聚合。

## 限制与非目标

- 本 package 不实现 concrete Provider；官方 SVG 与 Canvas 2D 实现分别在独立的 `@nodebraid/renderer-svg` 和 `@nodebraid/renderer-canvas2d` package 中；
- 不选择默认 Provider，也不提供动态 Factory Registry；
- 不允许 Consumer 更新 Document/Session Renderer 状态或释放实例；只有唯一 Interaction Binding 可更新瞬态 Projection；
- 不解释输入、不修改 Selection、不执行 Command；这些属于 Interaction；
- 不提供 framework component、mount lifecycle、动画或业务视觉；
- 不在单次权威状态 reset+Session recovery 失败后循环重试，也不静默切换渲染后端。

## 验证依据

package tests 使用 contract-compliant recording Renderer 和真实 Plugin Host、Kernel Plugin、Port Plugin、Session Plugin，验证每次 Activation 只创建一份实例、初始 reset/session 顺序、删除与重入时的 Session resolvability、输入/Hit Test/Pointer/Focus 委托、listener fault 隔离、失步 reset、queued Commit 吸收、窄 Service surface、Host dispose 与旧 Service 失效。类型测试证明 Runtime Consumer 无法获得 CanvasRenderer 的 update 或 dispose authority。
