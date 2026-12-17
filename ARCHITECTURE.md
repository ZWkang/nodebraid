# NodeBraid 架构设计

NodeBraid 是一个插件化、渲染器无关的流程画布引擎。它提供稳定的图内核与原子事务语义，通过内部基于 Cordis 的 Plugin Host 组合扩展能力，通过同步、Activation-scoped 的观察者与快照订阅通道传播变化，并允许 SVG（当前已交付参考后端）或未来的 Konva、Canvas 2D、PixiJS、WebGL 等后端实现统一的渲染契约。

本文按 **当前已实现基线** 与 **远期探索方向** 分层说明架构边界；未标注为远期探索的接口与包清单均与当前 `main` 分支源码及已接受 ADR 对齐，不将未实现的探索设想当成当前契约。完整领域词汇见 [`CONTEXT.md`](./CONTEXT.md)，最新模块状态见 [官网当前状态](./website/status.md)。

完整 Document 文件首版通过纯 `@nodebraid/document` 与应用 Data Codec 交付；恢复使用现有 History Plugin 的原子 `establishHistoryBaselineCommand`，不新增 Serialization Runtime Plugin。当前决定见 [ADR-0084](docs/adr/0084-serialize-complete-documents-with-application-data-codecs.md) 与 [ADR-0085](docs/adr/0085-establish-history-baselines-with-atomic-transactions.md)。

## 设计目标

NodeBraid 需要满足以下目标：

- Kernel 只维护图数据及其一致性，不依赖 UI 框架、渲染库和业务节点类型。
- 所有对图的修改都经过同步、原子 Transaction，产生可以观察、记录和重放的标准 `ChangeSet`。
- `@nodebraid/runtime-cordis` 在内部使用 Cordis 负责插件依赖、生命周期、配置和服务组合，但不向应用暴露 Cordis 类型。
- 变化传播通过同步、Activation-scoped 的 Commit 观察者与稳定 Snapshot 订阅通道完成；仓库**不安装也不使用 RxJS**，不把任何第三方响应式流库作为内部或公开状态 API。
- Renderer 是可替换 Provider，Kernel 与公共协议不引用任何具体渲染库类型。
- React（已交付 `@nodebraid/adapter-react`）与未来的 Vue 等框架通过薄适配层接入同一个 Canvas Runtime。
- 业务规则、布局、历史记录、交互、端口、剪贴板和协同等能力通过插件或独立值契约包提供。

NodeBraid 不在 Kernel 中实现以下内容：

- React、Vue 或其他组件模型。
- SVG、Konva、PixiJS、DOM 或 WebGL 对象。
- 自动布局算法和边路由算法。
- BPMN、DAG、AI Workflow 等业务语义。
- 属性面板、工具栏、菜单和小地图等产品 UI。
- 服务端保存协议和业务数据转换。

## 总体结构

```text
Application
├── @nodebraid/adapter-react          (已实现)
├── examples/app (@nodebraid/examples)(已实现，私有参考应用)
└── Vue / Vanilla Adapter             (远期探索，尚未实现)
        │
        ▼
Canvas Runtime (@nodebraid/runtime-cordis + @nodebraid/preset-basic)
├── @nodebraid/plugin-kernel / plugin-port / plugin-command / plugin-node-editing
├── @nodebraid/plugin-session / plugin-history
├── @nodebraid/plugin-renderer ──▶ @nodebraid/renderer-svg (已实现) | Konva/Canvas2D/Pixi (远期探索)
├── @nodebraid/plugin-interaction (select + gridSnap + Tool Host)
├── @nodebraid/plugin-duplicate-selection / plugin-clipboard
├── @nodebraid/plugin-layout ────▶ @nodebraid/layout-dagre / @nodebraid/layout-elk
└── Domain Plugins (应用扩展) | Cloud Persistence / Collaboration (远期探索)
        │
        ▼
Pure Graph & Value Contracts (同步状态与纯值契约)
├── @nodebraid/kernel (Document / Transaction / ChangeSet / CanvasView / CanvasQuery)
├── @nodebraid/document / @nodebraid/canvas-fragment
├── @nodebraid/session-api (Session Values + Pure Geometry/Viewport Helpers)
├── @nodebraid/port-api / @nodebraid/interaction-api / @nodebraid/renderer-api / @nodebraid/layout-api
└── @nodebraid/diagnostics
```

