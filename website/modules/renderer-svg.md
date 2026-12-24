---
title: '@nodebraid/renderer-svg'
description: 将 NodeBraid Canvas 语义投影到现有 SVG Target 的参考级 Renderer Provider。
---

# `@nodebraid/renderer-svg`

::: warning Package 尚未公开发布
该名称表示当前源码模块边界，不代表可以从 npm 安装。请按 [Quick Start](/guide/quick-start) 从源码验证。
:::

## 解决的问题

`@nodebraid/renderer-svg` 是 `@nodebraid/renderer-api` 的首个官方 concrete Provider。它把 Document、Session、Hit Test 与标准化浏览器输入投影到调用方已有的 `SVGSVGElement`，用真实 DOM 验证 Renderer contract，而不让 SVG 类型进入 Kernel、Session 或公共 Renderer API。

它提供通用矩形 Node、默认直线 Edge，以及显式启用的正交/贝塞尔路径、方向箭头和应用文本标签；保留稳定 DOM seam，业务 data 的解释由应用映射函数拥有。

## 何时使用

- 你需要一个可直接接入已有 SVG 元素的官方 Renderer Provider；
- 你要验证 Document Commit、Selection、Viewport、Hit Test 与浏览器输入的完整 Renderer 链路；
- 你愿意由应用通过 CSS 和上层 Interaction 定义产品视觉与编辑行为；
- 你要直接使用具名 Factory，或通过 [`@nodebraid/plugin-renderer`](/modules/plugin-renderer) 接入 Runtime。

如果产品需要 HTML/React 组件节点、任意 Port shape/position、交互式标签、组件挂载或完整编辑器交互，本 package 不是这些能力的替代品（正交避障路由可通过 `edges.resolve` / `previewPath` 的 `'orthogonal-avoid'` 启用）。

## 提供的能力

- 同步 `createSvgRenderer(config)` Factory，一次绑定一个现有 `SVGSVGElement`；
- 通用矩形 Node、默认直线或显式正交/贝塞尔 Edge、方向箭头、应用文本标签、Selection 标记与 Viewport projection；
- Pointer、Wheel、Keyboard、Focus 与 Pointer Capture 的真实 DOM bridge；
- Node Drag、Node Resize（四角语义缩放手柄 `data-nodebraid-resize-handle-node-id` / `data-nodebraid-resize-handle` 与 `createNodeContent` 轻量预览外框 `data-nodebraid-resize-preview`）、Edge Waypoint Drag（选中边折点手柄 `data-nodebraid-edge-waypoint-edge-id` / `data-nodebraid-edge-waypoint-index` 与空闲中点插入手柄）、Viewport Pan、Box Selection marquee、Connection/Edge Reconnection Preview 与 `TransientPathOverlayProjection`，以及 Port、node-level source/target Anchor、selected-Edge endpoint、selected-Edge waypoint 与 single-selected Node 四角 Resize Handle Hit Result（端口/锚点在命中距离打平时优先于折点与缩放手柄）；
- source/target Port 的规范边界 Geometry、稳定 DOM seam 与 port-qualified Edge 端点；
- 从 CSS screen pixel 到 SVG user space 的坐标转换、语义 Hit Test，以及基于 Effective Renderer State 的 `getProjectionSnapshot()`、`subscribeProjection()` 与 `resolveOverlayGeometry()`（支持 `node`、`edge-label`、`port` 及 `ResizeObserver` 尺寸变化通知）；
- 稳定 class、`data-nodebraid-*` 属性（含 `data-nodebraid-node-type` / `data-nodebraid-edge-type`）、canonical layer order 与 keyed DOM identity；
- 非持久化运行态装饰层消费（`updateDecorations(snapshot)`）：原位更新实体装饰属性／受管类名／CSS 变量，零 `createNodeContent` 子树重建，并在非交互 `.nodebraid-renderer-svg__decorations` 层渲染节点徽标与世界坐标装饰；
- 可选世界对齐背景网格／点阵层（`SvgRendererConfig.background`）与扩展边样式（`dashed`、`animated`、`arrow`、`labelStyle` 多行与胶囊标签）；
- 原子 Document/Session 更新、连续 revision 校验、失败回滚与 reset 恢复；
- Provider-specific 的 `SvgRendererError`，以及完整 Renderer contract 的结构化错误；
- 纯快照离屏导出 API：`exportSvgSnapshot(input)` 与 `exportPngSnapshot(input)`，直接基于 `CanvasView` 与可选 `PortSnapshot`、`SvgEdgeConfig`、`createNodeContent` 渲染独立 SVG 字符串或高分辨率 PNG，与实时渲染器是否开启 `viewportCulling` 无关。

