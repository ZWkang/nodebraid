---
title: Interactive Example
description: 在本地启动完整的 NodeBraid Basic SVG 开发者参考应用。
---

# Interactive Example

NodeBraid 的私有 Examples Application 使用 React、TanStack Router、shadcn 与 Base UI 展示 Basic Canvas Composition 的真实公共 interface。它不是产品级编辑器，也不会作为 npm package 发布。

## 本地启动

```bash
bun install
bun run example:dev
```

打开终端输出的 `/basic-svg`（SVG 后端）或 `/canvas2d`（零依赖原生 HTML5 Canvas 2D 后端）地址，即可体验 Selection、Box Selection、真实 Clipboard Ctrl/Cmd+C / Ctrl/Cmd+V、Ctrl/Cmd+D Duplicate、Node Drag（含网格吸附开关）、方向键微调（Arrow / Shift+Arrow）、多节点对齐与分布、Pan、Zoom、Port-aware Edge Connection 与 Edge Reconnection、Dagre `LR`/`TB` 手动自动布局、Undo、Redo、Fit View、缩略图 Minimap、节点标题搜索定位、双击内联节点标题编辑、节点与连线属性面板、JSON 文档导入导出与 `localStorage` 草稿恢复、独立 SVG 导出（`/basic-svg`），以及完整 Runtime Reset。`/canvas2d` 复用与 `/basic-svg` 完全相同的 Runtime、Plugin 与交互面板，仅替换传入 `createBasicCanvasPlugin` 的 `RendererFactory`。

示例显式启用 SVG 可读连线：初始 Discover→Compose 是带方向箭头和文本标签的正交路径，从 Compose output 拖向 Ship input 会创建贝塞尔路径。重复连接相同 Port 会分道显示，每条 Edge 可分别选中并通过端点手柄改接；Undo/Redo 与布局保持端点和应用标签。标签来自现有应用 data，随 Document 文件往返保存；路径由应用 Edge type 映射，Renderer 配置不进入文件。选中单条 Edge 时，右侧连线属性面板（Edge properties）通过 `updateEdgeDataCommand` 以严格源 Edge 冲突保护更新连线标签。

示例只依赖 `@nodebraid/adapter-react`、`@nodebraid/core` 和显式选择的 `@nodebraid/renderer-svg`、`@nodebraid/renderer-canvas2d`、`@nodebraid/layout-dagre` 公共入口。React Adapter 拥有 Runtime mount/remount 与稳定 Snapshot projection；应用继续拥有 Runtime Factory、Toolbar 和 Clipboard 状态。当前示例暂不独立部署；本页始终提供有效的能力说明和本地启动入口。

## 手动自动布局

工具栏提供 `LR`（从左到右，默认）与 `TB`（从上到下）布局方向选择器以及“自动布局”（Auto layout）按钮。应用显式选择 Dagre，以 `full` 模式、所选方向和空 Fixed Node 集合排列整张 Canvas，其余参数使用 Provider 的公开默认值。框架同时支持 Dagre 与 ELK 的带 Port 图节点拓扑布局；此示例只选择 Dagre，没有布局算法选择器。

可以先选择 Node，并通过 Pan、Zoom 调整视野，再点击按钮。布局只改变 Node position，保留 Selection、Viewport、原 Edge 与 Endpoint `portId`；Port 跟随 Node 移动，连线仍连接原 Port，移动后的 Port 仍可用于新建连线。布局不会自动 Fit View，需要时可单独点击 Fit View。

![Basic SVG 手动布局后的 Node、Port 与原有连线](/examples/basic-svg-layout.png)

截图在手动布局后额外点击了独立的 Fit View 按钮，以展示完整图形；布局本身保持 Viewport。图中展示 Node 排列及仍连接原 Port 的 Edge。算法只处理 Node 拓扑；Port Geometry 继续由 SVG Renderer 投影，不提供 Port 方位、顺序或几何参与算法的 Port-aware Layout。

