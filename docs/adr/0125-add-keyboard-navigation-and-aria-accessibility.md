---
status: accepted
---

# 为画布与 SVG Renderer 建立键盘导航与 ARIA 无障碍契约

本决定在 `@nodebraid/renderer-svg` 中引入可配置且可回滚的 ARIA 无障碍与状态播报契约，并在 `@nodebraid/plugin-interaction` 与 `@nodebraid/preset-basic` 中建立规范顺序的键盘焦点遍历、单选实体语义激活与标准视口缩放快捷键，使纯键盘用户与辅助技术无需鼠标即可进入、浏览、激活、编辑与缩放画布。

此前，SVG Renderer 默认仅在根 `<svg>` 上设置 `tabindex="-1"`，不支持通过 `Tab` 从页面其他控件直接切入画布，且节点、连线、端口与根容器缺少 `role`、`aria-label`、`aria-selected`、`aria-activedescendant` 与 `aria-live` 语义；`plugin-interaction` 亦缺少 `Tab`/`Shift+Tab` 图实体遍历、`Enter` 激活与 `Mod+=`/`-`/`0`/`1` 视口缩放快捷键。

## 决策

1. **SVG Renderer 无障碍契约（`@nodebraid/renderer-svg`）**：
   - `SvgRendererConfig` 新增可选只读配置 `accessibility?: SvgAccessibilityConfig`：
     - `rootTabIndex?: number`：安全整数且 `>= -1`；省略且目标 `<svg>` 原无 `tabindex` 时默认写入 `"0"`，使 `Tab` 可直接切入画布；传入如 `-1` 时显式覆盖并保持对旧行为的兼容；若调用方已在目标 `<svg>` 预设了 `tabindex` 且未配置 `rootTabIndex`，则保留调用方值。
     - `canvasLabel?: string`：非空字符串；映射为根 `<svg role="application" aria-label="...">`（默认 `'Canvas'`；未配置且目标原已有 `aria-label` 时保留调用方值；目标原已有 `role` 时保留调用方值）。
     - `describeNode?: (node: Readonly<CanvasNode>) => string` 与 `describeEdge?: (edge: Readonly<CanvasEdge>) => string`：可选同步描述函数，用于生成稳定的 `aria-label`（默认分别退化为 `Node <id>` 与 `Edge <id>`；若回调抛错或返回空白/非字符串值，则安全回退到默认描述而不中断投影）。
     - `announceStatus?: boolean`（默认 `false`）：开启时在目标 `<svg>` 中挂载视觉隐藏且非交互的 `foreignObject` + `div[role="status"][aria-live="polite"][aria-atomic="true"]` 区域，播报选择变化与结构 Commit 增删；`reset` 时清空文本，`dispose()` 时随容器移除。
   - **实例隔离的稳定 DOM `id` 与实体 ARIA 属性**：
     - 每个 Renderer 实例分配唯一前缀，并以单射、无空白编码生成节点与连线的稳定 DOM `id`，支持同一文档挂载多个 SVG Renderer 实例而无 ID 冲突。
     - 节点元素维护 `id`、`role="group"`、`aria-label` 与 `aria-selected="true" | "false"`；连线元素维护 `id`、`role="img"`、`aria-label` 与 `aria-selected="true" | "false"`；端口元素维护 `aria-label`（含角色与方位及可选标签）；Commit 更新节点/连线数据时同步刷新对应 `aria-label`。
     - 根 `<svg>` 的 `aria-activedescendant` 仅在单选实体当前已挂载于 DOM 时指向其 `id`；多选、取消选择、实体被 `viewportCulling` 移出视口、Document `reset` 及 `dispose()` 时立即同步清除，绝不残留悬空引用；实体重新进入视口时自动恢复。
     - 所有根属性与实体属性变更均纳入既有初始化回滚与 DOM 变更日志，`dispose()` 完整恢复调用方初始属性。
     - 离屏导出 `exportSvgSnapshot` 同步剥离瞬态 `aria-selected` 属性，确保静态导出不携带瞬态选中状态。

2. **键盘焦点遍历与视口缩放快捷键（`@nodebraid/plugin-interaction` 与 `@nodebraid/preset-basic`）**：
   - `InteractionConfig` 新增可选配置 `keyboardNavigation?: KeyboardNavigationConfig`（`{ enabled?: boolean; onActivate?: (target: KeyboardActivationTarget) => void }`，默认 `{ enabled: true }`）与 `zoomShortcuts?: ZoomShortcutsConfig`（`{ enabled?: boolean; zoomStep?: number; fitPadding?: number }`，默认 `{ enabled: true, zoomStep: 1.25, fitPadding: 48 }`），并在 `@nodebraid/preset-basic` 中按单次读取快照隔离调用方后续变更。
   - **键盘遍历与语义激活**：
     - 在非 IME 组合输入（`isComposing !== true`）、无修饰冲突且无活跃手势时，未修饰 `Tab` / `Shift+Tab` 按确定规范顺序（全部 Node 按 canonical `NodeId` 升序，随后全部 Edge 按 canonical `EdgeId` 升序）循环移动单选焦点并阻止默认页面焦点切出；当图为空时返回 `undefined` 不拦截 `Tab`，避免键盘焦点陷阱。
     - 未修饰、非连发 `Enter` 对当前单选已提交实体触发语义激活，发出诊断事件 `interactionDiagnosticEvents.entityActivated`（`'nodebraid.plugin.interaction.entity.activated'`）并调用可选 `onActivate(target)`（在 `'edit'` 与 `'read-only'` 模式下均可用；回调抛错经 `interactionDiagnosticEvents.keyboardNavigationFault` 隔离上报而不破坏后续导航）。
     - 与既有 `Delete`/`Backspace`、撤销/重做、只读门控及 `interactionShortcutService` 自定义快捷键（自定义快捷键优先于内置遍历与缩放）无缝协同。
   - **标准视口缩放快捷键**：
     - 响应 `Mod+=` / `Mod++` / `Mod+NumpadAdd`（围绕视口中心放大 `zoomStep`）、`Mod+-` / `Mod+NumpadSubtract`（围绕视口中心缩小 `1 / zoomStep`）、`Mod+0` / `Mod+Numpad0`（围绕视口中心重置 `zoom = 1`）与 `Mod+1` / `Mod+Numpad1`（按 `fitPadding` 适应全部已提交节点视图）。
     - 复用 `sessionService` 视口边界与约束（`minZoom`/`maxZoom` 及 `SessionConfig` 约束），在 `'edit'` 与 `'read-only'` 模式下均可用，跳过 IME 组合输入与活跃手势，可通过 `zoomShortcuts: { enabled: false }` 或自定义快捷键覆盖禁用。

3. **公开 Facade、示例应用与验收**：
   - `@nodebraid/core` 自动再导出 `@nodebraid/plugin-interaction` 的 `KeyboardActivationTarget`、`KeyboardNavigationConfig`、`ZoomShortcutsConfig` 与新增诊断事件，同时继续不直接导出具体实时渲染器工厂 `createSvgRenderer`。
   - `examples/app` 接入 `accessibility`（含 `describeNode`、`describeEdge`、`announceStatus: true`）与 `keyboardNavigation.onActivate`（按 `Enter` 打开节点内联标题编辑），并移除硬编码 `tabIndex={0}` 由 SVG Renderer 统一管理。
   - 配套 `@nodebraid/plugin-interaction` 键盘遍历与缩放快捷键单测、`@nodebraid/renderer-svg` 无障碍单测与 Chromium 契约验收，以及 `examples/app` 真 Chromium 纯键盘无障碍端到端验收。
