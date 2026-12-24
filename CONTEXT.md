# NodeBraid

NodeBraid 是一个插件化、渲染器无关的流程画布框架。这里记录项目领域内的规范术语，不描述具体实现。

## Language

**Kernel**:
一个 Canvas Runtime 内拥有权威 Document、并维护渲染器无关图一致性的核心模块。
_Avoid_: Canvas Store, Global Graph, Renderer Model

**Document**:
一个 Kernel 内由 Node、Edge、Endpoint 和本地 revision 构成的权威图状态。
_Avoid_: Canvas Snapshot, Session State, Renderer Scene

**Node**:
Document 中可由 Edge 引用的图实体，其位置表示 Node 边界左上角的绝对世界坐标，并可包含尺寸、父子关系和不透明领域数据。
_Avoid_: Shape, Component, Renderer Node

**Edge**:
Document 中连接两个 Endpoint 的图实体，可包含可选的绝对世界坐标中间折点（`waypoints`）与不透明领域数据。
_Avoid_: Renderer Line, Connection Object

**Waypoint**:
Edge 上可选的绝对世界坐标中间路径约束点；空数组归一化为省略，由 Kernel 校验有限数值，并随双端平移、复制粘贴同步偏移；改接边时原子清空；全量自动布局在 `LayoutProposal.edgeWaypoints` 给出折点时原子替换，省略时原子清空手工折点（子集布局仅影响子集内部边）。
_Avoid_: Control Handle, Screen Anchor, Renderer Control Point

**Edge Routing**:
渲染后端无关的确定性连线几何计算能力（`@nodebraid/edge-routing`），根据路由策略（`straight`、`orthogonal`、`bezier`、`orthogonal-avoid`）、端口出射法向、折点约束、障碍物与自环关系统一产出 `segments`、`arrow`、`sourceHandle`、`targetHandle`、`labelPoint` 与 `bounds`，供渲染与命中测试共享。
_Avoid_: SVG Path Builder, Layout Engine, Renderer Hit Heuristic

**Endpoint**:
Edge 的一端，引用一个 Node，并可以带有由上层领域能力解释的 Port 标识。
_Avoid_: Port, Anchor Object, Renderer Handle

**Port**:
附着于一个 Node、具有稳定局部标识、source 或 target role 及可选方位（side）、归一化偏移（offset）、显式排序键（order）与纯文本标签（label）的连接能力定义；它不是 Document 实体，也不脱离所属 Node 独立存在。
_Avoid_: Port Entity, Port Node, Renderer Handle

**Port Contribution**:
由 Node 类型或领域 Plugin 在其 Activation 内注册、并从 Node 领域值同步产生 Port 定义的具名贡献。
_Avoid_: Port Entity Writer, Renderer Registration, Tool Contribution

**Port Snapshot**:
Port Capability 针对一个已提交 Canvas Snapshot 解析出的不可变、规范排序 Port 定义集合；它与 Document revision 和当前贡献 generation 对齐，但不属于 Document。
_Avoid_: Port Document, Serialized Ports, Renderer Scene

**Validation Rule**:
由领域 Plugin 在其 Activation 内注册的具名同步校验规则，按 `node`、`edge` 或 `graph` 作用域评估已提交图与对齐的 Port 定义，不修改 Document 或阻塞事务提交。
_Avoid_: Transaction Guard, Async Validator, Connection Rule

**Validation Issue**:
由一条健康 Validation Rule 产生的不可变诊断条目，携带 `ruleId`、稳定 `code`、`severity`、可读 `message` 与指向整图、Node（可选 `portId`）或 Edge 的 `target`。
_Avoid_: Graph Issue, Kernel Error, Diagnostic Event

**Validation Snapshot**:
Validation Capability 针对已提交 Document revision、当前 `portGeneration` 与 `ruleGeneration` 聚合出的不可变、规范排序且引用稳定的只读校验投影，包含 `valid`、分级计数、`failedRuleIds` 与按整图、Node、Edge 索引的问题集合；它不属于 Document。
_Avoid_: Validation Store, Error Bag, Serialized Diagnostics

**Validation Service**:
一次 Activation 内提供 Validation Rule 注册、稳定 `ValidationSnapshot` 读取与变更订阅的窄 Runtime Service，按规则隔离异常并通过宿主 Diagnostics 上报故障。
_Avoid_: Global Validator, Rule Engine Registry, Renderer Overlay

**Transaction**:
对 Document 的一次同步、原子更新尝试；只有最终图满足 Kernel 结构不变量时才会提交。
_Avoid_: Async Transaction, Mutation Session, Direct Write

**Canvas Snapshot**:
Document 在一个本地 revision 上的不可变读取表示，不等同于可持久化的 Serialized Document。
_Avoid_: Serialized Document, Mutable State, Renderer Snapshot

**Serialized Document**:
完整 Document 的版本化文本表示，保留图实体、关系与应用编码的业务数据，但不携带本地 revision、Session、History 或派生 Port Snapshot。
_Avoid_: Canvas Snapshot, Canvas Fragment, History Backup

**Document Data Codec**:
由应用拥有、以明确格式身份在不透明业务 data 与文本之间转换的同步契约。
_Avoid_: Generic JSON Codec, Kernel Serializer, Storage Provider

**Canvas Query**:
按实体、图关系与世界坐标矩形读取状态的只读能力；Canvas View 中的 Query 绑定一个已提交 revision，可在首次矩形查询时惰性构建 Node 空间索引（绝不索引 Edge，也不在 Draft 上预建）；Transaction 中的 Query 反映当前暂存状态。
_Avoid_: Live Query, Mutable Store, Document Handle

**Change Set**:
一次已提交 Transaction 在相邻 revision 之间产生的实体级 before/after 变化。
_Avoid_: Patch, Operation Log, Domain Event

**Canvas Runtime**:
一张活动画布的能力组合与生命周期范围。每个 Canvas Runtime 拥有彼此隔离的图状态、会话状态和插件环境。
_Avoid_: App Runtime, Global Runtime

**Plugin**:
安装到一个 Canvas Runtime、并在其安装生命周期内提供或使用能力的扩展定义。
_Avoid_: Cordis Plugin, Extension, Add-on

**Plugin Host**:
一个 Canvas Runtime 内承载和隔离 Plugin 的环境。
_Avoid_: Global Plugin Registry, Plugin Manager

**Plugin Installation**:
Plugin 与一份固定配置在一个 Plugin Host 中的一次安装，拥有独立且可显式结束的生命周期。
_Avoid_: Fiber, Fork, Plugin Instance

**Runtime Service**:
Plugin 在同一个 Plugin Host 内提供或使用的具名能力。
_Avoid_: Global Service, Dependency Object

**Service Token**:
Runtime Service 在一个 Plugin Host 内的强类型身份；诊断名称不是它的唯一性来源。
_Avoid_: Service Name, String Key, Cordis Service

**Pending Installation**:
已经存在于 Plugin Host、但因缺少 Required Service 而尚未激活的 Plugin Installation。
_Avoid_: Disabled Plugin, Failed Plugin