各层分别回答不同问题：

| 层                       | 主要职责                                                        |
| ------------------------ | --------------------------------------------------------------- |
| Canvas Kernel            | 图是什么、图如何经过原子 Transaction 发生一致变化               |
| Value & Geometry APIs    | 不可变 Session/Port/Interaction/Renderer/Layout 值与纯坐标数学  |
| Diagnostics              | 结构化错误、Diagnostic Event 与 Host-scoped Fault 隔离上报      |
| Plugin Host (Cordis)     | 系统具备哪些能力，以及这些能力如何加载、依赖、订阅传播与释放    |
| Renderer Provider        | 图、Session 与瞬态 Interaction Projection 如何显示、命中与输入  |
| Framework Adapter        | Canvas Runtime 如何绑定到 React（及未来其他框架）的生命周期投影 |
| Domain / Feature Plugins | 通用图模型如何表达具体业务规则、交互工具、布局和界面贡献        |

## Canvas Kernel

Kernel 应保持语义完整但能力克制。移除 Cordis、SVG/Konva、Vue、React 和所有业务插件后，仍然是维护图数据一致性所必需的代码，才适合进入 Kernel。

### Document 与 CanvasSnapshot

Document 是 Kernel 内由 Node、Edge、Endpoint 和本地 revision 构成的权威图状态；对外以不可变 `CanvasSnapshot` 和只读 `CanvasQuery` 组成的 `CanvasView` 暴露（见 `packages/kernel/src/contracts.ts` 与 `packages/kernel/src/identifiers.ts`）：

```ts
declare const nodeIdBrand: unique symbol;
declare const edgeIdBrand: unique symbol;

type NodeId = string & { readonly [nodeIdBrand]: true };
type EdgeId = string & { readonly [edgeIdBrand]: true };

interface Point {
  readonly x: number;
  readonly y: number;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

interface EdgeEndpoint {
  readonly nodeId: NodeId;
  readonly portId?: string;
}

interface CanvasNode {
  readonly id: NodeId;
  readonly type: string;
  readonly position: Point;
  readonly size?: Size;
  readonly parentId?: NodeId;
  readonly data: unknown;
}

interface CanvasEdge {
  readonly id: EdgeId;
  readonly type: string;
  readonly source: EdgeEndpoint;
  readonly target: EdgeEndpoint;
  readonly data: unknown;
}

interface CanvasSnapshot {
  readonly revision: number;
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
}

interface CanvasView {
  readonly snapshot: CanvasSnapshot;
  readonly query: CanvasQuery;
}
```

`NodeId` 与 `EdgeId` 通过 `nodeId(value)` / `edgeId(value)` 构造并在类型层隔离命名空间。`data` 属于不透明不可变业务值，归应用或领域插件解释；Kernel 不保留历史设想中的 `version` 或 `extensions` 字段——带 schema 版本的完整持久化文本格式与应用 `CanvasDocumentDataCodec` 由独立的 `@nodebraid/document` 拥有（ADR-0084）。

Document 不保存 hover、拖拽预览、指针位置等瞬时状态。Selection 和 Viewport 属于编辑器实例状态，保存在 Session 中，与可持久化图数据明确分离。

Port 也不是 Node、Edge 之外的 Document Entity。Document 只在 Endpoint 上保存可选 `portId`；当前有效的 Port 定义由 Node 类型或领域 Plugin 贡献给专用 Port Capability（`@nodebraid/port-api` + `@nodebraid/plugin-port`），并针对已提交 Node 值解析为 revision-bound `PortSnapshot`。Port Contribution 的安装、释放与冲突显式遵循 Plugin Activation 生命周期，NodeBraid 不从不透明 `node.data` 猜测 Port，也不把 Port 独立持久化。

### Transaction

所有图数据写入必须经过同步 `CanvasKernel.transact(callback, metadata?)`。插件和 Renderer 不得直接修改 Document 内部集合：

```ts
const commit = kernel.transact(
  (tx) => {
    const node = tx.query.getNode(targetId);
    if (!node) return;
    tx.nodes.replace(targetId, { ...node, position: nextPosition });
  },
  {
    origin: 'user',
    commandId: 'interaction.nodes.move',
  },
);
```

