---
status: accepted
---

# 扩展 Renderer 语义输入、只读 Hover 服务、窄语义光标与 IME 守卫

本决定显式修订 [ADR-0040](./0040-limit-renderer-input-to-pointer-wheel-and-keyboard.md)（Renderer Input 最小集合与 composition 限制）及 [ADR-0043](./0043-control-input-without-native-events.md)（Renderer 输入控制边界），在继续禁止向 Interaction 或应用泄漏原生 DOM Event、后端 Target handle 与任意样式的前提下，补齐真实画布应用所需的语义输入、悬停观察、窄语义光标与输入法守卫。

既有最小集合只标准化 `pointer` / `wheel` / `key` / `focus`（含 [ADR-0061](./0061-publish-logical-focus-as-renderer-input.md)），导致三类绕过抽象或正确性缺陷：应用层双击编辑（如 `InlineNodeTitle`）被迫直接绑定 `SVGSVGElement` 原生 `dblclick` 并手动计算坐标；`contextmenu` 只能按静态策略拦截而无法发布带坐标的语义输入；缺失 `pointer.leave`、只读 Hover 目标订阅与后端无关 `setCursor`；同时 `KeyboardInput` 缺少 `isComposing` 且 `@nodebraid/renderer-svg` 在检查 `activeElement !== target` 前即执行 `inputPolicies.keyboard`，会误拦截画布内嵌套输入元素按键或 IME 组合键。

因此各层契约演进如下：

1. **后端无关语义输入扩展（`@nodebraid/renderer-api`）**：在保持既有 `PointerInput`、`WheelInput`、`KeyboardInput` 与 `FocusInput` 向后兼容的前提下，`RendererInput` 新增三个成员：
   - `PointerLeaveInput`：`{ readonly type: 'pointer.leave'; readonly pointerId: number; readonly pointerType: PointerType }`；
   - `DoubleClickInput`：`{ readonly type: 'double-click'; readonly screenPoint: ScreenPoint; readonly worldPoint: Point; readonly button: PointerButton; readonly modifiers: InputModifiers }`；
   - `ContextMenuInput`：`{ readonly type: 'context-menu'; readonly screenPoint: ScreenPoint; readonly worldPoint: Point; readonly modifiers: InputModifiers }`。
     `KeyboardInput` 新增可选 `readonly isComposing?: boolean`（缺省视为 `false`，兼容旧测试与既有 Provider）。各新增输入仍不附带 `HitResult` 或原生目标，需要目标事实时继续调用独立的 `hitTest(screenPoint)`。
2. **窄语义光标控制（`@nodebraid/renderer-api`、`@nodebraid/plugin-renderer`、`@nodebraid/renderer-svg`）**：新增 `RendererCursor = 'default' | 'pointer' | 'grab' | 'grabbing' | 'crosshair' | 'move' | 'not-allowed'`，在 `CanvasRenderer` 上提供可选 `setCursor?(cursor: RendererCursor): void`，在 `RendererService` 上公开 `setCursor(cursor: RendererCursor): void`。`RendererService.setCursor` 先校验 Activation 活动态与同步健康态，再在边界校验枚举合法性（非法值抛 `RendererError('INVALID_CURSOR')`）；若具体 Provider 未实现 `setCursor` 则安全无操作。`@nodebraid/renderer-svg` 仅在光标值变化时写入 `target.style`，挂载时记录初始内联光标值与优先级，并在 `dispose()` 时完整恢复原始内联样式状态。
3. **SVG 焦点守卫顺序与输入标准化（`@nodebraid/renderer-svg`）**：监听并标准化 `dblclick`、`contextmenu`（保留既有 `inputPolicies.contextMenu` 并支持同步 `decideDisposition`）与 `pointerleave`，并在 `normalizeKeyboardInput` 填充 `isComposing: Boolean(event.isComposing)`。`handleKeyboard` 改为先判定 `target.ownerDocument.activeElement !== target` 再应用 `inputPolicies.keyboard`，避免拦截 `<svg>` 内嵌套输入元素的按键。
4. **IME 守卫与只读 Hover 状态服务（`@nodebraid/plugin-interaction`、`@nodebraid/core`）**：键盘处理（快捷键、`Delete`、`Space`、`Escape` 及自定义工具的键盘路由与 disposition）在 `input.isComposing === true` 时直接忽略且不阻止浏览器默认行为。同时提供同 Activation 生命周期的只读 `interactionHoverService`（`HoverSnapshot = { readonly target: HitResult | null; readonly screenPoint: ScreenPoint | null }`、`getSnapshot()`、`subscribe(listener)`）：在无活动手势的空闲 `pointer.move` 时经单一输入权威调用 `renderer.hitTest(screenPoint)` 更新，保持快照不可变与引用稳定去重，并在 `pointer.leave`、`focus.lost`、Document `reset`、活动拖拽／平移／框选／连接／工具手势期间与 Activation 释放时清零。

本决定仍不包含外部 HTML5 Drag & Drop（`dragover` / `drop`）、业务右键菜单 UI、任意 CSS cursor 字符串或原生 DOM 事件透传；上述能力如有需求再另行设计。