**Required Service**:
Plugin 激活并保持活动所必须存在的 Runtime Service。
_Avoid_: Optional Dependency, Nullable Service

**Service Provider**:
在一次 Plugin Installation 激活期间，为一个 Service Token 提供唯一 Runtime Service 值的角色。
_Avoid_: Global Provider, Service Factory

**Installation Status**:
Plugin Installation 对外可观察的粗粒度生命周期状态，只包括 pending、active、failed 与 disposed。
_Avoid_: Fiber State, Loading Phase

**Activation**:
Plugin Installation 的 Required Service 全部可用后，Plugin 建立并持有其 Runtime Service 与其他资源的一段活动周期。
_Avoid_: Startup, Mount, Fiber Run

**Owned Resource**:
在一次 Activation 中登记、并必须在该 Activation 结束时释放的资源。
_Avoid_: Global Resource, Unmanaged Effect

**Plugin Graph**:
一个 Plugin Host 内，由 Plugin Installation 及其 Required Service 与 Service Provider 关系形成的有向无环图。
_Avoid_: Load Order, Plugin List

**Canvas Composition**:
通过一组 Child Installation 组合出可用 Canvas Runtime 的 Plugin。
_Avoid_: Default Canvas, Hard-coded Runtime, Preset Class

**Basic Canvas Composition**:
NodeBraid 官方、渲染后端无关的基础 Canvas Composition，组合 Kernel、Port、Command、Node Editing、Session、Renderer、Interaction 与 History，并由应用显式选择 Renderer Provider。
_Avoid_: Default Canvas, SVG Canvas, Basic Runtime Class

**Documentation Site**:
面向正在评估或采用 NodeBraid 的外部 TypeScript 开发者，介绍当前已交付的 Plugin、Runtime Service、Provider 与 package 组合关系的公开知识入口；不参与 Canvas Runtime 的能力发现或选择。
_Avoid_: Runtime Registry, Capability Registry, Architecture Roadmap

**Interactive Example**:
面向 NodeBraid 开发者、以可运行交互和可阅读源码展示公共 interface 组合方式的参考应用；它不是产品级编辑器外壳，也不定义产品 UI。
_Avoid_: Product Demo, Example Site, Editor Shell

**Examples Application**:
承载一个或多个 Interactive Example、并拥有统一导航及独立开发、构建与测试入口的私有 Workspace Application；它不是可发布的 NodeBraid 框架模块。
_Avoid_: Public Examples Package, Framework Module, Documentation Fixture

**React Adapter**:
把应用提供的 target-specific async Runtime Factory 绑定到一个 live React Target 生命周期，并将既有稳定 Runtime Service Snapshot（含可选 selector 切片与 SSR 安全快照读取）投影到 React 18/19 的公开框架模块；它不拥有 Document 写入、Renderer JSX、服务端 Runtime 序列化契约或产品 UI。
_Avoid_: React Editor, React Renderer, Canvas Provider

**Runtime Factory**:
应用提供的异步入口，为一份具体 Renderer Target 创建并返回一份由调用方生命周期拥有、可异步释放的 Canvas Runtime 聚合值；Factory reject 前的部分初始化回滚仍由 Factory 自己负责。
_Avoid_: Renderer Factory, Runtime Registry, Canvas Provider

**Runtime Mount Generation**:
React Adapter 中由 Target 与 Runtime Factory identity 确定的一次挂载意图；新的 generation 会撤销旧 generation 发布 Runtime 的资格，但不会假设尚未完成的 Factory 已经停止。
_Avoid_: Plugin Activation, Renderer Instance, Retry Attempt

**Runtime Mount Snapshot**:
React Adapter 对当前 Runtime Mount Generation 的不可变观察值，只可能是 pending、携带 Target 与 Runtime 的 ready，或保留原始 Failure 的 failed。
_Avoid_: Canvas Snapshot, Installation Snapshot, Optional Runtime

**Child Installation**:
由父 Plugin 的 Activation 安装并拥有、随父 Activation 结束而释放的 Plugin Installation。
_Avoid_: Nested Runtime, Detached Plugin

**Service Binding**:
Plugin 在 `requires` 或 `provides` 中为 Service Token 声明的局部名称。
_Avoid_: String Service Key, Dynamic Lookup

**Plugin Context**:
一次 Activation 中供 Plugin 使用 Required Service、登记 Owned Resource 和创建 Child Installation 的受限环境。
_Avoid_: Cordis Context, Global Context, Plugin Host

**Kernel Service**:
一次 Activation 内由 Kernel Plugin 提供的窄 Runtime Service，代表一份权威 Document 的读取、同步事务与已提交变化观察能力。
_Avoid_: CanvasKernel Service, Global Kernel, Mutable Document Service

**Commit Observer**:
订阅同一个 Kernel Service，并按本地 revision 顺序同步接收成功且有净变化的 Canvas Commit 的消费者。
_Avoid_: Transaction Observer, Draft Listener, Change Stream

**Session**:
一张活动 Canvas Runtime 中与 Document 分离的本地视图状态；首版只包含 Selection 与 Viewport，不进入 Document History、Persistence 或 Collaboration。
_Avoid_: Editor Store, UI Store, Document State

**Session Service**:
一次 Activation 内代表一份 Session 的窄 Runtime Service，不拥有 Document、Command、History 或 Renderer 能力。
_Avoid_: Global Session Store, Runtime State Bag, Editor Service

**Session Snapshot**:
Session 在一个观察时刻的不可变读取表示，由 Selection 与 Viewport 组成。
_Avoid_: Mutable Session State, Renderer Snapshot, Document Snapshot

**Selection**:
Session 中当前被选中的 Node 与 Edge 标识，不表达选择先后，重复标识属于同一成员，首版不区分主选项；外部设置只接受当前 Canvas View 中存在的标识，Document 变化后失效标识会按 Session 转换顺序协调移除。
_Avoid_: Renderer Selection, Preselection, Selected Objects

**Selection Snapshot**:
Selection 在一个观察时刻的不可变读取表示，Node 与 Edge 标识分别按规范 ID 顺序排列；该顺序只提供确定性观察，不承载选择语义。
_Avoid_: Ordered Selection, Primary Selection, Renderer Selection State

**Viewport**:
Session 中将世界坐标映射为逻辑屏幕坐标的平移与缩放状态；浏览器中的逻辑屏幕单位对应 CSS pixel，物理像素缩放属于 Renderer。
_Avoid_: Camera Object, Renderer Transform, Device-pixel Transform

**World Point**:
Viewport 变换前的绝对画布位置；Node position 表示其边界左上角的 World Point。
_Avoid_: Screen Point, Client Point, Device Point

**Screen Point**:
World Point 经 Viewport 变换后得到的 Renderer Target-local 逻辑屏幕位置；浏览器中以 Target 可视区域左上角为原点并使用 CSS pixel，而不是 SVG user unit 或设备物理像素。
_Avoid_: World Point, Device Point, Backing-store Point

