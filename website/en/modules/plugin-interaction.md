---
title: '@nodebraid/plugin-interaction'
description: The Runtime Plugin that interprets Renderer Input as Selection, Box Selection, Delete, Drag/Grid Snap, Pan, Wheel Zoom, Edge Connection/Reconnection, Node Placement, Shortcuts, and an extensible Tool Host.
---

# `@nodebraid/plugin-interaction`

::: warning Package is not publicly released
This name identifies the current source module boundary; it does not mean the package can be installed from npm. Follow the [Quick Start](/en/guide/quick-start) to verify it from source.
:::

## The problem it solves

A Renderer publishes input facts and Hit Results; it should not decide product behavior. This Plugin owns the single input and projection authority, the built-in `'select'` gesture state machine, and the Activation-scoped Interaction Tool Host above Renderer, Session, Command, Kernel, and Port. It interprets raw input as backend-neutral selection, dragging, viewport, and connection behavior without creating a second Document write path.

## What it provides

- `interactionPlugin`: the single input and projection authority, providing `connectionFeedbackService`, `interactionShortcutService`, `nodePlacementService`, `gridSnapService`, `interactionHoverService`, `interactionModeService`, and `interactionToolService` within one Activation;
- `InteractionConfig` / `EffectiveInteractionConfig`: `dragThreshold` (default `4`), `wheelZoomSensitivity` (default `0.002`), `minZoom` (default `0.1`), `maxZoom` (default `8`), `wheelMode` (`'zoom' | 'pan-and-pinch'`, default `'zoom'`), `touchGestures` (default `false`; enables two-finger `viewport-pinch` zoom/pan and single-touch/pen interactions), optional synchronous `connectionRule` (`ConnectionRule`, `ConnectionRuleContext`, `ConnectionRuleReason`, `ConnectionDecision`), optional `connection` (`ConnectionConfig`: `materializeEdge: ConnectionMaterializer` receiving `ConnectionMaterializationInput`), optional initial `gridSnap` (`GridSnap`, default `{ enabled: false }`), optional initial `mode` (`InteractionMode`, default `'edit'`), optional `autoPan` (`AutoPanConfig`, disabled by default, `edgeMargin` default `36`, `maxSpeed` default `640`), optional `boxSelection` (`BoxSelectionConfig`, `BoxSelectionMode`, default `{ mode: 'intersect', includeEdges: false }`), and optional `minNodeSize` (`Size`, default `DEFAULT_MIN_NODE_SIZE` `{ width: 24, height: 24 }`);
- `moveNodesCommand`: ID `interaction.nodes.move` (`MoveNodeInput`, `MoveNodesInput`, `MoveNodesResult`), updating all target Nodes in one synchronous Transaction;
- `resizeNodeCommand`: ID `interaction.node.resize` (`ResizeNodeInput`, `ResizeNodeResult`, `DEFAULT_MIN_NODE_SIZE`), atomically committing one Node's `position + size` in a single synchronous Transaction, returning `null` without a History entry on zero net change, and rejecting concurrent position/size mutation or deletion with `STALE_GESTURE` without blocking unrelated Commits or same-Node `data` edits;
- `updateEdgeWaypointsCommand`: ID `interaction.edge.waypoints.update` (`UpdateEdgeWaypointsInput`, `UpdateEdgeWaypointsResult`), guarded by `baseWaypoints` staleness checks, resetting to automatic routing when `undefined` (or empty), and committing atomically in one synchronous Transaction for one-step Undo/Redo;
- `createEdgeCommand`: ID `interaction.edge.create` (`CreateEdgeInput`, `CreateEdgeResult`), creating one complete Edge in a synchronous Transaction;
- `reconnectEdgeCommand`: ID `interaction.edge.reconnect` (`ReconnectEdgeInput`, `ReconnectEdgeResult`), reconnecting one endpoint of an existing Edge in one synchronous Transaction while preserving Edge ID, type, opaque data, and the untouched endpoint;
- `deleteSelectionCommand`: ID `interaction.selection.delete` (`DeleteSelectionInput`, `DeleteSelectionResult`), deleting one canonical target closure in a synchronous Transaction;
- `selectAllCommand`: ID `interaction.selection.select-all`, selecting every Node in the current Document (`edgeIds: []`) in Session without creating a Kernel Commit or History Entry;
- `interactionShortcutService` and `defineInteractionShortcut` (`InteractionKeyboardShortcut`, `InteractionShortcutBinding`, `InteractionShortcutRegistration`, `InteractionShortcutService`): unified registration and dispatch for input-free typed Command shortcuts;
- `nodePlacementService` (`NodeMaterializationInput`, `NodeMaterializer`, `NodePlacement`, `NodePlacementResult`, `NodePlacementService`): one-shot blank-Canvas click placement;
- `connectionFeedbackService` (`ConnectionFeedbackService`): reactive snapshot subscription for connection/reconnection preview and rejection states;
- `gridSnapService` (`GridSnap`, `GridSnapService`): read, subscribe, and dynamically update drag grid snapping;
- `interactionHoverService` (`HoverSnapshot`, `InteractionHoverService`): read and subscribe to the current hovered target snapshot;
- `interactionModeService` (`InteractionMode`, `InteractionModeService`): read, subscribe, and dynamically switch between `'edit'` and `'read-only'` modes;
- `interactionToolService` (`InteractionTool`, `InteractionToolCancelReason`, `InteractionToolContext`, `InteractionToolRegistration`, `InteractionToolService`, `InteractionToolSnapshot`): register and switch mutually exclusive custom tools under the single projection authority (ADR-0097);
- `InteractionError` / `InteractionErrorCode`: all 30 structured error codes (including `INVALID_RESIZE`, listed below);
- `interactionDiagnosticEvents`: `pointerRejected`, `inputRejected`, `gestureCancelled`, `connectionFeedbackFault`, `connectionMaterializerFault`, `gridSnapFault`, `hoverFault`, `modeFault`, `nodePlacementFault`, `toolFault`, and `commandFault`.