Provider 只管理自己在 Target 下创建的 projection subtree。调用方原有 SVG 内容由调用方继续拥有；释放 Renderer 时只移除 Provider-owned 内容。

## 依赖与组合

该 package 依赖 [`@nodebraid/renderer-api`](/modules/renderer-api) 的 backend-neutral contract、[`@nodebraid/spatial-index`](/modules/spatial-index)（用于内部 Node/Edge 空间命中粗筛），以及其使用的 Kernel、Session、Port、Interaction Projection 与 Diagnostics 值契约。它不依赖 Plugin Host、framework adapter、Interaction 状态机或 `@nodebraid/core`。

应用可以直接创建 Renderer；需要 Runtime 生命周期与 Kernel/Session 同步时，把 `createSvgRenderer` 交给 [`@nodebraid/plugin-renderer`](/modules/plugin-renderer)。NodeBraid 不会默认选择该 Provider，`@nodebraid/core` 也不会重导出 `createSvgRenderer`（仅再导出离屏导出 API `exportSvgSnapshot`、`exportPngSnapshot` 与相关错误/类型）。

## 公共入口

```ts
import {
  createSvgRenderer,
  exportPngSnapshot,
  exportSvgSnapshot,
  SvgRendererError,
  type ExportPngSnapshotInput,
  type ExportPngSnapshotResult,
  type ExportSvgSnapshotInput,
  type ExportSvgSnapshotResult,
  type SvgBackgroundConfig,
  type SvgBackgroundVariant,
  type SvgDomEventPolicy,
  type SvgEdgeArrow,
  type SvgEdgeConfig,
  type SvgEdgeLabelStyle,
  type SvgEdgePath,
  type SvgEdgePresentation,
  type SvgExportViewBox,
  type SvgInputPolicies,
  type SvgNodeContentContext,
  type SvgNodeContentFactory,
  type SvgRendererConfig,
  type SvgRendererErrorCode,
  type SvgViewportCullingConfig,
} from '@nodebraid/renderer-svg';

const target = document.querySelector<SVGSVGElement>('#canvas');
if (!target) throw new Error('Missing SVG target.');

const renderer = createSvgRenderer({
  target,
  edgeHitTolerance: 4,
  connectionAnchorHitTolerance: 8,
  input: {
    wheel: { preventDefault: true },
  },
});

try {
  // 通过 Renderer contract 交付 Document 与 Session projection。
} finally {
  await renderer.dispose();
}
```

Factory config 是不可变的 Provider-specific 值：`target` 必填；`edgeHitTolerance` 与 `connectionAnchorHitTolerance` 是非负 CSS pixel；`input` 分别控制 Pointer、Wheel、Keyboard 与 Context Menu policy；可选 `viewportCulling` 控制是否开启视口裁剪与 CSS pixel 外扩余量（默认 `120`）；可选 `background` 控制是否挂载世界坐标对齐的点阵或线条网格背景层；可选 `accessibility`（`SvgAccessibilityConfig`，ADR-0125）配置根容器 `rootTabIndex`（默认 `0` 支持 `Tab` 切入，可配 `-1` 兼容旧行为）、`canvasLabel`（默认 `'Canvas'`，映射为根 `<svg role="application" aria-label="...">`）、同步节点/边描述钩子 `describeNode`/`describeEdge` 及可选隐藏 `aria-live="polite"` 状态播报（`announceStatus`），并自动维护实例隔离的稳定 DOM `id`、节点 `role="group"` / 边 `role="img"` / 端口 `aria-label`、`aria-selected` 及跨 `viewportCulling`/`reset`/`dispose()` 无悬空引用的 `aria-activedescendant`。

## DOM 与样式 seam

Provider 写入 geometry、稳定 class 与 `data-nodebraid-*` 属性，但不注入 runtime theme。应用可以从最小样式开始：

```css
.nodebraid-renderer-svg__node {
  fill: white;
  stroke: currentColor;
}

.nodebraid-renderer-svg__edge {
  stroke: currentColor;
}

[data-nodebraid-edge-path] {
  fill: none;
}

[data-nodebraid-edge-arrow],
[data-nodebraid-edge-label] {
  fill: currentColor;
  stroke: none;
}

.nodebraid-renderer-svg__connection-anchor,
.nodebraid-renderer-svg__port {
  r: 4px;
  fill: currentColor;
}

.nodebraid-renderer-svg__connection-preview {
  stroke: currentColor;
}

[data-nodebraid-selected='true'] {
  stroke-width: 2;
}
```