`TransactionContext` 提供只读的当前草稿 `query: CanvasQuery`、严格的 `nodes` / `edges` `EntityWriter`（`add` / `replace` / `remove`）以及 `applyChangeSet(changeSet, direction)`。Transaction 负责：

- 原子提交一组变化；净变化为空时返回 `null`，不递增 `revision`。
- 校验节点位置、尺寸、边端点引用完整性与父子无环约束。
- 在成功提交后单调递增 `revision`，并返回包含 `before`、`after` 与 `changeSet` 的 `CanvasCommit`。
- 失败时抛出 `KernelError` 且不暴露部分写入状态。

系统只有一条权威写入路径：

```text
Command or API Request
        │
        ▼
    Transaction
        │
        ▼
     Document
        │
        ▼
CanvasCommit (ChangeSet)
```

### ChangeSet 与 CanvasCommit

`ChangeSet` 描述一次已提交事务产生的实体级 `before`/`after` 变化，是 Renderer、History、Persistence 和未来 Collaboration 等能力的共同输入（见 `packages/kernel/src/contracts.ts`）：

```ts
type GraphChange =
  | {
      readonly entity: 'node';
      readonly id: NodeId;
      readonly before: CanvasNode | null;
      readonly after: CanvasNode | null;
    }
  | {
      readonly entity: 'edge';
      readonly id: EdgeId;
      readonly before: CanvasEdge | null;
      readonly after: CanvasEdge | null;
    };

interface ChangeSet {
  readonly beforeRevision: number;
  readonly revision: number;
  readonly origin?: string;
  readonly commandId?: string;
  readonly changes: readonly GraphChange[];
}

interface CanvasCommit {
  readonly before: CanvasView;
  readonly after: CanvasView;
  readonly changeSet: ChangeSet;
}
```

`ChangeSet` 只表达纯图实体变化，不携带 SVG/DOM Element、Konva Shape、ReactNode 或其他视图对象。

### Query 与索引

Kernel 通过 `CanvasKernel.read(): CanvasView` 返回绑定到同一已提交 `revision` 的 `{ snapshot, query }`；事务回调内的 `tx.query` 共享同一只读 `CanvasQuery` 接口并反映当前暂存草稿（见 `packages/kernel/src/contracts.ts`）：

```ts
interface CanvasQuery {
  getNode(id: NodeId): CanvasNode | undefined;
  getEdge(id: EdgeId): CanvasEdge | undefined;
  getIncomingEdges(nodeId: NodeId): readonly CanvasEdge[];
  getOutgoingEdges(nodeId: NodeId): readonly CanvasEdge[];
  getIncidentEdges(nodeId: NodeId): readonly CanvasEdge[];
  getChildren(parentId: NodeId): readonly CanvasNode[];
}
```

邻接表与父子索引属于派生状态。持久化只保存 Document 实体数据，索引从 Document 重建。

### 坐标与几何

`@nodebraid/kernel` 定义绝对世界坐标下的 `Point` 与 `Size`（Node 位置表示边界左上角世界坐标，ADR-0027）；`@nodebraid/session-api` 定义逻辑屏幕坐标 `ScreenPoint`、`Viewport`、`WorldRect`、`ZoomLimits`、`FitViewportOptions` 以及共享纯几何与 Viewport 函数（`createWorldRect`、`worldToScreen`、`screenToWorld`、`getVisibleWorldRect`、`getNodesBounds`、`zoomViewportAtPoint`、`zoomViewportAtCenter`、`centerViewportOnPoint`、`fitViewportToRect`、`fitViewport`，ADR-0018）。Renderer 负责将这些语义转换为具体渲染后端的矩阵和对象属性。

```text
World Point ──worldToScreen (Viewport)──▶ Screen Point
Screen Point ──screenToWorld (Viewport)──▶ World Point
```

Renderer 测量出的节点尺寸必须通过明确的写入路径回报，不能由 Kernel 读取渲染对象内部状态。

## Plugin Host 与 Cordis implementation

