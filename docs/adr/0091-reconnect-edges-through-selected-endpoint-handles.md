---
status: accepted
---

# 通过选中连线端点手柄改接已有连线

已选中 Edge 在 Renderer 投影中沿路径两端向内偏移暴露 `source` 与 `target` 端点手柄（`HitResult.type = 'edge-endpoint'`），未选中 Edge 不投影手柄；当手柄与 Port/Anchor 同时处于容差内时按屏幕距离更近者获胜、等距保留 Port/Anchor 优先，从而既支持拖动任意一端改接，又不阻断从端口发起新连线。

改接交互在现有单一 Interaction authority 中通过独立的 `edge-reconnection` Projection 与 `reconnectEdgeCommand`（`interaction.edge.reconnect`）闭环：不要求配置创建新边所需的 `materializeEdge`，在单个同步 Kernel Transaction 内调用 `edges.replace` 保留原 Edge ID、type、opaque data 与另一端，一次撤销即可恢复原连接。`ConnectionRuleContext` 携带可选 `reconnectingEdgeId`，使应用规则在容量与成环判定中排除正在改接的边，复用既有 `ConnectionFeedback` 呈现拒绝原因，并在取消、规则拒绝或基线过期时保留原图与历史。
