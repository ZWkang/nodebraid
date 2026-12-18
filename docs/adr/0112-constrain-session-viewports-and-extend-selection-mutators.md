---
status: accepted
---

# 为 Session 增加视口约束、平滑过渡与增量选区操作

`@nodebraid/session-api` 在保持 ADR-0018（逻辑屏幕单位、无 `targetSize` 注入与无默认产品限幅）和 ADR-0035（值契约独立于 Runtime Plugin）的前提下，新增 `ViewportTranslateExtent`（`{ minX, minY, maxX, maxY }`，约束逻辑屏幕平移偏移 `Viewport.x`/`Viewport.y`）、`ViewportConstraints`（`{ zoomLimits?, translateExtent? }`）与纯函数 `clampViewport(viewport, constraints)`；该函数按单次边界读取校验有限数、`zoom > 0` 与 `min <= max`，并将 `-0` 规范化为 `0`。

`@nodebraid/plugin-session` 为 `sessionPlugin` 增加可选安装配置 `SessionConfig`（`initialViewport?`、`zoomLimits?`、`translateExtent?`），同时保持无参 `install(sessionPlugin)` 100% 兼容；`@nodebraid/preset-basic` 通过 `BasicCanvasPluginOptions.session` 透传该配置并在创建期一次性快照捕获。配置在 `captureConfig` 阶段单次捕获、在 Activation `setup` 严格校验，未知字段与非法值抛出 `SessionError('INVALID_CONFIG')`；约束统一应用于初始 Viewport、每次 `setViewport` 及过渡帧（原始输入仍先校验有限数与 `zoom > 0`）。

`SessionService` 在保持 `SessionSnapshot` 严格为 `{ selection, viewport }` 不变的前提下，新增增量选区方法 `addToSelection`、`removeFromSelection`、`toggleSelection`（沿用 ADR-0017 当前 Kernel View 实体存在性原子校验、规范 ID 排序、ADR-0022 广度优先队列线性化与无净变化不重复通知语义），以及可取消的平滑视口过渡 `transitionViewport(target, options?)`（支持 `durationMs`、`easing`、`signal` 与可注入 `scheduleFrame`/`now` 以便确定性测试；`durationMs === 0` 立即完成；任意后续 `setViewport`、新 `transitionViewport`、`AbortSignal` 或 Activation 释放均立即中止旧过渡、释放定时器与事件监听且无状态回弹）。

交互侧的滚轮缩放与平移提交经 `SessionService.setViewport` 自动接受统一视口约束并在提交时中止旧过渡；但不向 `SessionService` 暴露约束读取或过渡状态，也暂不改动 `@nodebraid/plugin-interaction`——平移拖拽预览期实时限幅、滚轮达交互边界时的过渡打断，以及指针按下启动交互手势时主动取消过渡，与主选／锚点语义、一图多视口一并保持既有 `SessionSnapshot` 与单 Runtime 单 `sessionService` 契约，留待后续跨插件演进。