Shortcut consumer Plugins register an immutable physical-code/modifier-alternatives value and an input-free typed Command, optionally declaring `allowInReadOnly` (default `false`) and `allowRepeat` (default `false`). Interaction owns conflicts, repeat gating, Active Gesture arbitration, read-only write gating, capability unavailability, execution abort, and Input Disposition; consumers never subscribe to Renderer Input directly.

The current version also includes Port-aware and Node-level Edge Connection and Edge Reconnection (mouse by default, plus touch/pen when `touchGestures: true`). Renderer supplies Port hits for Nodes with definitions, source/target Anchors for Nodes without them, and `edge-endpoint` reconnection handles for selected Edges. An application materializer owns new Edge ID, type, and data; Interaction validates source/target roles, current Port definitions, and optional `connectionRule`, then commits one typed Command (`createEdgeCommand` or `reconnectEdgeCommand`) on pointerup.

A primary-pointer drag from empty Canvas space enters Box Selection after the threshold. Its Preview contains only a World Rect; pointerup evaluates Node position/size from the current Kernel View using optional `boxSelection` config (`mode: 'intersect' | 'contain' | 'directional'`, `includeEdges`; default `{ mode: 'intersect', includeEdges: false }` for 100% ADR-0071 compatibility) and writes Session Selection. `'directional'` selects by containment when dragging left-to-right (`endX >= startX`) and by intersection when dragging right-to-left (`endX < startX`); `includeEdges: true` also matches Edges along their node-center / `edge.waypoints` polyline in canonical sorted order. Shift, Control, or Meta merges with the existing Selection, while middle-button and Space Pan keep priority.