这些属性是 CSS、测试与轻量 DOM integration 的稳定 seam，不是业务组件 API。所有已挂载 Node 与 Edge 稳定输出 `data-nodebraid-node-type` 与 `data-nodebraid-edge-type` 属性，Node 同步输出 `data-nodebraid-depth` 及可选 `data-nodebraid-parent-id`。无 `parentId` 的扁平图在未启用背景网格与无浮层装饰项时保持原有三层结构（`edges -> nodes -> interaction`）与规范 ID 升序 100% 不变；当图存在嵌套层级时，容器节点挂载于 `edgesLayer` 下方的 `.nodebraid-renderer-svg__containers` 层，叶节点挂载于 `edgesLayer` 上方的 `.nodebraid-renderer-svg__nodes` 层，层内按 `(ancestryDepth asc, canonical id asc)` 排列，并与深度感知的语义 Hit Test（Port/Anchor/手柄 → 叶节点 → Edge → 容器节点 → Canvas）严格一致。Node 与 Edge 的语义命中由 Provider 的 Geometry 模型决定，而不是依赖浏览器 paint target。

## 生命周期与错误语义

一个可用 Target 同时只允许一份 SVG Renderer Instance。Factory 会同步校验 config、Target 类型、连接状态、尺寸、坐标变换与占用状态；Target 从创建开始到异步 cleanup 完成前都保持 reservation，避免两个实例交错拥有同一 projection。

| Code                        | 适用失败                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------- |
| `INVALID_CONFIG`            | 未知 config key、无效 tolerance、input policy、`viewportCulling` 或 `background` 配置 |
| `INVALID_NODE_CONTENT`      | 非法、已挂载或重复拥有的 SVG 内容                                                     |
| `INVALID_EDGE_PRESENTATION` | 应用返回非法路径、箭头、虚线、动画、非文本标签或非法 `labelStyle`                     |
| `INVALID_TARGET`            | `target` 不是有效 `SVGSVGElement`                                                     |
| `TARGET_OCCUPIED`           | Target 已被另一份活跃或仍在 cleanup 的 Instance 占用                                  |
| `TARGET_UNAVAILABLE`        | Target 未连接、无可用尺寸或 screen-to-SVG 变换不可逆                                  |

Document revision、Session、Input subscriber、Pointer 与 disposed-state 失败继续使用 `@nodebraid/renderer-api` 的 `RendererError`。Provider 不吞掉异常；结构验证发生在投影变更之前，无法安全回滚时会显式要求下一次 `reset` 重建 Baseline。

## 限制与非目标

- 要求 Node 显式 `Size` 并使用矩形交互边界；未配置时 Edge 仍为有效端点之间的直线；
- 无 Port Node 使用 node-level Connection Anchor；Port 使用规范边界 Geometry；HTML/React 标签、组件生命周期和动画不在当前范围；
- 不提供默认主题、theme registry、组件插槽或 framework adapter；
- 不解释 Interaction 行为，也不提供 Command、拖拽状态机、Selection 写入或持久化；它只显示已接受的语义 Projection；
- 不创建 SVG Target，也不接管调用方已有的 Target 子节点；
- 不作为默认 Renderer，不提供 Registry、默认导出或 Plugin wrapper。

## 验证依据

类型测试锁定具名同步 Factory、Config 与错误入口；Bun 测试覆盖 config、视口裁剪包围盒和值语义；真实 Chromium 测试覆盖 SVG/Interaction projection、实时 Projection Snapshot 与 Overlay Geometry、DOM identity、连续 Commit、索引化增量更新与 2,000 节点 / 4,000 边大图拖拽/命中、可选 `viewportCulling`（平移/缩放/Resize 收敛、两端离屏跨视口边、惰性 `createNodeContent`、离屏预检与原子回滚）、Session、Hit Test、screen-to-SVG 坐标转换、ResizeObserver、原生输入 policy、Pointer Capture、lost capture、Focus、Runtime Plugin 组合、Target reservation、回滚与释放。声明产物检查同时保证公共入口不泄漏内部实现。

## 可读连线

`edges` 显式启用新投影。应用同步提供每条 Edge 的路径与可选纯文本标签，不向 Kernel 增加业务字段：

```ts
const renderer = createSvgRenderer({
  target,
  edges: {
    previewPath: 'bezier',
    resolve: (edge) => ({
      path: edge.type === 'sequence' ? 'orthogonal' : 'bezier',
      label: edge.type,
    }),
  },
});
```

`previewPath` 必填：拖线时还没有 Edge，预览不会调用 `resolve` 或提前物化实体。应用负责预览选择与最终 Edge 映射的一致性；最终分道位置在 ID 已知后确定。