Plugin Host 是 NodeBraid 的能力组合层，不参与节点拖动、命中检测和逐帧绘制等高频路径。普通消费者从 `@nodebraid/core` 使用 NodeBraid 自己的 Plugin Host interface；`@nodebraid/core` 将同一份 interface 和实现重导出自 `@nodebraid/runtime-cordis`。后者是高级消费者可直接导入的窄包，并在内部使用 Cordis，不反向依赖 core，也不公开 Cordis Context、Fiber、Service 或 effect 类型。

```text
Application ──▶ @nodebraid/core ──▶ @nodebraid/runtime-cordis ──▶ cordis
Advanced Consumer ────────────▶ @nodebraid/runtime-cordis
```

首版的 “Everything is Plugin” 指 Kernel、Port、Session、Command、Node Editing、Renderer、Interaction、Duplicate Selection、Clipboard、History 与 Layout 等 Canvas 能力都通过 Plugin 和 Runtime Service 组合；最小 Plugin Host substrate 本身不是 Plugin。一个新 Host 不隐式安装任何 Canvas 能力，Canvas Composition（如 `@nodebraid/preset-basic`）必须用 Child Installation 显式声明所需能力。

每项完整能力按照以下角色组织：

- Service Definition：声明消费者可以依赖的强类型 Service Token 与接口。
- Service Provider：提供具体实现，例如官方 SVG Renderer Provider 或 Dagre/ELK Layout Provider。
- Consumer Plugin：使用服务增加用户能力，例如自动布局命令或快捷键扩展。

插件通过 NodeBraid Plugin Context 注册 Owned Resource。Plugin Installation 结束后，它注册的命令、监听器、端口贡献、快捷键、工具和 UI 贡献必须同时消失。

```ts
import { definePlugin, historyService } from '@nodebraid/core';

const historyConsumer = definePlugin({
  requires: { history: historyService },
  setup(context) {
    const unsubscribe = context.services.history.subscribe(() => {
      console.log(context.services.history.getSnapshot());
    });
    context.own(unsubscribe);
  },
});
```

官方 `historyPlugin` 同时要求 Kernel Service 与 Command Service，提供只读 `historyService` 与显式分组/封口 `historyGroupService`，并支持可选 `HistoryConfig`（`maxEntries`、`shouldCoalesce`、`now`）；Undo、Redo 与重建 Baseline 只通过强类型 Command token 执行。

当前由官方插件交付的能力包括：

- Kernel、Port 贡献、Command 与 Node/Edge 数据编辑。
- Selection、Box Selection、Delete、Drag（含 `gridSnapService` 网格吸附）、Pan、Zoom、Edge Connection/Reconnection、连接规则与反馈、单次 Node Placement、Shortcuts 与可扩展 Interaction Tool Host（`interactionToolService`）。
- Undo/Redo、History 上限/合并/分组、Duplicate Selection 与 Clipboard。
- 通用 Layout Command 集成与 Dagre/ELK Layout Provider。

适合继续由应用插件或未来独立模块扩展的能力包括：自定义领域节点/边规则、更多 Renderer/Layout Provider、云端 Persistence、Collaboration、Comments 与 Presence。

当前 Clipboard 能力由显式 `@nodebraid/plugin-clipboard` Behavior/Shortcut Plugin 交付，并与 Duplicate Selection 共用纯 `@nodebraid/canvas-fragment` 内存值 seam。Fragment 不是 Serialized Document；应用注入 abort-aware 文本 Transport、具体 Fragment Text Codec 与 fresh-ID materializer。NodeBraid 不直接访问 `navigator.clipboard`，不提供静默内存 fallback，也不把 opaque `data` 声明为 JSON-safe。Copy/Paste 快捷键继续通过唯一 Interaction input authority 组合。

## 诊断与错误

NodeBraid 将调用失败、无法返回给调用者的 Fault 和普通 Diagnostic Event 分成三条语义不同的路径。成功记录事件不等于处理失败，Diagnostic Sink 不参与 Transaction、Command 或 Plugin 生命周期的控制流。

```text
Structural Failure ──throw/reject──────────────▶ Caller
Contained Fault ────Diagnostic Event──────────▶ Diagnostic Sink
        └───────────Fault Report──────────────▶ Fault Reporter
Lifecycle Event ────Diagnostic Event──────────▶ Diagnostic Sink
```

