---
status: accepted
---

# 支持 `parentId` 嵌套层级的 SVG 分层渲染、深度感知命中、联动拖拽与级联删除

本决定修订 [ADR-0050](./0050-publish-a-stable-svg-dom-seam.md)、[ADR-0053](./0053-hit-test-semantic-svg-geometry.md) 与 [ADR-0072](./0072-guard-selection-deletion-with-target-evidence.md)，同时严格保持 [ADR-0012](./0012-keep-domain-data-opaque-to-kernel.md) 的不透明领域数据边界、[ADR-0093](./0093-own-node-grouping-commands-in-dedicated-plugin.md) 的绝对世界坐标与显式分组命令分工，以及无 `parentId` 扁平图的 100% 既有 DOM 顺序与交互行为不变。

在 Kernel 与 Document 已支持 `CanvasNode.parentId` 后，嵌套分组图存在三类断层：字典序靠后的父容器会盖住字典序靠前的子节点且不透明容器背景遮挡内部连线；点击容器内子节点、端口或内部连线会被容器矩形拦截；拖拽父节点时子节点滞留原地；删除选中父节点因残留子节点引用而被 Kernel 以 `MISSING_PARENT` 拒绝。

## 决策

1. **SVG 分层渲染与节点层级属性（修订 ADR-0050）**：
   - `@nodebraid/renderer-svg` 依据完整已提交 Document 计算每个 Node 的祖先深度 `ancestryDepth`（根节点为 `0`）以及容器身份（在完整 Document 中至少拥有一个直接子 Node 即为容器节点；该身份由图拓扑决定，不受 `viewportCulling` 裁剪影响）。
   - 每个已挂载 Node 元素均输出 `data-nodebraid-depth`（十进制非负整数字符串），并在 `node.parentId !== undefined` 时输出 `data-nodebraid-parent-id`（无 `parentId` 时移除或省略该属性）。
   - 当 Document 不含任何 `parentId`（扁平图）时，投影根下保持既有三层结构 `[.nodebraid-renderer-svg__edges, .nodebraid-renderer-svg__nodes, .nodebraid-renderer-svg__interaction]` 与规范 ID 升序排列完全不变。
   - 当 Document 存在嵌套层级时，投影根在 `edgesLayer` 之前挂载容器层 `.nodebraid-renderer-svg__containers`，形成四层绘制顺序：`containersLayer -> edgesLayer -> nodesLayer -> interactionLayer`。
     - 所有容器节点挂载于 `containersLayer`，所有叶节点挂载于 `nodesLayer`；两层内均按 `(ancestryDepth asc, canonical id asc)` 排列，并继续保持既有 `nodebraid-renderer-svg__node` 类名、`data-nodebraid-node-id`、`data-nodebraid-selected` 与可选自定义内容（[ADR-0086](./0086-own-custom-svg-content-with-provider-geometry.md)）契约。
     - 连续 `commit` 导致节点在叶节点与容器之间转换、增删子孙或重设父级（含级联深度变化）时，原地保留存活 Node 的外层 DOM 元素身份与内容子树，仅更新层级属性并在两层间原子迁移或重排；扁平图与嵌套图互转同步挂载或移除 `containersLayer`，全部纳入 `DomMutationJournal` 原子回滚。
     - 启用 [ADR-0117](./0117-add-opt-in-svg-viewport-culling.md) `viewportCulling` 时，可见容器与叶节点分别按 `(ancestryDepth asc, canonical id asc)` 增量挂载与卸载，`node-drag` 预览、`resolveOverlayGeometry` 与回滚保持一致。

2. **深度感知命中测试（修订 ADR-0053）**：
   - `hitTest` 的命中优先级与视觉绘制顺序严格一致：
     1. Port / Connection Anchor 与已选 Edge 端点手柄（保持既有最近屏幕距离优先与 `connectionAnchorHitTolerance` 语义；精确同距平局时叶节点优先于容器节点、深度更深优先于更浅、规范 ID 逆序打破平局）。
     2. 叶节点矩形（按 `(ancestryDepth desc, canonical id desc)` 命中）。
     3. Edge 几何与容差命中（保持既有路由几何最近距离或直线逆规范 ID 语义），使容器内部连线不会被容器背景遮挡。
     4. 容器节点矩形（按 `(ancestryDepth desc, canonical id desc)` 命中），使内层子容器优先于外层祖先容器。
     5. Canvas。
   - 扁平图不存在容器节点且所有节点深度均为 `0`，命中顺序与结果与 ADR-0053 100% 等价。

3. **嵌套联动拖拽与陈旧手势取消（`@nodebraid/plugin-interaction`）**：
   - Select 模式在 `pointer.down` 启动 Node Drag 手势时，依据当前 `CanvasView` 与 `@nodebraid/kernel` 的 `getNodeDescendants`，将选中（或命中）的种子 Node 集合展开为包含自身及全部传递子孙的闭包，去重后按规范 `NodeId` 升序排列，保证同时选中父与子节点时每个 Node 仅位移一次、零双重偏移。
   - 展开后的完整闭包统一通过 `NodeDragInteractionProjection` 实时预览（含内部双端同时移动 Edge 的 `waypoints` 平移与 Grid Snap 相对锚点一致偏移），并在 `pointer.up` 时通过单次 `moveNodesCommand`（携逐节点 `basePosition` 守卫）原子提交，天然支持一步 Undo/Redo 恢复整棵子树。
   - `moveNodesCommand` 编程调用保持显式语义，不隐式扩展子孙节点。
   - Node Drag 手势记录全部拖拽节点的初始 `basePosition` 与 `baseParentId`；拖拽期间若外部 Commit 删除任意拖拽节点、改变任意拖拽节点的 `position` 或 `parentId`，或在任意拖拽节点下新增／移入不在当前拖拽闭包中的子节点，立即将手势取消为陈旧手势（`reason: 'stale'`）并清理预览。

4. **父节点选择级联删除与同源性守卫（修订 ADR-0072）**：
   - `deleteSelectionCommand` 根据单次捕获的 `evidence` Snapshot，将 `selection.nodeIds` 展开为包含自身及全部传递子孙的规范排序去重闭包，并收集显式选中的 Edge 以及与该节点闭包任一节点关联的全部 incident Edge 闭包。
   - 在单次同步 `kernel.transact` 中对完整级联闭包执行精确源实体身份守卫（不使用全局 revision 锁）：
     - 闭包中每个 Node（含显式选中节点与全部传递子孙）均须与 `evidence` 保持严格同一引用身份（`===`）；
     - 闭包中每个 Node 的当前直接子节点 ID 列表与当前 incident Edge ID 列表均须与 `evidence` 完全一致（防止并发新增／移入未见子节点或新关联边被误删或触发 `MISSING_PARENT`）；
     - 闭包中每条待删 Edge 均须与 `evidence` 保持严格同一引用身份。
     - 任一守卫不匹配即抛出 `InteractionError('STALE_SELECTION')`，保持 Document、Selection 与 History 不变。
   - 守卫全部通过后，在同一原子 Transaction 内先按规范 ID 顺序移除全部待删 Edge，再按规范 ID 顺序移除全部待删 Node，支持一步 Undo/Redo 完整恢复整棵子树与所有关联边。若应用意图删除容器但保留子节点，继续显式调用 [ADR-0093](./0093-own-node-grouping-commands-in-dedicated-plugin.md) 的 `ungroupNodeCommand`。