When the Renderer owns Focus and no Active Gesture exists, unmodified logical `key` or physical `code` `Delete` or `Backspace` removes the current Selection (`isComposing === true` inputs are silently ignored without preventing browser default; `'read-only'`, `repeat`, and Active Gesture emit `inputRejected` without cancelling the gesture; and custom shortcuts registered through `interactionShortcutService` take precedence). Explicit Edges and every incident Edge of selected Nodes and their transitive `parentId` descendants are removed before removing the full deduplicated Node closure in one atomic Transaction (preserving children stays the responsibility of `ungroupNodeCommand`). Target identity evidence from the exact source Snapshot guards the entire Node closure, direct children, and incident Edges against competing changes and same-value ABA replacement without blocking unrelated Commits. Empty Selection creates no revision or History Entry, and modified `Delete`/`Backspace` keys do not trigger built-in deletion. Interactive Node Drag on `pointer.down` expands selected Nodes to their deduplicated, canonically sorted transitive descendant closure (while programmatic `moveNodesCommand` remains explicit) and cancels as stale if an external Commit mutates any dragged Node's position or `parentId` membership. Unmodified `Space` keydown synchronously requests `{ defaultAction: 'prevent' }` to prevent page scrolling during Space-assisted Pan. Under the same focus and idle rules, built-in `Ctrl/Cmd+A` (`KeyA` with only `Control` or `Meta`) prevents the default action synchronously and executes `selectAllCommand` to select all Nodes; custom shortcuts registered through `interactionShortcutService` take precedence, while `repeat` or an Active Gesture emits `inputRejected`.

## Dependencies and write direction

The Plugin statically requires Renderer, Session, Command, Kernel, and Port Services. It provides `connectionFeedbackService`, `interactionShortcutService`, `nodePlacementService`, `gridSnapService`, `interactionHoverService`, `interactionModeService`, and `interactionToolService`, and does not expose internal Active Gesture state.

```text
RendererService ─▶ Input / Hit / Capture / Projection
SessionService  ◀─ Selection / Viewport
CommandService  ◀─ Move/Create/Reconnect/Delete Commands ─▶ KernelService
```

Pointer move only replaces the Interaction Projection. Pointerup clears Preview and returns to idle before writing Box Selection/Viewport to Session or executing one Move, Create, or Reconnect Command. `moveNodesCommand` reads the current complete Node, replaces only its position, and rejects competing writes using each Node's base position.

## Lifecycle and errors

Single-pointer gestures are owned by one Gesture Pointer per Activation; enabling `touchGestures: true` adds two-finger `viewport-pinch` zoom/pan and single-touch/pen gestures, while `wheelMode: 'pan-and-pinch'` supports trackpad pan and pinch-zoom. Additional invalid Pointers and Wheel during a Gesture have stable diagnostics. Pointer cancellation, lost capture, stale Node/Viewport evidence, Plugin unload, and dependency loss never commit Preview. Composite cleanup stops subscriptions, clears the Binding, releases Capture, tears down any active custom tool, clears state, and awaits Command Registration; peer failures remain visible through an `AggregateError`. Dependency recovery creates a fresh idle Activation.

| Code                                                                        | Condition                                                                              |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `INVALID_CONFIG`                                                            | Unknown `InteractionConfig` field or invalid threshold, zoom, rule, materializer, snap |
| `INVALID_MOVE` / `INVALID_RESIZE` / `INVALID_CONNECTION` / `INVALID_DELETE` | Invalid input to Move, Resize Node, Create/Reconnect Edge, or Delete Selection Command |
| `CONNECTION_REJECTED` / `INVALID_CONNECTION_DECISION`                       | Synchronous `connectionRule` denied a connection or returned a malformed decision      |
| `CONNECTION_FEEDBACK_DISPOSED`                                              | Accessing or subscribing to a stale `connectionFeedbackService` after Activation ends  |
| `INVALID_SHORTCUT` / `SHORTCUT_ALREADY_REGISTERED` / `SHORTCUT_DISPOSED`    | Invalid shortcut value, conflicting combination, or registration after Activation ends |
| `INVALID_NODE_PLACEMENT` / `PLACEMENT_BUSY` / `PLACEMENT_DISPOSED`          | Invalid placement materializer, active-gesture conflict, or Activation ended           |
| `INVALID_GRID_SNAP` / `GRID_SNAP_DISPOSED`                                  | Invalid `gridSnapService.set()` argument or service access after Activation ends       |
| `INVALID_INTERACTION_MODE` / `INTERACTION_MODE_DISPOSED` / `READ_ONLY`      | Invalid mode value, mode service access after Activation ends, or write in read-only   |
| `HOVER_DISPOSED`                                                            | Accessing or subscribing to a stale `interactionHoverService` after Activation ends    |
| `INVALID_TOOL` / `RESERVED_TOOL_ID` / `TOOL_ALREADY_REGISTERED`             | Invalid tool definition, registering reserved `'select'`, or duplicate tool ID         |
| `TOOL_NOT_FOUND` / `TOOL_INACTIVE` / `TOOL_DISPOSED`                        | Activating an unknown tool, inactive tool context call, or disposed registration/host  |
| `STALE_GESTURE` / `STALE_SELECTION`                                         | Competing Commit invalidated Node/Edge base evidence or Selection evidence             |