**Screen Rect**:
Renderer Target-local 逻辑屏幕坐标系中的轴对齐矩形，以左上角 Screen Point 和非负宽高表示，不携带 DOMRect、SVG 或后端图形句柄。
_Avoid_: DOMRect, Client Rect, Device-pixel Rect

**Renderer**:
将 Document 与 Session 的 Canvas 语义投影为可显示输出，并把后端输入标准化为 NodeBraid 值的角色；它不拥有 Document、Session 或 Command 写权。
_Avoid_: Drawing API, Scene Store, Canvas Controller

**Renderer Instance**:
Renderer Factory 为一个固定 Renderer Target 创建、并在终态释放前保持该绑定的一份 Renderer 生命周期实例。
_Avoid_: Remountable Renderer, Global Renderer, Shared Stage

**Renderer Provider**:
基于一种具体渲染后端实现 Renderer interface 的角色；各官方 Provider 彼此平级，NodeBraid 不指定默认实现。
_Avoid_: Default Renderer, Renderer Plugin, Backend Registry Entry

**SVG Renderer Provider**:
NodeBraid 用 SVG 投影通用 Canvas 语义的参考级官方 Renderer Provider；它不解释产品 Node type 或 data，也不是默认 Renderer。
_Avoid_: Default Renderer, Product Node Renderer, SVG Node System

**Canvas 2D Renderer Provider**:
NodeBraid 用原生 HTML5 Canvas 2D 位图表面投影通用 Canvas 语义的零第三方依赖官方 Renderer Provider（`@nodebraid/renderer-canvas2d`）；它在应用容器内管理自有 `<canvas>` 的 HiDPI 物理缓冲区、可选 `requestAnimationFrame` 帧合批与非致命上下文丢失恢复，不解释产品 Node type 或 data，也不是默认 Renderer。
_Avoid_: Default Renderer, Konva Renderer, WebGL Renderer, Canvas Element Target

**Renderer Factory**:
Renderer Provider 用类型化配置和可选后端目标创建一份新 Renderer 的入口。
_Avoid_: Renderer Registry, Global Renderer, Universal Mount

**Renderer Target**:
具体 Renderer Provider 投影输出所需的后端环境目标；它不是所有 Renderer 共享的 universal mount 类型。
_Avoid_: Canvas Container, Universal HTMLElement, Renderer Host

**SVG Renderer Target**:
由调用方拥有、并与一份 SVG Renderer Instance 绑定的现有 SVG 根元素；Provider 不创建或移除该 Target 本身。
_Avoid_: HTML Container, Provider-created SVG, Shared SVG Renderer Target

**Renderer Target Reservation**:
一份 Renderer Instance 从 Factory 接受 Target 到成功完成终态清理期间持有的排他绑定权；Reservation 未释放时不得为同一 Target 创建第二份实例。
_Avoid_: Target Lock, Global Renderer Slot, DOM Ownership

**SVG Projection**:
一份 SVG Renderer Instance 在 SVG Renderer Target 内拥有的通用 Canvas 语义表示；它不是权威 Document，也不包含调用方的产品节点标记。
_Avoid_: SVG Document, Product Scene, Authoritative Graph

**Port Geometry**:
Renderer 根据当前已接受 Port Snapshot 与 Node Geometry 为一个 Port 计算的世界坐标连接位置；缺失时不得把 Node 中心猜测为该 Port 的位置。
_Avoid_: Node-center Fallback, Renderer Handle, Port ID

**Renderer Baseline**:
Renderer 最近一次完整重置或连续提交后已经接受的 Document 状态与本地 revision，是判断后续提交是否连续且内容一致的基线。
_Avoid_: Kernel Revision Source, Persistence Version, Collaboration Clock

**Renderer Document Update**:
Runtime 向 Renderer 交付的一次 Document 语义更新，只可能是完整重置或一个已提交变化，不是绘图指令或可写 Document 句柄。
_Avoid_: Draw Command, Document Patch, Renderer Mutation

**Renderer Input**:
Renderer 从后端输入标准化得到的 NodeBraid 交互事实，只包含 NodeBraid 值，不携带原生事件或后端目标对象。
_Avoid_: Native Event, DOM Event, Backend Event

**Pointer Input**:
Renderer Input 中描述一个 Pointer 的 down、move、up 或 cancel 转换及其逻辑坐标、按钮和修饰键事实的成员。
_Avoid_: Pointer Event, Mouse Event, Touch Event

**Active Pointer**:
一个 Renderer Instance 已接受 `pointer.down` 但尚未接受对应 `pointer.up` 或 `pointer.cancel` 的 Pointer；只有 Active Pointer 可以获得 Pointer Capture。
_Avoid_: Hover Pointer, Native Capture State, Drag Session

**Wheel Input**:
Renderer Input 中描述一个 Screen Point 上以逻辑屏幕像素规范化的二维滚轮增量及修饰键事实的成员。
_Avoid_: Wheel Event, Scroll Command, Native Delta

**Keyboard Input**:
Renderer Input 中描述 key down 或 key up、逻辑键值、物理键位、重复状态、可选 IME 组合状态（`isComposing`）与修饰键事实的成员。
_Avoid_: Keyboard Event, Text Input, Shortcut Command

**Renderer Cursor**:
Renderer 契约中受控的窄语义光标值集合（`'default' | 'pointer' | 'grab' | 'grabbing' | 'crosshair' | 'move' | 'not-allowed'`），通过 `CanvasRenderer.setCursor?` 与 `RendererService.setCursor` 表达，不透传任意 CSS 字符串或原生样式对象。
_Avoid_: CSS Cursor String, Native Style Handle, Theme Cursor

**Focus Input**:
Renderer Input 中描述 Renderer Focus 获得或丢失的逻辑转换，不携带原生焦点对象或后端事件。
_Avoid_: DOM Focus Event, Active Element, Keyboard Input

**Input Disposition**:
Renderer Input Subscription 在行为入队前通过同步控制相位产生的 backend-neutral 默认行为决定；任一有效 Disposition 可以请求阻止后端默认动作，其他 listener 不能撤销，但它不携带或暴露原生事件。
_Avoid_: Event.preventDefault, Listener Boolean, Native Event Control

**Input Rejection**:
Interaction 已识别一条 Renderer Input，但因当前 Interaction Mode 为 `'read-only'`、Active Gesture、重复输入、Pointer 所有权或目标能力暂不可用而明确不应用它的结果；它可观察，但不是结构失败或 Gesture Cancellation。
_Avoid_: Ignored Input, Silent Fallback, Input Fault

**Interaction Shortcut Binding**:
一份由 Plugin Activation 拥有、将规范化 Keyboard Input 条件关联到无输入强类型 Command 调用的不可变快捷键贡献；可选 `allowInReadOnly` 默认为 `false` 以便在 `'read-only'` 模式下默认阻断写入快捷键，可选 `allowRepeat` 默认为 `false` 仅在显式为 `true` 时允许键盘长按连发触发。它不直接订阅 Renderer Input、不定义 Command 的稳定行为，相同 Binding 同时只能有一个 Registration，释放时立即停止新匹配并等待已发起调用结束。
_Avoid_: Native Key Listener, Behavior Plugin, Tool Registration