零依赖的 `@nodebraid/diagnostics` 定义 `NodeBraidError`、稳定的 `domain + code` 错误身份、不可变诊断值、事件 envelope 与安全错误描述。Kernel、Layout API 和算法 Provider 只产生结构性错误，不主动记录；Plugin Host 与 Runtime Plugin 在拥有状态转换、监听者隔离或清理聚合的语义 seam 记录一次。每个 Host 独立注入同步 Sink 和 Fault Reporter，并为事件补齐 Host、Installation、Activation、Plugin、单调序号和时间上下文。

内置事件名和错误身份必须是低基数、可精确搜索的稳定协议。事件属性和 NodeBraid 错误详情不得包含 Plugin 配置、Command 输入输出、Node/Edge 领域数据、Runtime Service 值或其他任意对象。具体 console、文件、Sentry、OpenTelemetry、过滤、批量、重试和持久化由宿主 Adapter 决定。

## 变化传播与订阅通道

NodeBraid **不安装也不使用 RxJS**。已提交的变化与稳定快照通过各 Runtime Service 的同步、Activation-scoped 订阅通道传播，不向应用或框架层暴露第三方响应式流库类型，也不将各块状态拆成彼此独立可写的流对象。

当前已交付的核心传播通道包括：

- `KernelService.observeCommits(observer: CommitObserver): () => void`：在每次净变化 `Transaction` 提交后按序广播完整 `CanvasCommit`（含 `before`、`after` 与 `changeSet`）。
- `SessionService`、`HistoryService`、`ConnectionFeedbackService`、`GridSnapService`、`InteractionToolService`：统一采用 `getSnapshot()` + `subscribe(listener: () => void): () => void` 窄外部 Store 契约，逻辑值未变时保持 Snapshot 引用稳定，直接适配 React `useSyncExternalStore`。
- `PortService`：采用 `snapshot(document: CanvasSnapshot): PortSnapshot` + `subscribe(listener: () => void): () => void`，随 Port Contribution 变更通知消费者刷新。
- `RendererService.subscribeInput(listener, decideDisposition?): () => void`：通过两阶段同步 Disposition 控制 + FIFO 广度优先队列分发标准化 `RendererInput`。

核心数据流如下：

```text
Authoritative Document
        │
    Transaction
        │
CanvasCommit (ChangeSet)
        │
KernelService.observeCommits / Service subscribe
        │
Renderer / Feature Plugins / Framework Adapters
```

所有订阅句柄均绑定到当前 Activation，Activation 结束或退订后不再触发，监听回调异常由所属 Runtime Service 隔离并通过 Host-scoped Diagnostics 上报，避免污染权威状态或中断后续观察者。

## Renderer Provider

Renderer 是可替换能力。`@nodebraid/renderer-api` 只依赖 NodeBraid-owned Diagnostics、Kernel、Port、Session 与 Interaction Projection 值契约，不依赖 Runtime、DOM 或具体渲染后端（见 `packages/renderer-api/src/contracts.ts`）：

```ts
type RendererDocumentUpdate =
  | { readonly type: 'reset'; readonly view: CanvasView; readonly ports?: PortSnapshot }
  | { readonly type: 'commit'; readonly commit: CanvasCommit; readonly ports?: PortSnapshot };

interface CanvasRenderer {
  updateDocument(update: RendererDocumentUpdate): void;
  updateSession(snapshot: SessionSnapshot): void;
  updateInteraction(projection: InteractionProjection | null): void;
  subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void;
  hitTest(point: ScreenPoint): HitResult | null;
  capturePointer(pointerId: number): void;
  releasePointer(pointerId: number): void;
  focus(): void;
  dispose(): Promise<void>;
}
```

具体 Provider 通过类型化 `RendererFactory<Config>` 接收自己的 Target 与配置；`CanvasRenderer` 不定义 universal `mount(HTMLElement)`。一个 Renderer Instance 在创建时绑定一个 Target，切换 Target 或 Provider 需要释放旧实例并创建新实例。`@nodebraid/plugin-renderer` 负责把 Factory 与 Kernel、Port、Session、Plugin Host 生命周期组合起来，并把与 Document revision 对齐的 `PortSnapshot` 一并交付 Renderer；它通过 `RendererService` 向唯一 Interaction 消费者暴露排他 `bindInteractionProjection()`、输入、命中、Pointer Capture 与 Focus。