## Grid Snap (`gridSnapService`)

`GridSnap` is `{ readonly enabled: false } | { readonly enabled: true; readonly step: number }` (`step` must be a finite positive number when enabled, and omitted when disabled). Provide an initial setting via `InteractionConfig.gridSnap` (disabled by default) or update and observe it during an Activation with `gridSnapService.set(next)`, `getSnapshot()`, and `subscribe(listener)`.

Starting a Node drag snapshots the current `GridSnap` value: when enabled, the anchor Node's candidate world coordinates snap to multiples of `step`, and every co-selected dragged Node translates by the same snapped delta to preserve relative spacing. Holding `Shift` during an active `node-drag` (updating live on `pointer.move` and `ShiftLeft`/`ShiftRight` `key.down`/`key.up`) locks movement to the dominant axis (`|dx| >= |dy|` locks Y, otherwise locks X) while preserving exact `basePosition` with zero snapping drift on the locked axis; releasing `Shift` restores free 2D movement immediately. Invalid values throw `INVALID_GRID_SNAP`, calls after Activation ends throw `GRID_SNAP_DISPOSED`, and subscriber faults report through `interactionDiagnosticEvents.gridSnapFault`.

## Node Resize (`resizeNodeCommand`)

When a single sized Node is selected, dragging a Renderer-reported `resize-handle` (`nw` / `ne` / `se` / `sw`) beyond `dragThreshold` publishes live `NodeResizeInteractionProjection` updates, constrained by the gesture-start `gridSnapService` snapshot and clamped to `InteractionConfig.minNodeSize` (default `24×24`) without flipping past the opposite edge. Releasing clears preview and atomically commits `position + size` via `resizeNodeCommand` (`interaction.node.resize`) so one Undo/Redo restores both; zero net change returns `null` without creating a History entry. `Escape`, `pointer.cancel`, switching to `'read-only'`, or concurrent position/size mutation or deletion of the target Node cancels the gesture and restores baseline geometry, while unrelated Commits and same-Node `data` edits do not interfere. Pressing a resize handle in `'read-only'` mode emits `inputRejected` (`gestureType: 'node-resize'`, `reason: 'read-only'`).

## Edge Waypoint Editing (`updateEdgeWaypointsCommand`)

When an Edge is selected, dragging an existing `edge-waypoint` handle or dragging along the selected Edge beyond `dragThreshold` publishes live `EdgeWaypointDragInteractionProjection` updates (honoring `gridSnap`) and atomically commits via `updateEdgeWaypointsCommand` (`interaction.edge.waypoints.update`) on release. Double-clicking a selected Edge inserts a waypoint on the nearest segment, while double-clicking or pressing `Delete`/`Backspace` on a focused or hovered waypoint removes it (passing `undefined` when empty to restore automatic routing). All insert, drag, and delete operations support one-step Undo/Redo; concurrent target Edge or waypoint edits reject/cancel with `STALE_GESTURE`, and `Escape`, `pointer.cancel`, or `'read-only'` mode never commit.

## Edge Auto-Pan (`autoPan`, ADR-0122)

