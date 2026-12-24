---
status: accepted
---

# 增强跨文档剪贴板子节点粘贴策略与工作流连线/分组拖拽体验

本决定在 `@nodebraid/canvas-fragment`、`@nodebraid/plugin-clipboard`、`@nodebraid/interaction-api`、`@nodebraid/plugin-interaction`、`@nodebraid/preset-basic`、`@nodebraid/renderer-svg` 与 `@nodebraid/renderer-canvas2d` 中增强跨文档剪贴板嵌套处理、工作流连线磁吸与空白画布释放回调，以及节点拖拽投放目标检测、分组原子 Reparent 与连线插点扩展点。

此前，嵌套分组与工作流编排存在三处高影响断点：

- 跨文档粘贴分组子节点时，`materializeCanvasFragment` 原样保留外部 `parentId`，粘贴到不含该父节点的文档会直接报 `TARGET_CONFLICT`；同时复制未自动包含未选中子孙节点，且物化阶段未提供携带完整新旧 ID 映射表的数据转换钩子。
- 连线拖拽仅依赖直接 `hitTest`，近处不兼容端口会遮蔽稍远兼容端口；从合法源端拖至画布空白处释放时直接取消，缺少快捷建点并连接的扩展点。
- 拖拽节点进入/移出分组容器或拖至已有连线上时缺少实时投放目标投影高亮、原子 `position + parentId` 更新与拆边插点回调。

## 决策

1. **跨文档剪贴板嵌套策略与引用重写（`@nodebraid/canvas-fragment` + `@nodebraid/plugin-clipboard`）**：
   - `captureCanvasFragment(view, selection, options?)` 新增可选 `CaptureCanvasFragmentOptions`（`includeDescendants?: boolean`，默认 `false` 保持向后兼容）。启用时自动扩展选中祖先的传递子孙闭包并纳入闭包内全部连线与选区节点集合。
   - `materializeCanvasFragment(fragment, materialization, offset, options?)` 新增可选 `MaterializeCanvasFragmentOptions`：
     - `missingParentPolicy?: 'reject' | 'detach'`（默认 `'reject'`）：当为 `'detach'` 时，指向当前 Fragment 与 `existingParentIds` 之外的缺失外部 `parentId` 被剥离为根节点（`parentId` 省略）；若外部父节点存在于 `existingParentIds` 则继续保留。
     - `transformNodeData?: (node, context) => unknown` 与 `transformEdgeData?: (edge, context) => unknown`：接收完整的新旧 `nodeIdMap` 与 `edgeIdMap`，供应用安全重写业务 `data` 中的内部或外部 ID 引用；若回调抛错，以 `CanvasFragmentError('INVALID_MATERIALIZATION')` 失败且不提交部分状态。
   - `CreateClipboardPluginOptions` 透传 `includeDescendants`、`missingParentPolicy`、`transformNodeData` 与 `transformEdgeData`；粘贴在单次原子 Kernel Transaction 中完成，保持单步 Undo/Redo。

2. **工作流连线磁吸与空白画布释放扩展点（`@nodebraid/plugin-interaction` + `@nodebraid/preset-basic`）**：
   - `InteractionConfig.connection` 新增可选配置：
     - `magneticRadius?: number`（屏幕像素半径，有限非负数，默认 `0` 关闭）：在连线或改接边拖拽未直接命中合法端口时，在半径内按 `PortRole`、非自环约束与 `connectionRule` 筛选最近的合法端口或节点级连接锚点自动吸附，不被更近的不兼容端口遮蔽；若半径内无合法候选，则保留直接命中的拒绝反馈原因。
     - `onDropOnCanvas?: (context: ConnectionCanvasDropContext) => void`（仅非只读模式）：从合法源端拖至画布空白处释放且未吸附到任何目标锚点时，若源端仍有效则触发回调并传递 `source`、`worldPoint`、`screenPoint` 与 `modifiers`（回调异常通过 `diagnostics.reportFault` 隔离）。

3. **工作流拖放目标检测、分组原子 Reparent 与连线投放回调（`@nodebraid/interaction-api` + `@nodebraid/plugin-interaction` + `@nodebraid/renderer-svg` + `@nodebraid/renderer-canvas2d`）**：
   - `NodeDragInteractionProjection` 新增可选只读字段 `dropTarget?: NodeDragDropTarget`（`{ type: 'group'; nodeId } | { type: 'edge'; edgeId }`）。
   - `InteractionConfig.nodeDrop` 新增可选配置：
     - `reparentToGroup?: { enabled: boolean; isGroupNode?: (node: Readonly<CanvasNode>) => boolean }`：启用时检测拖拽指针所在的最深合法分组容器（默认判定 `node.type === 'group'` 或已有子节点；自动排除拖拽集合自身及其传递子孙以防环）。进入新分组时发布 `{ type: 'group', nodeId }` 投影高亮；松手时通过 `moveNodesCommand` 在单次原子事务内同步更新 `position` 与 `parentId`（含 `basePosition` 与 `baseParentId` 陈旧守卫、提交期防环校验与单步 Undo/Redo）；移出当前父容器至画布空白处时原子剥离 `parentId` 成为根节点。
     - `onDropOnEdge?: (context: NodeEdgeDropContext) => void`：单节点拖拽靠近非关联已有连线时发布 `{ type: 'edge', edgeId }` 投影高亮；松手且 `moveNodesCommand` 成功提交后触发回调（传递 `nodeId`、`edgeId`、`worldPoint`、`screenPoint`、`modifiers`），交由应用执行拆边插点。
   - `@nodebraid/renderer-svg` 在 `interactionLayer` 消费 `dropTarget` 渲染非交互目标高亮（`data-nodebraid-drop-target="group" | "edge"` 与 `data-nodebraid-drop-target-id`，`pointer-events="none"`），参与既有 DOM 变更日志原子回滚并在松手、取消、陈旧、重置与 `dispose()` 时彻底清理；`@nodebraid/renderer-canvas2d` 同步校验 `dropTarget` 结构与文档兼容性。

4. **公开 Facade 与文档**：
   - `@nodebraid/core` 自动再导出上述所有新增类型；`CONTEXT.md`、相关包 README 与 `website/` 中英文文档同步更新。

## 后果

- 跨文档剪贴板粘贴与分组子树复制粘贴无需上层手工剥离 `parentId` 或二次事务重写 `data`，默认配置保持 100% 向后兼容。
- 工作流编辑器可直接通过配置开启端口磁吸、拖线空白建点、拖入/移出分组容器与拖点拆边插点，所有写操作仍严格经由既有单事务 Command 与 History 边界。