Port-aware Connection 保持一条稳定职责链：Port Capability 解析定义，Renderer Provider 根据定义与 Node Geometry 计算 Port Geometry、投影和 Hit Result（含已选中 Edge 的 `edge-endpoint` 改接手柄），Interaction 判断 source/target role、评估同步 `connectionRule`、重验 Gesture 期间的 Port 稳定性，并通过一次 `createEdgeCommand` 或 `reconnectEdgeCommand` 与同步 Kernel Transaction 提交完整结果。没有 Port 定义的 Node 继续使用 node-level Connection Anchor；存在 Port 定义的 Node 不生成 node-level Anchor，因此不会绕过 Port 语义或把缺失 Port 静默连接到 Node 中心。

Renderer Provider 现状：

- **当前已实现参考后端**：`@nodebraid/renderer-svg`（投影通用矩形 Node、应用自定义 SVG Node 内容、直线或正交/贝塞尔可读 Edge、方向箭头、标签、Port Geometry、改接手柄与全部 `InteractionProjection` 变体含 `TransientPathOverlayProjection`，并通过真实 Chromium 验收）。
- **远期探索候选后端（尚未实现）**：`@nodebraid/renderer-konva`、`@nodebraid/renderer-canvas2d`、`@nodebraid/renderer-pixi`、`@nodebraid/renderer-headless`。

首版不定义 Renderer Capability Registry。内置 HTML Overlay、原生画布文本编辑、GPU 后端、可访问性树和动画留给具有真实消费者的后续设计。

渲染接口应表达节点、边、端口、选择、Viewport 与受控语义投影（包括 `TransientPathOverlayProjection`），不应抽象成 `drawRect()`、`drawLine()` 等通用绘图 API。后者会迫使 NodeBraid 重新实现一个只能表达最小公约数的图形库。

## 远期渲染探索：Konva 与混合渲染（尚未实现）

> 本节记录面向未来后端的架构约束，相关包尚未实现，也不构成当前公开契约。

### Konva Renderer（远期探索）

Konva 可作为未来 Canvas 2D Renderer Provider 的候选之一；核心始终不选择默认 Renderer。若未来交付 Konva Provider，它应承担 Stage/Layer/Group/Shape 场景树、Canvas 绘制、命中检测与缓存，但不承担 Document、Transaction、ChangeSet、Undo/Redo、连接规则、布局或持久化格式。`Konva.Stage.toJSON()` 不能作为文档格式，Konva 场景树只能作为 Document 的可重建投影，并直接依赖 `konva` 而不依赖 `react-konva` 或 `vue-konva`。

### 全 Canvas 与混合渲染（远期探索）

全 Canvas/SVG 模式适合由图形、图标和普通文字组成的节点。若未来需要在核心渲染层之外支持表单、富文本、浏览器原生焦点或复杂框架组件节点，混合渲染必须让图形层与 HTML 层共享同一套世界坐标、`Viewport` 变换、层级和选择语义；HTML 节点只能是 Document 的视图投影，不得成为第二份权威状态。（当前私有 Basic SVG 示例已在应用层演示了双击内联节点标题 HTML 浮层，但核心与渲染器本身不内置组件节点模型。）

## Framework Adapter

Framework Adapter 只负责 Canvas Runtime 的挂载、卸载和框架状态投影。它不选择 Renderer Provider，也不把某一种后端 Target 提升为 universal `HTMLElement` mount contract。

当前公开的 `@nodebraid/adapter-react` v0 让应用提供 target-specific async `RuntimeFactory`，通过一个 callback-ref Hook 把它绑定到 React 生命周期：

```ts
const mount = useRuntimeMount(createApplicationRuntime, reportFailure);

return <svg ref={mount.ref} />;
```

Target 或 Factory identity 改变时，旧 generation 先失去发布资格；迟到 Runtime 必须释放，后继 Factory 必须等待旧 Factory 与 `dispose()` 收口。Strict Mode 重放遵循同一顺序，dispose failure 会显式报告并阻断该 Hook instance 继续获取资源。React cleanup 不能被 React 异步等待，因此 Adapter 不声称 component unmount 返回可等待的 Promise。callback ref 同时只接受一个 live Target；generation 在 commit-phase layout lifecycle 切换，未提交的 concurrent render 不能替换现有 Failure Reporter。

