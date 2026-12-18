---
status: accepted
---

# 为画布交互新增边缘自动平移、拖拽轴向锁定与高级框选模式

以 opt-in、100% 向后兼容的方式扩展 [ADR-0071](./0071-select-box-nodes-from-current-world-geometry.md)，并保持 [ADR-0031](./0031-keep-renderers-semantic-and-stateless-of-authority.md)、[ADR-0097](./0097-compose-interaction-tools-under-single-projection-authority.md)、[ADR-0098](./0098-project-effective-renderer-geometry-for-overlays.md)、[ADR-0112](./0112-constrain-session-viewports-and-extend-selection-mutators.md) 与 [ADR-0116](./0116-gate-canvas-writes-with-interaction-mode.md) 的架构边界。

中大型画布编辑场景下，现有 `'select'` 模式仍存在三处手感缺口：跨视口拖拽节点、框选、连线或改接边接近边缘时画布不会自动平移（且框选会因视口变化被判定为 stale 而取消）；拖拽节点按住 `Shift` 无法锁定水平或垂直单轴；框选仅支持节点相交而不支持完全包含、方向切换或可选边框选。本决定在不改变任何默认行为、不向 `@nodebraid/plugin-interaction` 引入反向插件依赖（`Alt/Option` 拖拽复制暂不纳入，以免反向依赖 `@nodebraid/plugin-duplicate-selection`）的前提下，在 `@nodebraid/plugin-interaction` 补齐这三项能力，并由 `@nodebraid/core` 重导出、`@nodebraid/preset-basic` 单次快照透传。

## 决策

1. **可选边缘自动平移（`InteractionConfig.autoPan?: AutoPanConfig`）**：
   - 新增 `AutoPanConfig = { readonly enabled: boolean; readonly edgeMargin?: number; readonly maxSpeed?: number }`，默认禁用（`enabled: false`）；`edgeMargin` 默认 `36`（Target 局部逻辑 CSS 像素，有限正数），`maxSpeed` 默认 `640`（逻辑 CSS 像素/秒，有限正数）。配置边界采用单次读取与严格校验，未知字段或非法值抛出 `InteractionError('INVALID_CONFIG')`。
   - 开启后，在已进入活跃态的 `node-drag`、`box-selection`（越过 `dragThreshold`）以及 `connection`、`edge-reconnection` 手势期间，当指针最新 `screenPoint` 进入 `renderer.getProjectionSnapshot().targetSize` 的边缘触发区（对非正或非有限 `targetSize` 安全短路）时，按接近边缘程度平滑计算每轴平移速度，并对帧间隔 `dt` 做上限钳制（最大 `50ms`）防止切后台产生跳变。
   - 自动平移优先使用 `requestAnimationFrame` / `cancelAnimationFrame`，不可用时回退至 `setTimeout` / `clearTimeout`，通过 `session.setViewport` 增量平移视口（自动遵守 `SessionConfig.translateExtent` 约束），并按更新后的视口从当前 `screenPoint` 同步重算手势世界坐标与投影（含 `gridSnap`、`Shift` 轴向锁定与连线/改接实时命中），使预览几何与最终提交坐标精确一致。
   - 在 `box-selection` 期间，由自动平移自身触发的视口更新会同步推进框选手势的视口基线，不再被误判为 stale 取消，同时锚定世界坐标起点 `startWorldPoint` 并持续刷新终点世界坐标；外部调用 `session.setViewport` 仍按既有规则触发 stale 取消。
   - 在 `pointer.up`、`pointer.cancel`、`Escape`、`focus.lost`、切换为 `'read-only'`、切换工具、手势陈旧取消、指针移出边缘区或插件 `dispose()` 时，立即停止自动平移并取消全部已调度帧/定时器。
2. **节点拖拽 `Shift` 轴向锁定**：
   - 在活跃 `node-drag` 手势期间，实时跟踪 `pointer.move` 修饰键与拖拽中途 `ShiftLeft`/`ShiftRight` 的 `key.down`/`key.up`（忽略 IME 组合输入）。
   - `Shift` 按下时按原始世界位移主轴锁定单轴（`|rawDx| >= |rawDy|` 锁定 Y 位移为 `0`，否则锁定 X 位移为 `0`），并立即刷新投影；松开 `Shift` 后立即恢复当前指针位置的自由二维移动。
   - 兼容 `gridSnap` 与多选拖拽：被锁定轴严格保持各节点精确 `basePosition`（零吸附漂移），活动轴按 `gridSnap` 步长吸附并保持多选相对位移。
3. **可选高级框选模式与边框选（`InteractionConfig.boxSelection?: BoxSelectionConfig`）**：
   - 新增 `BoxSelectionMode = 'intersect' | 'contain' | 'directional'` 与 `BoxSelectionConfig = { readonly mode?: BoxSelectionMode; readonly includeEdges?: boolean }`，默认 `{ mode: 'intersect', includeEdges: false }`，与 ADR-0071 保持 100% 向后兼容；配置边界采用单次读取与严格校验，未知字段或非法值抛出 `InteractionError('INVALID_CONFIG')`。
   - 有效模式语义：`'intersect'` 选中包围盒与框选世界矩形闭区间相交的带尺寸节点；`'contain'` 选中包围盒完全落入框选世界矩形闭区间内的带尺寸节点；`'directional'` 在从左向右拖拽（`endWorldPoint.x >= startWorldPoint.x`）时采用 `'contain'`，从右向左拖拽（`endWorldPoint.x < startWorldPoint.x`）时采用 `'intersect'`。
   - 当 `includeEdges: true` 时，同步按当前有效模式匹配连线的后端无关几何路径（两端节点中心直连线段，或含 `edge.waypoints` 的折线：`'intersect'` 判断任一线段与框选矩形相交，`'contain'` 判断全部顶点均落入框选矩形内），结果按规范 ID 升序输出，并在加选（`Shift`/`Control`/`Meta`）框选时与既有选区规范合并。
4. **Preset 透传与边界契约**：
   - `@nodebraid/preset-basic` 的 `snapshotInteractionConfig` 在创建期单次快照捕获并透传 `autoPan` 与 `boxSelection`，保持不可变隔离与未知字段显式失败语义。

## 权衡与取舍

- **不引入新 `SessionService` 方法或修改 `SessionSnapshot`**：自动平移复用 `session.setViewport` 与既有 `translateExtent` 约束，避免扩散 Session 公共表面。
- **不在本轮纳入 `Alt/Option` 拖拽复制**：复制语义属于独立的 `@nodebraid/plugin-duplicate-selection`（含应用拥有的 ID materialization）；将其耦合进 `@nodebraid/plugin-interaction` 会形成反向依赖或伪造 ID，后续应以独立扩展方式评估。
- **不将边框选几何绑定至具体 Renderer 路由**：框选继续基于当前 Kernel View 的节点几何与 `edge.waypoints` 在纯世界坐标中求值（延续 ADR-0071），无需扩展 Renderer 区域查询协议。
