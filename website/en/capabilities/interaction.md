---
title: Interaction
description: Interpret Renderer Input and Hit Results as Selection, Box Selection, Delete, Drag/Grid Snap, Pan, Zoom, Edge Connection/Reconnection, Node Placement, and an extensible Tool Host while preserving stable write boundaries.
---

# Interaction

The Interaction capability answers how user input becomes semantic canvas behavior. It sits above the Renderer Runtime and consumes backend-neutral Input and Hit Results. Stable Document changes still go through Command/Kernel, while stable Selection and Viewport changes still go through Session.

## Current delivery

| Layer              | Package                                                                           | Responsibility                                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Value contract     | [`@nodebraid/interaction-api`](/en/modules/interaction-api)                       | Immutable Node Drag, Node Resize, Viewport Pan, Box Selection, Connection Preview, Edge Reconnection, `TransientPathOverlayProjection`, and feedback        |
| Port contract      | [`@nodebraid/port-api`](/en/modules/port-api)                                     | Canonical Port definitions, `PortSnapshot`, and pure connection-target lookup helpers                                                                       |
| Port capability    | [`@nodebraid/plugin-port`](/en/modules/plugin-port)                               | Node/domain Contributions resolved into revision-bound Port Snapshots                                                                                       |
| Runtime behavior   | [`@nodebraid/plugin-interaction`](/en/modules/plugin-interaction)                 | Selection, Box Selection, Delete, Drag/Resize/Grid Snap (`gridSnapService`), Pan, Zoom, Connection/Reconnection, Rules, Placement, Shortcuts, and Tool Host |
| Duplicate behavior | [`@nodebraid/plugin-duplicate-selection`](/en/modules/plugin-duplicate-selection) | Independent Duplicate Command, ID materialization, subgraph copy, and Ctrl/Cmd+D Binding                                                                    |
| Clipboard behavior | [`@nodebraid/plugin-clipboard`](/en/modules/plugin-clipboard)                     | Copy/Cut/Paste Commands with application-owned codec/transport and Ctrl/Cmd+C / Ctrl/Cmd+X / Ctrl/Cmd+V Bindings                                            |
| Arrange & nudge    | [`@nodebraid/plugin-arrange`](/en/modules/plugin-arrange)                         | 6-way alignment, 2-way equal-gap distribution (`planNodeArrangement` / `arrangeNodesCommand`), and `createArrowNudgePlugin`                                 |
| Projection adapter | [`@nodebraid/plugin-renderer`](/en/modules/plugin-renderer)                       | Exclusive Interaction Projection Binding and Renderer synchronization                                                                                       |
| Reference backend  | [`@nodebraid/renderer-svg`](/en/modules/renderer-svg)                             | Preview on real SVG geometry (including reconnection handles and transient path overlays) with aligned Hit/Input coordinates                                |

```text
Renderer Input + Hit Result
            │
            ▼
Interaction Runtime (select / Tool Host)
    ├── Preview ─────────▶ Interaction Projection Binding
    ├── Selection/Viewport ▶ Session Service
    └── stable Document result ─▶ typed Command ─▶ Kernel
```

## Behavioral boundaries