Enable edge-triggered auto-pan via `InteractionConfig.autoPan` (`{ enabled, edgeMargin?, maxSpeed? }`, disabled by default; `edgeMargin` defaults to `36` logical CSS px, `maxSpeed` defaults to `640` logical CSS px/s):

- During active `node-drag`, `box-selection`, `connection`, and `edge-reconnection` gestures, when the pointer enters the edge margin of `renderer.getProjectionSnapshot().targetSize`, smooth per-axis velocity drives `session.setViewport` incrementally (obeying `SessionConfig.translateExtent`, clamping frame `dt` to `50ms`, using `requestAnimationFrame` with `setTimeout` fallback) and recomputes gesture world coordinates and projections so preview geometry matches committed results;
- During `box-selection`, viewport updates driven by auto-pan advance the box-selection viewport baseline without triggering stale cancellation while keeping `startWorldPoint` anchored in world space; external `session.setViewport` calls still trigger stale cancellation;
- Auto-pan stops immediately and cancels scheduled frames/timers on `pointer.up`, `pointer.cancel`, `Escape`, `focus.lost`, mode switch to `'read-only'`, tool switch, or plugin `dispose()`.

## Extensible Interaction Tool Host (`interactionToolService`, ADR-0097)

`interactionPlugin` remains the sole `renderer.bindInteractionProjection()` writer and sole `renderer.subscribeInput()` consumer per Renderer Activation. The reserved built-in `'select'` tool owns all default behavior (selection, box selection, drag, grid snap, pan, zoom, connection, reconnection, deletion, shortcuts, and one-shot placement).

- External plugins register custom tools via `interactionToolService.register(tool)` with a unique non-empty `id` (`'select'` is reserved and throws `RESERVED_TOOL_ID`; duplicates throw `TOOL_ALREADY_REGISTERED`) and receive an `InteractionToolRegistration` with `dispose()`;
- Switch tools exclusively with `setActiveTool(toolId)` and observe `{ activeToolId, toolIds }` via `getSnapshot(): InteractionToolSnapshot` and `subscribe(listener)`;
- `InteractionTool` supports `onActivate(context)`, `onDeactivate()`, `onInput(input, context)`, `decideDisposition(input)`, and `onCancel(reason)` (`'switch' | 'escape' | 'reset' | 'dispose'`);
- `InteractionToolContext` exposes activation-scoped `kernel`, `session`, `commands`, `ports`, and `diagnostics`, plus mediated `setProjection(projection | null)`, `capturePointer`, `releasePointer`, `hitTest`, and `focus` (including semantic projections such as `TransientPathOverlayProjection`);
- Switching tools, `Escape`, Document `reset` (including `establishHistoryBaselineCommand`), or disposal synchronously revokes the old context, clears projection through the single binding, releases all pointers captured by that tool, runs cancel/deactivate callbacks, and falls back to `'select'`. Stale or inactive context calls throw `TOOL_INACTIVE`, and disposed registrations or Activations throw `TOOL_DISPOSED`. Faults in `onInput`, `decideDisposition`, and `subscribe` listeners are contained and reported via `interactionDiagnosticEvents.toolFault`, while lifecycle hooks (`onActivate`, `onCancel`, `onDeactivate`) throw synchronously to callers (or aggregate concurrent cleanup failures into an `AggregateError`).

## One-shot Node Placement

`nodePlacementService.begin(materializeNode)` starts one request. Its handle offers `cancel()` and a `result` Promise resolving to `{type: 'created', nodeId, commit}` or `{type: 'cancelled'}`; original failures reject. The synchronous application materializer receives `{worldPoint}` and returns a complete Node. Install Node Editing for the public Create Node Command; Basic Composition already includes it.

Interaction routes placement and ordinary gestures together. A primary click begins and ends on blank Canvas below the existing drag threshold, creates once and selects the new Node. Entity clicks and drags do not place or also select/drag. Esc cancels. Idle placement retains pan/zoom, while a candidate click cannot commit across a Viewport change. The Example uses the point as the Node top-left and provides cursor/prompt feedback.

## Connection rules and feedback