`useKernelView()`、`useSessionSnapshot()` 与 `useHistorySnapshot()` 使用 `useSyncExternalStore` 消费既有稳定 Snapshot。它们不公开第三方响应式流类型、不制造 optional Snapshot、不加 selector，也不复制 Document 的写入能力。Vue Adapter 尚未实现（远期探索）；如果出现真实消费者，应在 Vue 自己的生命周期与投影惯例上独立设计，而不是预先提取跨 React/Vue 的假想 interface。

React Adapter v0 的验证范围是 React 19 client rendering；Snapshot Hooks 不提供 `getServerSnapshot`，因此 SSR 显式失败，不猜测无法由 Runtime 保证的 hydration Snapshot。

## 命令与交互

Renderer 捕获输入事件，`@nodebraid/plugin-interaction` 作为每个 Renderer Activation 唯一的输入与投影权威将输入解释为命令或受控投影，Command 调用 Transaction，Renderer 再消费 `CanvasCommit` 更新显示：

```text
Pointer or Keyboard Event
        │
        ▼
Interaction Plugin ('select' / Tool Host)
        │
        ▼
      Command
        │
        ▼
    Transaction
        │
        ▼
CanvasCommit (ChangeSet)
        │
        ▼
     Renderer
```

拖拽、框选、连线/改接与自定义工具过程中的瞬时投影保留在 Interaction Projection 通道中，最终结果在提交 Transaction 后进入 Document，避免高频 `pointermove` 对持久化状态和历史记录造成压力。当前已交付的交互基线包含内置 `'select'` 模式（选择、框选、多节点拖拽与 `gridSnapService` 网格吸附、平移、滚轮缩放、Port-aware/node-level 连线与 `reconnectEdgeCommand` 改接、`connectionRule`/`connectionFeedbackService`、删除、`interactionShortcutService` 与单次 `nodePlacementService`）以及 Activation-scoped 可扩展 Interaction Tool Host（`interactionToolService`，ADR-0097）与 `TransientPathOverlayProjection`。

## 包结构

### 当前已实现 Workspace 包（`main` 基线）

```text
packages/
├── diagnostics/                 # @nodebraid/diagnostics：结构化错误与诊断事件契约
├── kernel/                      # @nodebraid/kernel：纯图内核、Transaction、ChangeSet、CanvasView/Query
│   └── src/
│       ├── canvas-kernel.ts
│       ├── canvas-view.ts
│       ├── change-set.ts
│       ├── contracts.ts
│       ├── entity-collection.ts
│       ├── entity-values.ts
│       ├── graph-index.ts
│       ├── graph-validation.ts
│       ├── identifiers.ts
│       ├── index.ts
│       ├── kernel-error.ts
│       ├── ordering.ts
│       └── revision.ts
├── document/                    # @nodebraid/document：版本化完整 Document 文本与应用 Data Codec
├── canvas-fragment/             # @nodebraid/canvas-fragment：纯内存 selected-Node 子图值契约
├── session-api/                 # @nodebraid/session-api：Session 值契约与纯几何/Viewport 辅助函数
├── port-api/                    # @nodebraid/port-api：Port 定义与 PortSnapshot 值契约
├── interaction-api/             # @nodebraid/interaction-api：InteractionProjection 与连接反馈值契约
├── renderer-api/                # @nodebraid/renderer-api：backend-neutral CanvasRenderer 协议
├── layout-api/                  # @nodebraid/layout-api：LayoutInput / LayoutEngine / LayoutProposal 契约
├── runtime-cordis/              # @nodebraid/runtime-cordis：内部封装 Cordis 的 Plugin Host
├── plugin-kernel/               # @nodebraid/plugin-kernel：KernelService Runtime Plugin
├── plugin-port/                 # @nodebraid/plugin-port：PortService 与 Port Contribution Runtime Plugin
├── plugin-command/              # @nodebraid/plugin-command：CommandService Runtime Plugin
├── plugin-node-editing/         # @nodebraid/plugin-node-editing：Node 创建与 Node/Edge data 编辑命令
├── plugin-session/              # @nodebraid/plugin-session：SessionService Runtime Plugin
├── plugin-history/              # @nodebraid/plugin-history：HistoryService / HistoryGroupService / Undo·Redo·Baseline
├── plugin-renderer/             # @nodebraid/plugin-renderer：RendererService 与排他 Projection Binding
├── plugin-interaction/          # @nodebraid/plugin-interaction：单一输入权威、select 模式、Grid Snap 与 Tool Host
├── plugin-duplicate-selection/  # @nodebraid/plugin-duplicate-selection：独立 Duplicate 行为与快捷键插件
├── plugin-clipboard/            # @nodebraid/plugin-clipboard：显式 Clipboard Copy/Paste 行为与快捷键插件
├── plugin-layout/               # @nodebraid/plugin-layout：Layout Runtime Command 集成
├── preset-basic/                # @nodebraid/preset-basic：后端无关 Basic Canvas Composition
├── core/                        # @nodebraid/core：聚合上述 22 个公共包的统一 facade（不含具体 Provider 与框架适配器）
├── renderer-svg/                # @nodebraid/renderer-svg：官方参考级 SVG Renderer Provider
├── layout-dagre/                # @nodebraid/layout-dagre：Dagre whole-canvas full Layout Provider
├── layout-elk/                  # @nodebraid/layout-elk：ELK full / incremental / Fixed Node Layout Provider
└── adapter-react/               # @nodebraid/adapter-react：React 19 Runtime Mount 与 Snapshot Hooks

examples/
└── app/                         # @nodebraid/examples（私有）：React + TanStack Router Basic SVG 参考应用
```