**Renderer Input Subscription**:
以同步 Disposition 控制相位和广度优先行为相位接收 Renderer Input 的可取消观察关系；重入输入的默认动作在其原生 handler 返回前决定，行为仍按规范输入顺序发布。
_Avoid_: Native Listener, Event Queue, Observable Stream

**Pointer Capture**:
Renderer 为一个仍然活跃的 Pointer 保持连续输入归属、直到 release、up 或 cancel 的 NodeBraid 交互控制状态。
_Avoid_: DOM Pointer Capture, Native Capture Handle, Drag State

**Renderer Focus**:
Renderer Target 接收 Keyboard Input 所需的逻辑输入焦点，不等同于暴露后端焦点对象。
_Avoid_: DOM Active Element, Native Focus Handle, Selection Focus

**Hit Result**:
Renderer 按当前已接受的投影 Geometry，对一个 Screen Point 报告的最上层 Canvas、Node、Edge、Edge Endpoint 手柄、Port 或 Connection Anchor 语义目标及其 World Point；Target 外没有 Hit Result，调用方的后端 DOM 或样式不会改变该语义结果。
_Avoid_: Native Target, Event Target, Renderer Object

**Renderer Runtime Plugin**:
把一个 Renderer Factory 与 Kernel、Session 组合起来，拥有 Renderer Instance、状态同步、输入转发和 Activation 清理的 Runtime adapter。
_Avoid_: Renderer Provider, Canvas Renderer, Preset

**Renderer Service**:
Renderer Runtime Plugin 向 Interaction 与只读投影消费者提供的窄 Runtime Service，暴露只读 Projection Snapshot、Projection 订阅、Overlay Geometry 查询、输入观察、命中与 NodeBraid-owned 输入及光标控制（`capturePointer`、`releasePointer`、`focus`、`setCursor`），不暴露渲染状态更新或释放权。
_Avoid_: Canvas Renderer Service, Renderer Host, Mutable Renderer

**Interaction**:
解释 Renderer Input 与 Hit Result，并据此更新 Session 或执行 Command 的画布行为能力。
_Avoid_: Renderer Behavior, Native Event Handler, Direct Document Mutation

**Connection Anchor**:
附着于一个 Node、并以 source 或 target role 参与 Edge Connection 的 Renderer 语义命中目标；无 Port Node 使用 node-level Anchor，Port 命中则以 port-qualified Anchor identity 进入 Interaction，但两者都不是 Document 实体。
_Avoid_: Endpoint Entity, Renderer Handle, Anchor Object

**Connection Rule**:
应用依据候选 Endpoint、当前 CanvasView 和同一 revision 的 PortSnapshot 提供的同步业务判定函数。

**Connection Decision**:
规则返回的允许或拒绝结果；拒绝携带应用提供的原因标识与纯文本消息。

**Connection Feedback**:
Interaction 为当前连接手势提供的只读状态，包括候选有效性与最近一次松手拒绝的原因。

**Connection Gesture**:
从 source Connection Anchor 开始、以瞬态 Connection Preview 评估 target Connection Anchor，并以提交一条 Edge 或取消结束的 Active Gesture。
_Avoid_: Edge, Connection Object, Renderer Drag

**Active Gesture**:
Interaction 当前正在解释的一段连续行为；它由一个 Gesture Pointer 驱动，并在提交稳定结果或取消时结束。
_Avoid_: Active Pointer, Drag Session, Primary Gesture

**Gesture Pointer**:
驱动当前 Active Gesture 的 Active Pointer；同一 Interaction Activation 同时最多只有一个。
_Avoid_: Primary Pointer, Selected Pointer, Captured Pointer

**Gesture Preview**:
Active Gesture 期间由 Interaction 拥有的瞬态候选视图状态，不是 Document 或 Session 的稳定状态。
_Avoid_: Session State, Document Draft, Renderer State

**Connection Preview**:
Connection Gesture 期间表达 source Connection Anchor、当前 Pointer 与可选 target Connection Anchor 有效性的 Gesture Preview；它不是未提交的 Edge。
_Avoid_: Draft Edge, Preview Edge Entity, Renderer Line

**Interaction Projection**:
Interaction 为显示 Gesture Preview 产生的不可变、渲染后端无关语义表示；Renderer 可以持有可重建投影，但不因此拥有 Active Gesture。
_Avoid_: Renderer Snapshot, DOM Overlay, Mutable Gesture State

**Interaction Projection Binding**:
一份 Renderer Activation 内排他替换或清除 Interaction Projection 的有界写权；同一 Renderer 同时最多只有一份。
_Avoid_: Projection Registry, Renderer Handle, Shared Preview Channel

**Transient Path Overlay Projection**:
`InteractionProjection` 中的受控语义瞬态路径变体（`type: 'transient-overlay'`），由若干携带 `kind`、可选 `closed` 与世界坐标 `points` 的路径构成；用于套索选择等自定义工具的瞬态反馈，不引入通用绘图指令，也不参与 Hit Test。
_Avoid_: Drawing Command, Canvas Layer, Freehand Entity

**Interaction Tool**:
在单一 Interaction authority 下通过 Activation-scoped Registration 接入、以互斥模式解释 Renderer Input 的可扩展交互模式；`'select'` 为内置默认工具，外部工具通过按激活周期隔离的 `InteractionToolContext` 中介更新投影、控制 Pointer Capture 并执行 Command 或 Session 更新，不得绕过单一投影绑定或直接订阅 Renderer Input。
_Avoid_: Competing Input Listener, Global Tool Registry, Renderer Tool

**Interaction Tool Service**:
`plugin-interaction` 提供的 Activation-scoped Runtime Service，负责注册/释放 Interaction Tool、切换当前活动工具并提供稳定可订阅的 `InteractionToolSnapshot`；在工具切换、`Escape`、Document `reset` 或注册释放时同步取消活动工具、清空投影、释放该工具捕获的全部指针并回退到 `'select'`。
_Avoid_: Global Mode Store, Tool Broadcast Bus, Second Projection Writer

**Interaction Hover Service**:
`plugin-interaction` 提供的 Activation-scoped 只读 Runtime Service，在单一输入权威下于空闲 `pointer.move` 时通过 `renderer.hitTest` 维护并去重发布不可变 `HoverSnapshot`（当前悬停 `HitResult | null` 与 `ScreenPoint | null`），并在 `pointer.leave`、`focus.lost`、Document `reset`、活动手势期间与释放时清零。
_Avoid_: Hover Store, DOM Hover Listener, Pointer Target Cache

**Interaction Mode**:
Interaction 解释用户输入时的写门控模式（`'edit' | 'read-only'`），默认 `'edit'`；`'read-only'` 模式下允许平移、缩放、选择、框选、全选与显式标记只读安全的快捷键（如复制），同时阻断拖拽、节点缩放、连线、改接、折点编辑、放置节点、删除与默认写入快捷键，但不阻断宿主直接调用 `kernel.transact` 或 `commands.execute`。
_Avoid_: Session Mode, Document Lock, Canvas Readonly Flag