Supply a synchronous function as `interaction.connectionRule` in Basic Composition. It receives `{ source, target, view, ports, reconnectingEdgeId? }` and returns `{ type: 'allow' }` or `{ type: 'deny', reason: { code, message } }`. Both reason fields must be nonempty strings. Each installation captures its rule. Compute decisions from these inputs and fixed configuration, without writing the graph or allocating IDs. When reconnecting an existing Edge, `reconnectingEdgeId` identifies the moving Edge so rules can exclude it.

Create Edge and Reconnect Edge Commands also check the latest state when called without a mouse materializer. A denial rejects with `CONNECTION_REJECTED` and details containing `reasonCode` and `reasonMessage`. Invalid results raise `INVALID_CONNECTION_DECISION`. Callback errors retain their identity. Import, Paste, Duplicate, History and direct Transactions retain their respective contracts.

Read idle, preview or rejected snapshots through `getSnapshot()` on the bound `connectionFeedbackService` and subscribe with `subscribe(listener)`. Graph and Port changes refresh a stationary candidate. Render the invalid or rejected reason message as plain text. Subscription does not immediately call the listener. Obtain a new service after Activation ends.

## Keyboard Navigation and Zoom Shortcuts (ADR-0125)

Configure `InteractionConfig.keyboardNavigation` (`{ enabled?: boolean; onActivate?: (target: KeyboardActivationTarget) => void }`, default `{ enabled: true }`) and `InteractionConfig.zoomShortcuts` (`{ enabled?: boolean; zoomStep?: number; fitPadding?: number }`, default `{ enabled: true, zoomStep: 1.25, fitPadding: 48 }`), snapshotted once by `@nodebraid/preset-basic`:

- Outside IME composition and active gestures, `Tab` / `Shift+Tab` cycles single-entity selection in canonical order (all Nodes by ascending ID, then all Edges by ascending ID) without trapping `Tab` on empty graphs;
- Non-repeat `Enter` activates the single selected committed entity, emitting `interactionDiagnosticEvents.entityActivated` and invoking optional `onActivate(target)` in both `'edit'` and `'read-only'` modes (isolating callback faults through `keyboardNavigationFault`);
- `Mod+=`/`+` (zoom in), `Mod+-` (zoom out), `Mod+0` (reset to 100%), and `Mod+1` (fit view with `fitPadding`) update the viewport via `session.setViewport` around target center while honoring `minZoom`/`maxZoom` and `SessionConfig` constraints; custom shortcuts registered via `interactionShortcutService` take precedence.

## Magnetic Connections and Workflow Drop Targets (ADR-0126)

- `InteractionConfig.connection` supports optional `magneticRadius?: number` (screen pixels, default `0` off) and `onDropOnCanvas?: (context: ConnectionCanvasDropContext) => void` (non-`'read-only'` only): when a connection drag does not directly hit a valid Port, the nearest compatible Port or Node anchor within radius matching `PortRole` and `connectionRule` is selected without being shadowed by closer incompatible Ports; releasing on empty Canvas space without a snapped target invokes `onDropOnCanvas`.
- `InteractionConfig.nodeDrop` supports optional `reparentToGroup?: { enabled: boolean; isGroupNode?: (node: Readonly<CanvasNode>) => boolean }` and `onDropOnEdge?: (context: NodeEdgeDropContext) => void`: dragging Nodes over a valid target group or a single Node over an unrelated Edge publishes `NodeDragInteractionProjection.dropTarget` (rendered as non-interactive `data-nodebraid-drop-target` in SVG); releasing atomically commits `position + parentId` in one `moveNodesCommand` Transaction (with stale and cycle guards and single-step Undo/Redo), and triggers `onDropOnEdge` after the move commits.

## Non-goals and verification

The current version excludes self-loops (rejected structurally; business connection rules are injected via `connectionRule`), Port box selection, a built-in lasso tool (custom tools can be composed via `interactionToolService`), object/alignment-guide snapping, Clipboard, confirmation UI, soft delete, HTML overlays, built-in text editing, collaboration presence, and product UI. Successful behavior is verified through the complete Runtime + SVG seam in real Chromium and package unit tests.