### 远期探索包（尚未实现）

以下方向保留为独立探索候选，尚未进入当前仓库包集合：

- 其他 Renderer Provider：`renderer-konva`、`renderer-canvas2d`、`renderer-pixi`、`renderer-headless`；
- 其他 Framework Adapter：`adapter-vue` 等按目标框架惯例独立设计的适配层；
- 高阶协作与持久化能力：自动/云端 Persistence、Collaboration/CRDT、跨版本文件迁移、领域 Validation 插件与基于 Tool Host 的扩展工具包。

### 依赖方向

`@nodebraid/preset-basic` 与 `@nodebraid/core` 负责组合与聚合，不改变各包之间的依赖方向：

```text
Framework Adapter ─┐
Renderer Provider ─┼──▶ Runtime ──▶ Kernel
Feature Plugins ───┘
                         │          │
                         └──────────┴──▶ Diagnostics
```

Kernel 不反向依赖 Runtime、Renderer 或 Framework Adapter。

## 复杂度控制规则

以下规则用于防止 Kernel 随功能增长而膨胀：

1. Kernel 只接受跨渲染器成立的数据和操作。
2. 所有 Document 写入只经过同步、原子 Transaction。
3. 订阅通道只传播已提交变化或稳定快照，不拥有权威状态。
4. Renderer 对象不能进入 Document、ChangeSet 或公共业务模型。
5. 插件只能通过注册、查询、命令和事务扩展系统，不能修改 Kernel 私有集合。
6. 插件注册必须具有对应的释放操作。
7. 派生索引和渲染对象可以重建，不进入持久化格式。
8. 业务协议通过应用 Data Codec 或 Adapter 转换，不污染通用节点和边字段。
9. Renderer 不支持插件要求的能力时明确失败，不静默降级。
10. 高频瞬时状态留在 Interaction Projection 或 Renderer，稳定结果才提交到 Document。

## 参考项目

- [Cordis](https://cordis.js.org/)：插件上下文、服务依赖和生命周期模型。
- [Konva](https://konvajs.org/docs/)：Canvas 2D 场景树、交互和渲染能力。
- [FlowGram.AI](https://github.com/bytedance/flowgram.ai)：流程编辑器能力组合和业务工作流场景。
- [XYFlow](https://github.com/xyflow/xyflow)：框架化节点编辑和交互 API。
- [AntV X6](https://github.com/antvis/X6)：图编辑基础设施与扩展机制。
- [LogicFlow](https://github.com/didi/LogicFlow)：流程图编辑器与业务扩展。
- [Rete](https://github.com/retejs/rete)：插件化节点编辑器模型。
- [tldraw](https://github.com/tldraw/tldraw)：编辑器状态、工具系统和形状扩展。