Document 更新时捕获并验证应用结果；Session、Viewport、拖动与命中复用已接受的值。标签保留原文本，空串合法，不裁剪或解析 HTML。应用异常保留原身份；非法结果显式失败，DOM/几何接受沿用原子更新与回滚规则。

新模式基于 [`@nodebraid/edge-routing`](/modules/edge-routing) 支持 `'straight' | 'orthogonal' | 'bezier' | 'orthogonal-avoid'` 四种路由策略、Edge `waypoints` 折点约束与自环路径。普通 Endpoint 使用 source 右边界、target 左边界；带 Port 的端点依据解析后的 `side`（`top` / `right` / `bottom` / `left`，缺省为 `target -> left`、`source -> right`）与 `offset`（`[0, 1]` 或同侧按快照顺序均匀分布）计算世界坐标，SVG 端口元素同步输出 `data-nodebraid-port-side`（以及设置 `label` 时的 `data-nodebraid-port-label`），路由路径、平行分道、新建与改接预览及方向箭头统一遵循四向出射／入射法向量。同一无向端点对（包含 Port ID 与自环）的平行边按 Edge ID 确定性分道，增删同组 Edge 可使路径重新排布。

每条 Edge 使用一个稳定的 `g[data-nodebraid-edge-id]`（含 `data-nodebraid-edge-type`），其内为 `path[data-nodebraid-edge-path]`、按 `arrow`（`'none' | 'end' | 'start' | 'both'`，默认 `'end'`）生成的 `path[data-nodebraid-edge-arrow]` 与可选 `text[data-nodebraid-edge-label]`（及启用 `labelStyle.pill` 时的胶囊背景 `rect.nodebraid-renderer-svg__edge-label-pill`）。`dashed?: boolean | string` 映射为 `stroke-dasharray` 与 `data-nodebraid-edge-dashed`；`animated?: boolean` 输出 `data-nodebraid-edge-animated="true"`；多行标签按换行符拆分为 `<tspan>`，支持 `labelStyle.maxLines`（截断时输出 `data-nodebraid-edge-label-truncated="true"`）与 `labelStyle.className`。路径属性值为 `straight`、`orthogonal`、`bezier` 或 `orthogonal-avoid`；连续提交和路径切换保持外层 identity。已选中 Edge 在交互层沿路径两端向内偏移投影 `circle.nodebraid-renderer-svg__edge-endpoint[data-nodebraid-edge-endpoint-edge-id][data-nodebraid-edge-endpoint="source|target"]` 改接手柄，精确 Port/Anchor 中心仍优先于手柄。新建与改接预览均使用 `g[data-nodebraid-connection-preview]`（内含路径与箭头，不含标签），改接期间原边带有 `data-nodebraid-reconnecting="true"`。

命中选择容差内最近的路径/箭头，等距时保持逆 ID 优先；Port、Anchor 与 Node 优先级不变。标签是显示内容，不新增文字命中区域。绘制、箭头、标签位置与命中共享已接受的几何，容差仍是 CSS pixels。

省略 `edges` 时保留原 `<line>`、普通端点中心位置与命中顺序。应用继续拥有数据编辑与 codec；Renderer 配置不会自动进入文件，也不要求属性面板或新的编辑 Command。

## 自定义 Node 内容

`SvgRendererConfig.createNodeContent` 根据 `nodeId`、`type`、`size`、不透明 `data` 和 Target 所属 `document` 同步构造新、未挂载的 SVG 内容。应用解释自己的数据并使用 Node 局部坐标；Provider 拥有返回子树与稳定外层、位置、Selection、矩形命中和 Port。此入口不提供组件或事件资源生命周期。

不配置时保留原矩形 DOM。reset 重建内容；普通提交只在新增或 type/size/data 变化时重建。拖动、位置、Selection 与 Viewport 改变保留内容；交互 `node-resize` 期间仅在交互层显示轻量预览外框（`rect.nodebraid-renderer-svg__resize-preview[data-nodebraid-resize-preview]`）并同步更新端口、锚点、关联边与四角手柄，不反复重建自定义子树，提交时再调用一次 `createNodeContent`（ADR-0086）。圆形外观仍使用矩形命中，不自动裁剪。

所有候选内容先构造再修改 live DOM，子树替换也参与回滚。非法输出和原始构造失败显式暴露。Renderer 原子性不能撤销 Runtime 已收到的 Kernel Commit；应用的数据校验应发生在提交前。