- Pointer move updates only the Projection; it does not continuously write Kernel or Session.
- A primary-pointer drag from empty Canvas space creates a World Rect Box Selection. Pointerup evaluates current Node geometry (plus optional `boxSelection` `'intersect' | 'contain' | 'directional'` modes and `includeEdges` polyline matching) and updates Session without a Transaction or History entry; optional `autoPan` smoothly pans via `session.setViewport` near target edges during `node-drag`, `box-selection`, `connection`, and `edge-reconnection` while keeping previews and commits aligned.
- Node Drag executes `interaction.nodes.move` once on pointerup. One Transaction naturally creates at most one History Entry; when `gridSnapService` is enabled, the dragged anchor snaps to grid steps while preserving relative offsets across multi-Node selections, and holding `Shift` mid-drag locks movement to the dominant axis with zero snapping drift on the locked axis.
- Node Resize publishes live `node-resize` projections when dragging any corner `resize-handle` of a single selected sized Node beyond `dragThreshold` (clamping to `minNodeSize` without flipping and honoring gesture-start `gridSnap`). On release it atomically commits `position + size` via `interaction.node.resize` for one-step Undo/Redo, returns `null` without a History entry on zero net change, and restores baseline geometry on `Escape`, `pointer.cancel`, or switching to `'read-only'`.
- Edge Waypoint editing renders waypoint handles only for selected Edges while keeping Port/Anchor hit priority; it supports dragging existing waypoints, drag/double-click midpoint insertion on selected Edges, and double-click or `Delete`/`Backspace` deletion (restoring automatic routing when empty), committing atomically via `interaction.edge.waypoints.update` with one-step Undo/Redo, `gridSnap`, `'read-only'` gating, and `STALE_GESTURE` guards.
- Pointer Connection (mouse by default, plus touch/pen when `touchGestures: true`) uses Renderer-owned Port hits or Node-level Anchors, an application Edge materializer, and one `interaction.edge.create` Transaction. Selected Edges expose endpoint handles for Edge Reconnection, committing atomically through `interaction.edge.reconnect` while preserving Edge ID, type, opaque data, and the untouched endpoint.
- Optional synchronous `connectionRule` validates new and reconnected Edges during preview and commit, while `connectionFeedbackService` exposes reactive idle/preview/rejected snapshots.
- `nodePlacementService` routes one-shot blank-Canvas click placement through the gesture machine, creating and selecting the new Node atomically via `createNodeCommand`.
- `interactionToolService` (ADR-0097) provides an Activation-scoped extensible Interaction Tool Host under the single input and projection authority: `'select'` remains the reserved built-in tool, custom tools register and switch exclusively, and `TransientPathOverlayProjection` supports transient path visuals such as lasso selection; switching, `Escape`, Document reset, or disposal synchronously revokes the context, clears projection, releases captured pointers, and returns to `'select'`.
- When the Renderer owns Focus and no Active Gesture exists, Delete executes `interaction.selection.delete`: explicit and incident Edges are removed before selected Nodes, naturally forming one undoable and redoable History Entry.
- The independent Duplicate Selection Plugin executes `selection.duplicate` over the selected-Node induced subgraph. The application provides only a complete ID mapping, while Ctrl/Cmd+D reaches the same Command through an Interaction Shortcut Binding.
- The Clipboard Plugin reuses the same subgraph semantics through [`@nodebraid/canvas-fragment`](/en/modules/canvas-fragment). Copy captures one committed Fragment; Cut captures and writes it before atomically deleting the selection; Paste materializes it in one Transaction and then updates Selection. The application explicitly owns the text codec, `navigator.clipboard` Adapter, and opaque data rules.
- The Arrange Plugin ([`@nodebraid/plugin-arrange`](/en/modules/plugin-arrange)) provides `planNodeArrangement`, the atomic `arrangeNodesCommand` (6 alignments and 2 equal-gap distributions), and `createArrowNudgePlugin` (repeatable Arrow / Shift+Arrow nudging with optional `gridSnapService` step and `mergeWindowMs` coalescing via `historyGroupService`), propagating movement to nested descendants without double-offsetting and honoring read-only gating.
- Middle button or Space+primary can establish Pan. Wheel Zoom is anchored to a Screen Point and bounded by explicit configuration (with optional `wheelMode: 'pan-and-pinch'` and `touchGestures: true` for two-finger pinch zoom/pan).
- Keyboard navigation and viewport zoom shortcuts (ADR-0125): `keyboardNavigation` (enabled by default; `Tab` / `Shift+Tab` traverses committed Nodes then Edges in canonical ID order without trapping `Tab` on empty graphs; `Enter` activates the single selected entity via `entityActivated` + optional `onActivate`) and `zoomShortcuts` (`Mod+=`/`+`, `Mod+-`, `Mod+0`, `Mod+1` centered zoom and fit-view respecting `sessionService` constraints in both edit and read-only modes); custom shortcuts take precedence and both can be explicitly disabled.
- Single-pointer gestures own one Gesture Pointer per Activation (while `touchGestures: true` additionally enables two-finger `viewport-pinch`). Additional invalid Pointers, Wheel during a Gesture, pointer cancellation, lost capture, and stale evidence all have explicit semantics and diagnostics.
- Dependency loss or Plugin unload stops input, clears Preview, tears down any active custom tool, releases Capture, clears local state, and unregisters the Command. Recovery creates a fresh idle Activation.

## Non-goals

The first Clipboard version excludes Serialized Document, Persistence, cross-version text promises, HTML/image formats, rich text, and a generic JSON codec. Core Interaction excludes self-loops, Port box selection, a built-in lasso tool (custom tools can be composed via `interactionToolService`), object/alignment-guide snapping, HTML overlays, built-in text editing, collaboration presence, and product UI.

## Verification

The successful path composes the real Plugin Host, Kernel, Command, Session, Renderer, History, and SVG Provider in Chromium. Structural, recovery, and cleanup faults are injected only through public seams; a fake Renderer does not certify successful Selection, Drag, Pan, Zoom, or Capture behavior.