**Interaction Mode Service**:
`plugin-interaction` 提供的 Activation-scoped Runtime Service（`interactionModeService`），提供 `getSnapshot()`、`subscribe(listener)` 与 `set(next)`，用于读取与切换当前 Interaction Mode，不改变 `SessionSnapshot`；从 `'edit'` 切换为 `'read-only'` 时同步取消进行中的编辑手势与待放置态、清空投影并释放指针，同时保留进行中的平移与框选。
_Avoid_: Global Readonly Store, Session Mode Service, Kernel Lock Service

**Auto-Pan**:
`plugin-interaction` 的可选配置能力（`InteractionConfig.autoPan`，默认禁用），在活跃 `node-drag`、`box-selection`、`connection` 与 `edge-reconnection` 手势期间，当指针进入 `renderer.getProjectionSnapshot().targetSize` 的边缘触发区时按接近边缘程度平滑驱动 `session.setViewport` 增量平移，并按更新后的视口同步刷新手势世界坐标与投影；在 `pointer.up`、`pointer.cancel`、`Escape`、`focus.lost`、切 `'read-only'`、切工具或释放时立即停止并清理调度帧。
_Avoid_: Viewport Auto-Scroll, Native Edge Scroll, Renderer Pan Loop

**Axis Lock**:
活跃 `node-drag` 手势期间按住 `Shift`（实时响应 `pointer.move` 与拖拽中途 `ShiftLeft`/`ShiftRight` 按键变化）将节点拖拽位移约束到主轴（`|dx| >= |dy|` 锁 Y 轴位移为 `0`，否则锁 X 轴位移为 `0`）的交互语义；与 `gridSnap` 兼容，被锁定轴保持精确 `basePosition` 不漂移。
_Avoid_: Snap Lock, Orthogonal Mode, Grid Constraint

**Box Selection Mode**:
`InteractionConfig.boxSelection` 配置的框选匹配模式（`'intersect' | 'contain' | 'directional'`，默认 `'intersect'`）与可选边框选开关（`includeEdges`，默认 `false`）；`'directional'` 按左向右拖拽为 `'contain'`、右向左拖拽为 `'intersect'` 切换，`includeEdges: true` 时基于当前 Kernel View 的节点中心与 `edge.waypoints` 折线同步匹配连线。
_Avoid_: Marquee Filter, Renderer Region Query, Preselection Mode

**Resize Handle**:
单选带显式尺寸的 Node 时由 Renderer 在交互层投影的四角语义命中目标（`handle: 'nw' | 'ne' | 'se' | 'sw'`），通过 `HitResult` 的 `'resize-handle'` 变体报告命中事实，并在命中距离打平时让位于 Port 与 Connection Anchor；拖拽超过阈值后产生 `NodeResizeInteractionProjection` 实时预览，松手经 `resizeNodeCommand` 原子提交位置与尺寸，不引入 DOM 反向测量回写。
_Avoid_: Bounding Box Grip, DOM Resizer, Transform Widget

**Projection Baseline**:
Interaction Projection 所依赖的最小稳定状态证据；Node Drag 使用每个 Node 的起点 position，Node Resize 使用目标 Node 的起点 position 与 size，Edge Waypoint Drag 使用目标 Edge 的起点 `baseWaypoints`，Viewport Pan 与 Box Selection 使用起点 Viewport（启用 Auto-Pan 时 Box Selection 仅随自身自动平移同步推进视口基线，外部 Viewport 变化仍判定 stale），Connection Preview 依赖 source 与可选 target Connection Anchor 所属 Node 及对应 Port 定义仍可用，各变体都不把无关的全局 revision 或同节点 `data` 修改当作失效条件。
_Avoid_: Source Revision, Renderer Baseline, Full Session Snapshot

**Effective Renderer State**:
Renderer 当前已接受的 Document、Session 与最新 Interaction Projection 合成的语义状态，用于显示、命中、输入坐标转换、Renderer Projection Snapshot 与 Overlay Geometry 计算。
_Avoid_: Renderer Snapshot, Document State, Gesture State

**Renderer Projection Snapshot**:
Effective Renderer State 在某一时刻的不可变、引用稳定读取表示，包含当前有效 Viewport、Target 逻辑尺寸、可见 World Rect、Document revision 与是否处于活跃交互预览的 `interactive` 标志，不携带后端 DOM 或场景句柄。
_Avoid_: Session Snapshot, DOM Bounds, Render Frame State

**Overlay Anchor Target**:
用于查询外部浮层锚点几何的后端无关语义目标，按 `node`、`edge-label` 或 `port` 标识实体，不引用后端元素或图形对象。
_Avoid_: DOM Element Target, Scene Node Handle, Overlay Anchor Element

**Overlay Geometry**:
Renderer 按当前 Effective Renderer State 为一个 Overlay Anchor Target 计算出的不可变定位结果，包含世界坐标与 Target-local 逻辑屏幕坐标下的边界矩形、锚点位置以及与当前可见视口相交的 `visible` 标志。
_Avoid_: Bounding Client Rect, DOM Layout Box, Renderer Widget Bounds

**Decoration**:
与 Document、History、Session 及独占 Interaction Projection 完全解耦的非持久化运行态视觉修饰语义（实体级状态／受管类名／高亮色／徽标／边动画，以及非交互世界坐标光标或徽标），不进入序列化或撤销栈，也不触发自定义 Node 内容子树重建或参与命中测试。
_Avoid_: Node Data State, Interaction Projection, Persistent Style

**Decoration Layer Binding**:
由领域或运行态贡献者通过 `RendererService.registerDecorationLayer()` 在一次 Activation 内获取的具名写句柄，用于按层增量发布或清空该贡献者的 `DecorationLayerInput`，并可独立释放或在 Activation 结束时自动清理。
_Avoid_: Global Decoration Store, Exclusive Projection Binding, Theme Registry

**Decoration Snapshot**:
由 `RendererService` 按注册顺序聚合所有活跃非空装饰层产出的不可变只读投影，携带单调递增 `revision` 与规范排序实体条目的 `layers`，通过可选 `CanvasRenderer.updateDecorations?` 交付后端，并支持只读读取与订阅。
_Avoid_: Document Snapshot, Session Snapshot, Renderer Scene

**Renderer Sync Failure**:
Renderer Runtime 在一次状态同步失败及其唯一完整恢复也失败后进入的终态；该 Activation 不再发布 Input 或接受交互控制。
_Avoid_: Temporary Renderer Error, Retry State, Interaction Cancellation

**Additive Modifier**:
Interaction 中表示成员资格切换的输入修饰语义；Shift、Meta 或 Control 任一按下时成立，Alt 不属于该语义。
_Avoid_: Platform Command Key, Range Selection Modifier, Alt Modifier

**World Rect**:
世界坐标中的方向无关轴对齐矩形，以左上角位置和非负宽高表达，不携带 DOM、SVG 或其他 Renderer handle。
_Avoid_: DOMRect, SVG Rect Element, Drag Bounds

