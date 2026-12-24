---
title: '@nodebraid/interaction-api'
description: Pure backend-neutral Interaction Projection and connection-feedback value contracts.
---

# `@nodebraid/interaction-api`

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## The problem it solves

Transient Drag, Resize, Pan, box selection, connection/reconnection previews, and custom tool path overlays must reach a Renderer, and connection feedback needs stable read-only snapshots, without placing Runtime state machines, DOM Events, or backend objects in the Renderer API. This package owns only immutable NodeBraid Projection and connection-feedback values, giving Interaction behavior and Renderer Providers a stable value seam.

## What it provides

- `InteractionProjection`: an 8-variant discriminated union of `node-drag | node-resize | viewport-pan | connection-preview | edge-reconnection | edge-waypoint-drag | box-selection | transient-overlay`;
- `NodeDragInteractionProjection` and `NodeDragProjectionNode`: canonical Node IDs, base positions, and absolute candidate positions;
- `NodeResizeInteractionProjection` (`type: 'node-resize'`): carries single-Node interactive resize `nodeId`, `basePosition`, `baseSize`, `position`, and `size`;
- `ViewportPanInteractionProjection`: a base Viewport and absolute candidate Viewport;
- `WorldRect`, `createWorldRect`, and `BoxSelectionInteractionProjection`: a direction-independent world-space selection rectangle (`WorldRect` and `createWorldRect` are re-exported in place from `@nodebraid/session-api`, preserving horizontal or vertical zero-area semantics);
- `ConnectionAnchorRole` (`'source' | 'target'`) and `ConnectionAnchorIdentity` (extending `ConnectionTargetReference` from `@nodebraid/port-api` with `role`);
- `ConnectionPreviewInteractionProjection` (`type: 'connection-preview'`) and `ConnectionPreviewTarget` (`none | valid | invalid`, with optional `ConnectionFeedbackReason` on `invalid`);
- `EdgeReconnectionInteractionProjection` (`type: 'edge-reconnection'`): carries `edgeId`, moving `endpoint`, `fixedAnchor`, `pointerWorldPoint`, and candidate `target`;
- `EdgeWaypointDragInteractionProjection` (`type: 'edge-waypoint-drag'`): carries interactive Edge waypoint editing `edgeId`, `baseWaypoints`, and candidate `waypoints`;
- `TransientPathOverlayProjection` (`type: 'transient-overlay'`) and `TransientOverlayPath` (`{ points, closed?, kind }`): lets custom tools (such as lasso selection) express controlled semantic path overlays without leaking generic drawing instructions (ADR-0097);
- `ConnectionFeedbackReason` (`{ origin: 'structure' | 'rule'; code; message }`), `ConnectionFeedbackTarget`, and `ConnectionFeedbackSnapshot` (`idle | preview | rejected`, with optional `edgeId` and `endpoint` during reconnection).

```ts
import type { InteractionProjection } from '@nodebraid/interaction-api';

const preview: InteractionProjection = {
  type: 'viewport-pan',
  baseViewport: { x: 0, y: 0, zoom: 1 },
  viewport: { x: 24, y: 12, zoom: 1 },
};
```

## Dependencies and boundaries

The package depends only on `EdgeId`, `NodeId`, `Point`, and `Size` from `@nodebraid/kernel`, `ConnectionTargetReference` from `@nodebraid/port-api`, and `Viewport`, `WorldRect`, and `createWorldRect` from `@nodebraid/session-api`. It does not depend on Renderer, Runtime, the Plugin Host, DOM, a concrete Provider, or `@nodebraid/core`. It also does not own Active Gestures, Commands, Selection, grid-snap state, Tool Host switching, or lifecycle.

`@nodebraid/renderer-api` consumes these values as a Provider update contract, `@nodebraid/plugin-interaction` creates them, and `@nodebraid/plugin-renderer` mediates the single writer.

## Limits and verification

The current contract covers Node Drag, Node Resize, Edge Waypoint Drag, Viewport Pan, Box Selection, Connection Preview and Edge Reconnection with optional `portId`, controlled `TransientPathOverlayProjection`, and `ConnectionFeedbackSnapshot`. As a pure value contract it owns no Port Runtime registration, grid-snap policy, Interaction Tool Host registration/switching, hover, or backend handles — those Runtime responsibilities belong to `@nodebraid/plugin-port` and `@nodebraid/plugin-interaction`. Type and declaration checks reject Renderer, DOM, and concrete Provider leakage.
