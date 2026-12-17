---
title: '@nodebraid/plugin-interaction'
description: The Runtime Plugin that interprets Renderer Input as Selection, Box Selection, Delete, Drag, Pan, Wheel Zoom, and Edge Connection.
---

# `@nodebraid/plugin-interaction`

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## The problem it solves

A Renderer publishes input facts and Hit Results; it should not decide product behavior. This Plugin owns the Active Gesture state machine above Renderer, Session, Command, and Kernel. It interprets raw input as backend-neutral selection, dragging, and viewport behavior without creating a second Document write path.

## What it provides

- `interactionPlugin`: the single input authority, providing the narrow `interactionShortcutService`;
- `InteractionConfig`: `dragThreshold`, `wheelZoomSensitivity`, `minZoom`, and `maxZoom`;
- `moveNodesCommand`: ID `interaction.nodes.move`, updating all target Nodes in one synchronous Transaction;
- `createEdgeCommand`: ID `interaction.edge.create`, creating one complete Edge in a synchronous Transaction;
- `reconnectEdgeCommand`: ID `interaction.edge.reconnect`, reconnecting one endpoint of an existing Edge in one synchronous Transaction while preserving Edge ID, type, opaque data, and the untouched endpoint;
- `deleteSelectionCommand`: ID `interaction.selection.delete`, deleting one canonical target closure in a synchronous Transaction;
- `selectAllCommand`: ID `interaction.selection.select-all`, selecting every Node in the current Document (`edgeIds: []`) in Session without creating a Kernel Commit or History Entry;
- `InteractionError`: `INVALID_CONFIG`, `INVALID_MOVE`, `INVALID_CONNECTION`, `INVALID_DELETE`, `STALE_GESTURE`, and `STALE_SELECTION`;
- `interactionDiagnosticEvents`: Pointer/Input rejection, Gesture cancellation, and Command fault events.

Shortcut consumer Plugins register an immutable physical-code/modifier-alternatives value and an input-free typed Command. Interaction owns conflicts, repeat, Active Gesture arbitration, capability unavailability, execution abort, and Input Disposition; consumers never subscribe to Renderer Input directly.

The current version also includes optional mouse-only Port-aware and Node-level Edge Connection. Renderer supplies Port hits for Nodes with definitions and source/target Anchors for Nodes without them. An application materializer owns Edge ID, type, and data; Interaction validates source/target roles and current Port definitions, then commits one typed Create Edge Command on pointerup.

A primary-pointer drag from empty Canvas space enters Box Selection after the threshold. Its Preview contains only a World Rect; pointerup intersects that rect with Node position/size from the current Kernel View and writes Session Selection. Shift, Control, or Meta merges with the existing Selection, while middle-button and Space Pan keep priority.

When the Renderer owns Focus and no Active Gesture exists, either logical `key` or physical `code` Delete removes the current Selection. Explicit Edges and every incident Edge of selected Nodes are removed before the Nodes. Target identity evidence from the exact source Snapshot rejects competing changes and same-value ABA replacement without blocking unrelated Commits. Empty Selection creates no revision or History Entry, Backspace is not an alias, and Delete during an Active Gesture uses Input Rejection without cancelling it. Under the same focus and idle rules, built-in `Ctrl/Cmd+A` (`KeyA` with only `Control` or `Meta`) prevents the default action synchronously and executes `selectAllCommand` to select all Nodes; custom shortcuts registered through `interactionShortcutService` take precedence, while `repeat` or an Active Gesture emits `inputRejected`.

## Dependencies and write direction

The Plugin statically requires Renderer, Session, Command, Kernel, and Port Services. It provides the Shortcut contribution Service and Node Placement Service and does not expose Active Gesture state.

```text
RendererService ─▶ Input / Hit / Capture / Projection
SessionService  ◀─ Selection / Viewport
CommandService  ◀─ Move/Create/Delete Commands ─▶ KernelService
```

Pointer move only replaces the Interaction Projection. Pointerup clears Preview and returns to idle before writing Box Selection/Viewport to Session or executing one Move Nodes Command. The Command reads the current complete Node, replaces only its position, and rejects competing writes using each Node's base position.

## Lifecycle and errors

One Activation owns one Gesture Pointer. Additional Pointers and Wheel during a Gesture have stable diagnostics. Pointer cancellation, lost capture, stale Node/Viewport evidence, Plugin unload, and dependency loss never commit Preview. Composite cleanup stops subscriptions, clears the Binding, releases Capture, clears state, and awaits Command Registration; peer failures remain visible through an `AggregateError`. Dependency recovery creates a fresh idle Activation.

## Non-goals and verification

The current version has no self-loop, business validation, capacity/type rules, Edge/Port box selection, lasso, Backspace deletion, Clipboard, confirmation UI, soft delete, snapping, pinch/touch tool, HTML overlay, text editing, collaboration presence, product UI, or generic Tool Registry. Successful behavior is verified through the complete Runtime + SVG seam in real Chromium.

## One-shot Node Placement

`nodePlacementService.begin(materializeNode)` starts one request. Its handle offers `cancel()` and a `result` Promise resolving to `{type: 'created', nodeId, commit}` or `{type: 'cancelled'}`; original failures reject. The synchronous application materializer receives `{worldPoint}` and returns a complete Node. Install Node Editing for the public Create Node Command; Basic Composition already includes it.

Interaction routes placement and ordinary gestures together. A primary click begins and ends on blank Canvas below the existing drag threshold, creates once and selects the new Node. Entity clicks and drags do not place or also select/drag. Esc cancels. Idle placement retains pan/zoom, while a candidate click cannot commit across a Viewport change. The Example uses the point as the Node top-left and provides cursor/prompt feedback.

## Connection rules and feedback

Supply a synchronous function as `interaction.connectionRule` in Basic Composition. It receives `{ source, target, view, ports, reconnectingEdgeId? }` and returns `{ type: 'allow' }` or `{ type: 'deny', reason: { code, message } }`. Both reason fields must be nonempty strings. Each installation captures its rule. Compute decisions from these inputs and fixed configuration, without writing the graph or allocating IDs. When reconnecting an existing Edge, `reconnectingEdgeId` identifies the moving Edge so rules can exclude it.

Create Edge and Reconnect Edge Commands also check the latest state when called without a mouse materializer. A denial rejects with `CONNECTION_REJECTED` and details containing `reasonCode` and `reasonMessage`. Invalid results raise `INVALID_CONNECTION_DECISION`. Callback errors retain their identity. Import, Paste, Duplicate, History and direct Transactions retain their respective contracts.

Read idle, preview or rejected snapshots through `connectionFeedbackService.getSnapshot()` on the bound service and subscribe with `subscribe(listener)`. Graph and Port changes refresh a stationary candidate. Render the invalid or rejected reason message as plain text. Subscription does not immediately call the listener. Obtain a new service after Activation ends.