**World Bounds**:
世界坐标中的轴对齐闭区间包围盒，以有限数值 `minX <= maxX`、`minY <= maxY` 表达，用作空间索引与区域查询的几何边界；它不包含 Renderer 或 DOM handle。
_Avoid_: DOMRect, ClientRect, Viewport Bounds

**Spatial Index**:
位于 Document 权威状态之外、后端无关的增量 AABB 空间检索结构，按唯一 ID 索引 `WorldBounds` 并始终以规范 ID 升序返回与闭区间相交的候选集合；它只作为派生加速层，不改变权威图状态或命中语义。
_Avoid_: Kernel Spatial Store, Scene Graph, Hit-Test Authority

**Viewport Culling**:
Renderer Provider 显式开启的可选显示优化模式，仅将包围盒与有效可视世界矩形（含以 Target 局部逻辑 CSS 像素度量并按 `overscan / zoom` 换算的外扩余量）相交的实体投影挂载到后端视图树；它不改变权威 Document、Session、空间索引、Hit Test 或 Overlay Geometry 语义。
_Avoid_: Document Filtering, Virtual Graph, Spatial Query Mode

**Box Selection**:
从空白 Canvas 开始、以瞬态 World Rect 表达候选范围，并在结束时选择与该范围相交 Node 的 Active Gesture；它不选择 Edge、Port 或 Connection Anchor。
_Avoid_: Lasso, Marquee State, Preselection

**Node Drag**:
为一个或多个已选 Node（交互拖拽启动时自动展开并去重包含其全部传递子孙闭包，而 `moveNodesCommand` 编程调用保持显式）产生绝对候选 World position，并以稳定 Document 结果或取消结束的 Active Gesture。
_Avoid_: Node Transaction, Renderer Drag, Position Stream

**Viewport Pan**:
根据 Gesture Pointer 的 Screen Point 位移产生候选 Viewport，并以稳定 Session 结果或取消结束的 Active Gesture。
_Avoid_: Canvas Drag, Renderer Translation, Document Pan

**Stale Gesture**:
起点的 Document 或 Session 证据已不再与当前稳定状态一致、因而其 Gesture Preview 不能作为当前结果接受的 Active Gesture。
_Avoid_: Old Pointer, Stale Renderer, Rebased Gesture

**Move Nodes Command**:
仅在每个目标 Node 的当前 position 与声明起点一致时，原子提交所有绝对目标 position 的强类型 Command。
_Avoid_: Move Delta, Drag Commit, Position Patch

**Create Node Command**:
以应用提供的完整 Node 值，在一个同步 Transaction 中新增实体并返回 Commit 的强类型 Command；它不改变 Selection。
_Avoid_: Node Factory, Direct UI Write

**Update Node Data Command**:
仅在目标仍与编辑起点的精确 Node 值相同时，原子替换其不透明 data 的强类型 Command。
_Avoid_: Node Patch, Field Merge, Global Revision Lock

**Update Edge Data Command**:
仅在目标仍与编辑起点的精确 Edge 值相同时，原子替换其不透明 data 并保留其余字段的强类型 Command；`Object.is` 净零返回 `null`，不改变 Selection。
_Avoid_: Edge Patch, Field Merge, Global Revision Lock

**Group Bounds**:
根据带尺寸成员 Node 与可选内边距计算出的不可变世界坐标 `{ position, size }` 几何结果，供应用构造分组容器 Node。
_Avoid_: Container Node, Group Layout, World Rect

**Group Nodes Command**:
仅在目标成员、跨层依赖祖先与可选容器父级与 `evidence` 精确同源、容器 ID 未使用且不成环时，在一个同步 Transaction 中新增容器并仅将成员集合顶层根节点的 `parentId` 设为该容器的强类型 Command；保留成员内部既有子分组，不改变 Selection。
_Avoid_: Flatten Group, Selection Group Wrapper, Global Revision Lock

**Ungroup Node Command**:
仅在容器、直接子节点闭包与关联边闭包与 `evidence` 精确同源时，将直接子节点提升到容器的 `parentId`（或根级）并保持绝对世界坐标不变，按 `removeIncidentEdges` 处理容器关联边并在同一 Transaction 中移除容器的强类型 Command。
_Avoid_: Cascade Delete Group, Relative Rebase, Flatten Subtree

**Reparent Nodes Command**:
仅在目标 Node 与可选目标父节点与 `evidence` 精确同源且实时父子关系无环时，原子更新目标 Node 的 `parentId` 并保持绝对世界坐标不变的强类型 Command；净无变化返回 `null`。
_Avoid_: Move Node, Relative Reparent, Tree Patch

**Node Placement**:
一次由应用开始、在有效画布落点创建并选中 Node，或显式取消、失败结束的交互请求。
_Avoid_: Tool Registry, Node Draft, Drop Import

**Create Edge Command**:
仅在完整 Edge 与 source、target Connection Anchor 证据一致，且所需 Node、Port 定义与 Edge ID 仍可用时，原子提交该 Edge 的强类型 Command。
_Avoid_: Edge Factory, Direct Edge Write, Connection Commit

**Reconnect Edge Command**:
仅在目标 Edge 仍与起点 source、target Endpoint 一致，且至多更改一端并满足目标 Node、Port 定义与 Connection Rule 时，在一个同步 Transaction 中保留 Edge ID、type、data 与另一端并替换连接的强类型 Command。
_Avoid_: Rewire Patch, Edge Recreate, Delete-and-Create

**Port Capability**:
由专用 Runtime Plugin 提供、在 Activation 生命周期内注册 Port Contribution，并针对已提交 Node 值解析确定性 Port Snapshot 的窄能力。
_Avoid_: Port Entity Store, Generic Registry, Tool Registry

**Delete Selection Command**:
将一份 Selection 中显式选中的 Edge，以及显式选中 Node、其全部传递子孙 Node 闭包与对应全部 incident Edge，作为一个原子、可撤销的 Document 变化提交。
_Avoid_: Direct Delete, Soft Delete, Cascade Tool

**Stale Selection**:
Delete Selection Command 的目标实体、传递子孙闭包或 incident Edge 闭包已不再与发起删除时的证据一致，因而不能把原意图安全应用到当前 Document。
_Avoid_: Stale Gesture, Global Revision Conflict, Missing Selection

**Duplicate Selection**:
一项公开且可独立安装的 NodeBraid Plugin 能力，复制精确选中的 Node 及其内部 Edge，并在一个同步 Transaction 成功后将原 Selection 成员映射到副本；被复制 Node 的 direct parent 同样被复制时重映射到副本，否则保留原 parent，仅选择 Edge 时没有可复制子图，Selection 不进入 History。
_Avoid_: Copy/Paste, Canvas Fragment, Interaction Config

**Duplicate Selection Command**:
以当前 Selection 为执行起点、返回 `CanvasCommit | null` 的无输入强类型 Command；其所属 Plugin 同时拥有状态证据捕获、Document 提交与后续 Session Selection 更新，Registration 随 Plugin Activation 的可用性建立和释放。
_Avoid_: Shortcut Handler, Direct Clone, Clipboard Command