独立注册、释放 Port Contribution 或调用 `portService.invalidate()` 时，Runtime 会在同一 Document revision 发送 reset，该路径同样重建全部内容。普通增量中的 Port 几何变化与这种 Port-only reset 不同；现有 Renderer 协议保持不变。

## 可选视口裁剪

大规模流程图可在 `SvgRendererConfig` 中显式启用 `viewportCulling`（`SvgViewportCullingConfig`）：

```ts
const renderer = createSvgRenderer({
  target,
  viewportCulling: {
    enabled: true,
    overscan: 120, // 可选，Target 局部逻辑 CSS 像素，默认 120（非负有限数）
  },
});
```

省略或 `enabled: false` 时 100% 保留默认全量 SVG DOM 挂载、DOM 身份稳定与整图 SVG 导出行为。开启 `enabled: true` 后：

- 仅挂载包围盒与有效裁剪世界矩形（可视世界矩形向四边外扩 `overscan / zoom`）相交的 Node、Edge（包含两端均离屏但路径穿越视口的 Edge）、可见 Node 的 Port / Connection Anchor 以及落入裁剪矩形内的已选 Edge 端点手柄，并保持各层规范 ID 升序；
- 离屏 Node 的 `createNodeContent` 延迟到进入裁剪区域时惰性构造，离开后卸载释放；缺失 Node `size`、不可解析 Port、`edges.resolve` 失败或非有限几何仍于 Document / Interaction 预检阶段确定性失败；
- 平移/缩放、实时 `viewport-pan` / `node-drag` 预览、Commit 与 `ResizeObserver` 尺寸变化中的可见挂载与卸载均通过内部 DOM 变更日志原子应用与回滚；
- `hitTest()`、`getProjectionSnapshot()`（`visibleWorldRect` 不含 `overscan`）与 `resolveOverlayGeometry()` 继续基于完整已接受图与空间索引工作，语义与未裁剪模式一致。

## 运行态装饰层与可选背景网格

- **运行态装饰层（`updateDecorations`）**：接收与 `Document`、`History`、`Session` 及 `InteractionProjection` 完全解耦的不可变 `DecorationSnapshot`。对已挂载 Node 与 Edge 元素仅原位更新 `data-nodebraid-decoration-*` 属性、受管类名与 `--nodebraid-decoration-highlight-color` CSS 变量，**绝不销毁或重建 `createNodeContent` 子树**，也不触发 Document Commit；节点徽标与世界坐标项（`cursor` / `badge`）挂载于独立非交互图层 `.nodebraid-renderer-svg__decorations`（`pointer-events="none"`，无活动浮层项时自动卸载，绝不参与 `hitTest`），完整支持 `viewportCulling`、嵌套容器、`node-drag` 徽标跟随、`reset` 与原子回滚。
- **可选背景网格（`SvgRendererConfig.background`）**：默认关闭；传入 `SvgBackgroundConfig`（`variant: 'dots' | 'lines'`，可选正有限数 `gap`、`size`、`minScreenGap` 与非空 `color`）后，在投影根最底层挂载非交互 `.nodebraid-renderer-svg__background`（`pointer-events="none"`），使用按实例隔离 ID 的世界坐标 `<pattern>` 随平移、缩放、实时 `viewport-pan` 与 `ResizeObserver` 原子对齐，缩放过密低于 `minScreenGap` 时按 2 的整数次幂自适应步长，且绝不参与 `hitTest`。

## 离屏 SVG / PNG 快照导出

`exportSvgSnapshot(input)` 直接基于完整 `CanvasView` 与可选 `PortSnapshot`、`SvgEdgeConfig`、`createNodeContent`、`padding`、`backgroundColor`、`styles`、`document` 离屏生成独立 SVG 字符串及 `viewBox`（含 `width`/`height`）：

- 自动支持 `parentId` 嵌套容器层绘制顺序与默认导出样式，并剥离选中与交互层瞬态状态、清洗 XML 1.0 非法控制字符；
- 不依赖实时渲染器 DOM，**即使实时渲染器开启 `viewportCulling: { enabled: true }` 也能完整导出全部屏内外节点与连线**；未传入 `createNodeContent` 时亦可在无 DOM 环境下运行。

`exportPngSnapshot(input)` 基于 `exportSvgSnapshot` 并支持 `scale`（默认 `2`，有限正数），在浏览器环境中通过离屏 `Image` 与 `<canvas>` 产出 `{ blob, bytes, width, height, viewBox }`；非法参数抛出 `SvgRendererError('INVALID_CONFIG')`，无浏览器光栅化能力抛出 `SvgRendererError('EXPORT_UNAVAILABLE')`，解码或编码失败抛出 `SvgRendererError('EXPORT_FAILED')`。