一次有净变化的布局对应一次 History Entry：先用一次 Undo 恢复布局前位置，再用一次 Redo 恢复布局后位置。再次执行相同确定性布局时，无净变化不会增加 revision 或历史；后续新建连线会产生自己的 History Entry。

页面初始化和拖动、连线、复制粘贴等普通编辑都不会自动重排。按钮沿用已有 Command 执行和错误卡片；失败会明确显示，不自动排队或重试，由使用者决定是否重新触发。

## 网格吸附、排列、导航与导出

- **网格吸附（Grid snap）**：工具栏通过 `gridSnapService` 切换 16 世界坐标步长的网格吸附，拖动节点时按锚点吸附并保持多选节点相对间距；
- **对齐与分布（Align / Distribute）**：选中 2 个及以上节点可左对齐或顶对齐，选中 3 个及以上节点可水平或垂直等距分布，均经一次 `moveNodesCommand` 原子提交；
- **方向键微调（Arrow nudge）**：应用级插件通过 `interactionShortcutService` 注册方向键（8 世界坐标步长）与 `Shift+方向键`（16 世界坐标步长）快捷键，经 `moveNodesCommand` 移动选中节点；
- **缩略图与节点搜索**：右下角 Minimap 与侧栏节点搜索基于 `@nodebraid/session-api` 纯几何/Viewport 辅助函数实现视口定位、点击居中与按标题搜索选中；
- **独立 SVG 导出**：点击“导出 SVG 图片”（Export SVG）将当前非空画布序列化为包含内联样式与计算后 `viewBox` 的独立 `.svg` 文件下载。

## 保存、本地草稿与恢复文件

点击“导出文档”（Export document）下载完整图 JSON；点击“导入文档”（Import document）可从文件恢复整图。示例同时在应用层监听 Kernel Commit，使用 `@nodebraid/document` 将当前图保存到浏览器 `localStorage` 草稿（`nodebraid.basic-svg.document-v1`），重新打开页面时通过 `establishHistoryBaselineCommand` 自动恢复；草稿损坏或无法读取时会保留原草稿并展示错误提示而不覆盖，点击“重置示例”（Reset example）会清除本地草稿并重建 Runtime。

导入成功替换整图并清空旧 Undo/Redo，之后的编辑从新的历史起点记录。导入失败显示原始错误，旧图与历史保持。Viewport 保持当前值；Selection 继续按已有 ID 协调，不从文件恢复。

Example 的应用 Data Codec 仅接受 `null` 或 `{ label: string, tags: string[] }`，Clipboard 使用同一业务约束。框架的 [Document](/modules/document) 契约允许应用提供其他 codec。文件不包含 Runtime revision 或 Session/History；取消文件选择不会改变画布，同一文件可以再次导入。

## 创建与编辑通用节点与连线

选择节点类型后在空白 Canvas 点击一次，完成放置并选中新节点；Esc 可取消。双击画布上的节点可在应用层浮层内直接编辑节点标题并经 `updateNodeDataCommand` 提交。节点属性面板保留绑定精确源 Node 的应用草稿：应用一次经 `updateNodeDataCommand` 形成一次可撤销变化，取消不改 Document；切换编辑对象前提示应用或放弃未提交草稿；拖动或修改同一个节点会使草稿过期，面板保留输入并提供显式重新载入，其他节点的变化不影响提交。

选中单条连线时，连线属性面板保留绑定精确源 Edge 的标签草稿并经 `updateEdgeDataCommand` 提交：存在未提交草稿时切换选择会提示正在编辑原连线并提供应用/取消按钮；若原连线已被并发更新、改接或删除，点击应用时显示 `STALE_EDGE` 冲突提示而不覆盖。节点/连线类型、数据 schema、内联标题浮层与属性表单属于示例应用，不属于 Kernel。已有文件导出/导入与本地草稿保留新节点、连线及应用数据。