**Duplicate ID Materializer**:
应用提供的一次性同步完整映射，为规范排序的每个源 Node 与源 Edge 分别产生恰好一个新的同类 ID；它不选择源实体，也不构造或改写副本实体，输出顺序不承载语义。
_Avoid_: ID Factory, Entity Factory, Canvas Fragment Materializer

**Stale Duplicate**:
Duplicate Selection 捕获的 Selection、源 Node identity、内部 Edge identity 或内部 Edge 闭包已不再与当前稳定状态一致，因而不能安全创建副本或覆盖较新的 Selection；无关 Commit 与外部 incident Edge 不属于该冲突。
_Avoid_: Stale Gesture, Stale Selection, Global Revision Conflict

**Canvas Fragment**:
从一份已提交 Document 捕获的不可变内存子图，包含精确 Node 集合、内部 Edge 闭包与原 Selection 成员；它保留不透明领域 data 值，但不是持久化或跨版本兼容的 Serialized Document。
_Avoid_: Serialized Document, Clipboard Text, Deep-cloned Graph

**Clipboard Copy**:
把 Command 开始时捕获的一份 Canvas Fragment 交给应用拥有的文本表示并写入外部 Clipboard 的行为；之后的 Document 或 Selection 变化不会改写已经捕获的内容。
_Avoid_: Duplicate Selection, Live Selection Export, In-memory Fallback

**Clipboard Cut**:
先捕获并成功写入当前选中子图的 Canvas Fragment 到外部 Clipboard，再在同一快照目标证据守卫下通过单次原子 Kernel Transaction 删除选中 Node 及其完整 incident Edge 闭包并清空 Selection 的可单步撤销剪切行为；写入失败或中止时不修改 Document 或 Selection。
_Avoid_: Delete Then Copy, Unconditional Cut, In-memory Cut Buffer

**Clipboard Paste**:
从外部 Clipboard 读取一份应用解释后的 Canvas Fragment，以应用提供的新 ID 在当前 Document 中创建副本，并选择对应的新实体的行为。
_Avoid_: Document Import, History Replay, Clipboard Restore

**Layout Engine**:
根据已提交的画布图计算候选布局、但不修改 Document 的能力。
_Avoid_: Layout Writer, Auto-layout Transaction, Graph Mutator

**Layout Request**:
一次布局计算意图，将全量或增量模式、可选子集范围与端口投影开关、固定 Node 约束以及某个 Layout Provider 的类型化配置组合起来。
_Avoid_: Layout Command, Layout Transaction, Layout Job

**Layout Input**:
从一个已提交 Canvas View 规范化得到的不可变、Provider-neutral 布局图投影，可按需包含父子层级 `parentId`、节点端口方位顺序、边端口引用与局部子集标记。
_Avoid_: Canvas View, Layout Snapshot, Kernel Query

**Layout Proposal**:
一次 Layout Engine 基于一个已提交 revision 产生的、精确覆盖输入 Node 的候选位置集合，并可按需附带复合容器自适应 `sizes` 与候选边 `edgeWaypoints`；它不是已提交变化，也不表达任意实体补丁。
_Avoid_: Layout Patch, Change Set, Positioned Document

**Layout Provider**:
基于一种具体布局算法或引擎实现 Layout Engine 的角色。
_Avoid_: Layout Plugin, Default Layout, Algorithm Registry Entry

**Layout Capability**:
Layout Provider 对 incremental、Fixed Node、自环、嵌套复合图、局部子集、Port 约束或边折点路由等可选布局语义的显式支持声明，可按具体配置通过 `resolveCapabilities` 精确解析。
_Avoid_: Provider Registry, Silent Fallback, Feature Guess

**Subset Layout**:
仅针对选定非空 Node 子集及其内部父子关系与两端均在子集内的 Edge 执行的局部布局；子集外 Node 与跨边界 Edge 保持原坐标与原属性不变。
_Avoid_: Partial Document Mutation, Incremental Layout, Hidden Node Layout

**Incremental Layout**:
对整张布局图重新计算，同时将非固定 Node 的现有位置视为尽量减少移动的软约束。
_Avoid_: Partial Layout, New-node-only Layout, Cached Layout

**Fixed Node**:
在布局计算中必须保持原有绝对世界坐标的 Node；它仍参与布局约束并出现在 Layout Proposal 中。
_Avoid_: Pinned Node, Anchor Node, Excluded Node

**Command**:
安装到一个 Canvas Runtime、由强类型身份标识并可执行同步或异步准备工作的行为定义；它通过所属 Plugin 已声明的 Runtime Service 提交最终状态变化。
_Avoid_: Action, Event Handler, Kernel Operation

**Command Service**:
一次 Activation 内负责注册、查找、执行和释放 Command 的 Runtime Service，不拥有 Kernel、Session 或其他状态能力。
_Avoid_: Global Command Registry, Command Bus, Action Store

**History**:
一次 Activation 内按提交顺序保留可撤销与可重做 Document 变化的画布能力。
_Avoid_: Command Log, Document Backup, Persistent Timeline

**History Entry**:
由一个或多个连续合并的 Recordable Commit 的 Change Set 折叠而成的最小可逆 Document 变化单元；其中的领域 `data` 继承 Kernel 的不可变值与 `Object.is` 相等约定，净零折叠会被移除。
_Avoid_: Command Entry, Snapshot Copy, Undo Action

**Recordable Commit**:
History 应当建立 History Entry 的 Canvas Commit；包括当前 Activation 观察到的所有非 Replay、非 Baseline 且未被 `shouldRecord` 过滤的 Commit。
_Avoid_: User Commit, Command Commit, Ordinary Commit

**Replay Commit**:
History 为撤销或重做 History Entry 而产生的新 Canvas Commit，其 revision 继续单调递增。
_Avoid_: Restored Commit, Reverted Revision, Rollback Commit

**History Snapshot**:
History 在当前状态下是否可撤销、可重做、栈深度计数及相对保存点脏状态的稳定不可变读取表示（`{ canUndo, canRedo, undoCount, redoCount, isDirty }`）。
_Avoid_: History Stack, Entry List, Mutable History State

**History Service**:
一次 Activation 内提供 History Snapshot 稳定读取与变化订阅的窄 Runtime Service，不另行提供撤销、重做或保存点写入口。
_Avoid_: Undo Manager, History Controller, History Command Bus

**History Baseline**:
一次 History Activation 开始记录，或显式成功重建记录起点时的 Kernel revision；更早的 Canvas Commit 不形成当前 History Entry。
_Avoid_: Initial Snapshot, Restored History, Revision Zero

**Baseline Commit**:
一次显式建立新 History Baseline 的成功 Transaction 所产生的 Canvas Commit；它替换历史起点，自身不成为可撤销 Entry，revision 继续单调递增。
_Avoid_: Replay Commit, Ignored Commit, Restored Revision

**History Group**:
一次 History Activation 内由显式 `begin(options?)`/`close()` 引用计数界定的连续 Recordable Commit 分组，将分组内的净变化折叠为单个 History Entry（支持通过 `options.mergeRevision` 续接未封口且修订版精确匹配的栈顶条目而无须跨空闲时间持锁）；打开期间拒绝撤销、重做与重建 Baseline。
_Avoid_: Transaction Batch, Macro Command, Nested Undo Stack

**History Group Service**:
一次 Activation 内独立于只读 History Service 的分组与封口 Runtime Service，提供显式 History Group 与打断自动合并链的 `seal()` 能力，不暴露栈内容或 Session 依赖。
_Avoid_: Undo Manager, History Controller, Session Grouping Service

**History Savepoint**:
一次 History Activation 内由初始 Baseline、`establishHistoryBaselineCommand` 或显式 `markSaved()` 标定的干净参考位置，用于判定当前文档相对上次保存是否处于脏状态（`isDirty`）；若因分叉写入、分组原地折叠或 `maxEntries` 淘汰而不可达，则在重新标记或重建 Baseline 前保持脏状态。
_Avoid_: Saved Revision, Document Checkpoint, Persistence Cursor

**History Savepoint Service**:
一次 Activation 内独立于只读 History Service 的保存点标记 Runtime Service（`markSaved(): void`），用于声明当前已观察状态为干净保存点并封口栈顶条目，不暴露栈内容或持久化逻辑。
_Avoid_: Save Manager, Persistence Service, Dirty State Controller

**Node Arrangement**:
由 `@nodebraid/plugin-arrange` 提供的纯节点对齐/等距分布规划（`planNodeArrangement`）与原子命令（`arrangeNodesCommand` / `arrangePlugin`），覆盖 6 向对齐与 2 向等距分布，自动按顶层选中祖先向传递子孙联动位移并避免双重偏移，受可选只读交互模式门控。
_Avoid_: Auto Layout, Layout Engine, Selection Transform

**Arrow Nudge**:
由 `@nodebraid/plugin-arrange` 的 `createArrowNudgePlugin` 提供的方向键微调快捷键能力，通过 `interactionShortcutService` 绑定 `Arrow*` / `Shift+Arrow*`（`allowRepeat: true`），支持可配置步长、可选跟随 `gridSnapService`、可选经 `historyGroupService` 按时间窗口合并为单步 Undo/Redo，并同步联动嵌套子孙且受只读门控。
_Avoid_: Keyboard Drag, Shortcut Hack, Step Layout

**Offscreen SVG / PNG Export**:
由 `@nodebraid/renderer-svg` 提供（并由 `@nodebraid/core` 仅再导出快照导出契约）的离屏快照渲染能力（`exportSvgSnapshot` / `exportPngSnapshot`），直接基于 `CanvasView` 与可选 `PortSnapshot`、`SvgEdgeConfig`、`createNodeContent` 生成独立 SVG 字符串或高分辨率 PNG，不依赖实时 Renderer DOM，因此在开启 `viewportCulling` 时仍完整导出全部屏内外节点、嵌套容器与连线。
_Avoid_: DOM Screenshot, Live SVG Clone, Canvas Recording

**Keyboard Navigation**:
由 `@nodebraid/plugin-interaction` 提供的无鼠标画布遍历与激活能力（`InteractionConfig.keyboardNavigation`）：按确定规范顺序（Node 按 canonical `NodeId` 升序，随后 Edge 按 canonical `EdgeId` 升序）响应 `Tab` / `Shift+Tab` 移动单选焦点（空图不拦截 `Tab` 避免焦点陷阱），并通过 `Enter` 对当前单选实体触发语义激活（发出 `entityActivated` 诊断事件并调用可选 `onActivate` 回调）；默认启用且可被自定义快捷键覆盖或显式关闭。
_Avoid_: DOM Focus Ring Traversal, Tabindex Graph, Built-in Editor Trigger

**Zoom Shortcuts**:
由 `@nodebraid/plugin-interaction` 提供的标准视口缩放快捷键能力（`InteractionConfig.zoomShortcuts`）：响应 `Mod+=`/`+`、`Mod+-`、`Mod+0` 与 `Mod+1` 执行以视口中心为锚点的放大、缩小、重置 100% 与适应视图，复用 `sessionService` 视口边界与约束，支持在 `'edit'` 与 `'read-only'` 模式下运行并可配置禁用或自定义覆盖。
_Avoid_: Browser Page Zoom, Renderer Zoom Handler, Viewport Command Bus

**SVG Accessibility Contract**:
由 `@nodebraid/renderer-svg` 提供的可配置、可回滚 ARIA 无障碍投影契约（`SvgRendererConfig.accessibility` / `SvgAccessibilityConfig`）：默认在根 `<svg>` 维护 `tabindex="0"`、`role="application"` 与 `aria-label="Canvas"`，为节点（`role="group"`）、连线（`role="img"`）与端口生成实例隔离的稳定 DOM `id`、`aria-label` 与 `aria-selected`，在选区变化、`viewportCulling` 与 `reset` 时同步维护无悬空引用的 `aria-activedescendant`，并支持可选隐藏 `aria-live="polite"` 状态播报区域。
_Avoid_: Screen Reader Plugin, Global ARIA Registry, Accessibility Overlay

**Cross-Document Clipboard Nesting Policy**:
由 `@nodebraid/canvas-fragment` 与 `@nodebraid/plugin-clipboard` 提供的嵌套子树捕获与跨文档物化契约：支持 `includeDescendants`（默认 `false`）自动纳入选中祖先的传递子孙闭包、`missingParentPolicy: 'reject' | 'detach'`（默认 `'reject'`；`'detach'` 在目标文档与当前 Fragment 均缺失父节点时剥离 `parentId` 成为根节点）以及接收完整新旧 `nodeIdMap`/`edgeIdMap` 的 `transformNodeData` / `transformEdgeData` 钩子，保持单事务提交与单步 Undo/Redo。
_Avoid_: Implicit Parent Auto-Create, Lossy Clipboard Fallback, Post-Commit ID Patch

**Magnetic Connection & Workflow Drop Target**:
由 `@nodebraid/interaction-api`、`@nodebraid/plugin-interaction` 与渲染器协同提供的工作流连线与拖放契约：`InteractionConfig.connection` 支持屏幕像素级 `magneticRadius`（按 `PortRole` 与 `connectionRule` 吸附最近合法端口且不被近处不兼容端口遮蔽）及非只读 `onDropOnCanvas` 空白画布释放回调；`InteractionConfig.nodeDrop` 支持 `reparentToGroup`（单事务原子更新 `position + parentId`，含防环与陈旧守卫）与单节点 `onDropOnEdge` 回调，并通过 `NodeDragInteractionProjection.dropTarget` 在 `interactionLayer` 渲染可回滚的非交互 `data-nodebraid-drop-target` 高亮。
_Avoid_: Renderer-Owned Reparenting, Silent Connection Drop, Two-Transaction Drag Commit
