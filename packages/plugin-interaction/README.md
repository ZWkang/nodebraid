# @nodebraid/plugin-interaction

> Documentation: [English](https://zwkang.github.io/nodebraid/en/modules/plugin-interaction) · [简体中文](https://zwkang.github.io/nodebraid/modules/plugin-interaction)

Interaction Runtime Plugin for NodeBraid Canvas Runtime instances.

The Plugin consumes Renderer Input and Hit Result through the narrow Renderer
Service and owns one Interaction Projection Binding. It writes stable Selection
and Viewport through Session, while Node Drag and Edge Connection commit stable
Document results through typed Commands and one Kernel Transaction.

The current interaction slice supports Node, Edge, Port, Canvas click selection,
additive Box Selection, multi-Node Drag preview, middle-button and Space-assisted
Pan, pointer-anchored Wheel Zoom, and optional mouse-only Port-aware or
Node-level Edge Connection through an application-owned Edge materializer. Port
definitions come from `@nodebraid/plugin-port`; Interaction validates exact
source/target roles and current definition stability before one commit. Drag
threshold, Wheel policy, Zoom bounds, and Connection materialization are explicit
readonly Plugin configuration. All pointer-move previews stay outside Kernel and
Session until pointerup. Primary dragging from empty Canvas space publishes a
backend-neutral World Rect and selects intersecting Nodes from the current Kernel
View only when the Gesture ends.

While the Renderer owns Focus and no Gesture is active, unmodified logical or
physical `Delete` or `Backspace` keydown executes `interaction.selection.delete`
(when not composing, not repeating, and not in `'read-only'` mode). Applications
may override `Delete` or `Backspace` by registering a custom shortcut through
`interactionShortcutService`. The Command removes explicitly selected Edges plus
every incident Edge of selected Nodes and their transitive `parentId`
descendants before removing the full deduplicated Node closure, all in one
synchronous Transaction (preserving children remains the job of
`ungroupNodeCommand`). Selection and source Canvas Snapshot identity evidence
validates every deleted Node, descendant closure, direct children, and incident
Edge against competing changes (including same-value ABA replacement) without
blocking unrelated Commits. Empty Selection is a no-op; modified `Delete`/
`Backspace` inputs do not trigger built-in deletion. Interactive Node Drag on
`pointer.down` likewise expands selected Nodes to their deduplicated,
canonically sorted transitive descendant closure (while programmatic
`moveNodesCommand` stays explicit) and cancels as stale if an external Commit
alters any dragged Node's position or `parentId` membership. Unmodified `Space`
keydown synchronously requests `{ defaultAction: 'prevent' }` to prevent page
scrolling during Space-assisted Pan. Shortcut bindings registered via
`interactionShortcutService` reject repeated keydown events by default unless
`allowRepeat: true` is declared.

Each Activation owns one primary Gesture Pointer. Additional Pointers and Wheel
input during a Gesture are rejected through stable diagnostics. Pointer cancel,
lost capture, stale Document or Viewport evidence, unload, and dependency loss
all end the Gesture without committing Preview state. Cleanup releases Input,
Projection, Capture, local state, and all three Command registrations as one
failure-preserving lifecycle operation.

## One-shot Node placement

`interactionPlugin` also provides `nodePlacementService`. Install
`@nodebraid/plugin-node-editing` in the same Host so its Create Node Command is
available. The placement Service focuses the Renderer and owns the input routing;
applications do not add a competing DOM or Renderer Input listener.

```ts
const placement = services.placement.begin(({ worldPoint }) => ({
  id: allocateNodeId(),
  type: 'note',
  position: worldPoint,
  size: { width: 180, height: 90 },
  data: { text: '' },
}));

const result = await placement.result;
// result.type is 'created' (with nodeId and commit) or 'cancelled'.
// placement.cancel() only affects this request before its Command starts.
```

A complete primary click on blank Canvas creates once, then returns to ordinary
editing. Entity clicks and movement beyond the existing drag threshold do not
create or run selection/drag behavior, and leave the request armed. Pan and Wheel
Zoom remain available before a candidate click. A Viewport change during that
click invalidates the candidate. Escape, explicit cancellation, replacement and
Activation disposal end the appropriate waiting request; old handles cannot
cancel later requests. There is no following Node preview.

The application materializer runs synchronously once for an accepted click and
receives a captured world point. Its Node values and schema remain application
owned. A successful Commit is selected only while the request remains current
and no newer Selection has appeared. The pure Create Command does not change
Selection. Cancellation after Command execution starts cannot undo a Commit.

Materialization and pre-commit failures reject `result` with the original error;
cleanup failures remain explicit. Selection or rendering failures after Commit
do not roll back Document or History. A failure occurring after a reentrant
cancellation has already settled `result` is reported through the existing
Fault Reporter as `nodebraid.plugin.interaction.node-placement.fault`.

## Development

Run package scripts from the monorepo root. Public-seam tests also build History
because they verify Delete Undo/Redo with the real Runtime plugins.

```bash
bun run --filter '@nodebraid/plugin-interaction' build:dependencies
bun run --filter '@nodebraid/plugin-interaction' build:test-dependencies
bun run --filter '@nodebraid/plugin-interaction' typecheck
bun run --filter '@nodebraid/plugin-interaction' test
bun run --filter '@nodebraid/plugin-interaction' build
```

## License

[MIT](./LICENSE)

Optional `connectionRule` validates both candidate previews and public Create/Reconnect Edge commands. Dragging an `edge-endpoint` Hit Result starts an `edge-reconnection` preview without requiring `materializeEdge`, passes `reconnectingEdgeId` to `connectionRule`, and commits `reconnectEdgeCommand` (`interaction.edge.reconnect`) in one Kernel Transaction preserving Edge ID, type, opaque data, and the untouched endpoint. Read live and rejected candidate snapshots from the bound `connectionFeedbackService`. Dragging an `edge-waypoint` Hit Result or dragging/double-clicking on a selected Edge previews via `EdgeWaypointDragInteractionProjection` (with `gridSnap` and `'read-only'` gating) and commits atomically via `updateEdgeWaypointsCommand` (`interaction.edge.waypoints.update`, with `baseWaypoints` staleness guard and `undefined` resetting to automatic routing); double-clicking or pressing `Delete`/`Backspace` on a focused or hovered waypoint removes it in one Undo/Redo step. See the Interaction module guide for decision, lifecycle and failure contracts.

Optional `gridSnap` config and the live `gridSnapService` snap Node Drag and Node Resize candidates in world coordinates. For Node Drag, the dragged Node acts as the anchor while preserving relative positions across multi-selection; holding `Shift` during an active Node Drag (updating live on `pointer.move` and `ShiftLeft`/`ShiftRight` `key.down`/`key.up`) locks movement to the dominant axis (`|dx| >= |dy|` locks Y, otherwise locks X) while keeping exact `basePosition` without snapping drift on the locked axis. For Node Resize, dragging a single selected sized Node's corner `resize-handle` past `dragThreshold` previews via `NodeResizeInteractionProjection` (clamped to `InteractionConfig.minNodeSize`, defaulting to `DEFAULT_MIN_NODE_SIZE` `24×24`, without flipping past the opposite edge, and constrained by gesture-start `gridSnapService` and `'read-only'` mode gating) and commits `position + size` atomically via `resizeNodeCommand` (`interaction.node.resize`) on release (returning `null` with no History entry on zero net change, rejecting stale geometry with `STALE_GESTURE`, and preserving unrelated Commits and same-Node `data` edits). `Escape` or `pointer.cancel` cancels an active Node Drag or Node Resize without committing.

Optional `autoPan` (`AutoPanConfig`: `{ enabled, edgeMargin?, maxSpeed? }`, default disabled with `edgeMargin: 36` and `maxSpeed: 640`) smoothly pans the viewport via `session.setViewport` (respecting `SessionConfig.translateExtent` and clamping frame `dt` to `50ms`) when an active `node-drag`, `box-selection`, `connection`, or `edge-reconnection` pointer enters the edge margin of `renderer.getProjectionSnapshot().targetSize`, recomputing world coordinates and projections continuously without falsely cancelling `box-selection` as stale (external viewport changes still cancel as stale) and stopping immediately on `pointer.up`, `pointer.cancel`, `Escape`, `focus.lost`, mode switch to `'read-only'`, tool switch, or `dispose()`.

Optional `boxSelection` (`BoxSelectionConfig`: `{ mode?: 'intersect' | 'contain' | 'directional', includeEdges?: boolean }`, default `{ mode: 'intersect', includeEdges: false }` for 100% ADR-0071 backward compatibility) selects sized Nodes by intersection, full containment, or drag direction (`endX >= startX` uses `'contain'`, `endX < startX` uses `'intersect'`), and optionally matches Edges along their node-center / `edge.waypoints` polyline in canonical sorted order (merging canonically on additive `Shift` box selection).

`InteractionConfig.connection` also supports optional `magneticRadius` (screen pixels, default `0` off) to snap connection and reconnection drags to the nearest valid compatible Port or Node anchor by `PortRole` and `connectionRule` without being shadowed by closer incompatible Ports, and optional `onDropOnCanvas` (non-`'read-only'` only) when releasing a valid source drag on empty Canvas space. Optional `InteractionConfig.nodeDrop` supports `reparentToGroup` (`{ enabled, isGroupNode? }`, publishing `NodeDragInteractionProjection.dropTarget` and atomically updating `position + parentId` in one `moveNodesCommand` Transaction with stale and cycle guards) and `onDropOnEdge` for single-Node edge-insertion workflows (ADR-0126).

## Extensible Interaction Tools and Hover

`interactionPlugin` also provides `interactionToolService` for mutually exclusive interaction modes under the single `renderer.bindInteractionProjection()` and `renderer.subscribeInput()` authority (ADR-0097). `'select'` is reserved as the built-in default tool. Custom tools register with a unique ID, receive a per-activation mediated `InteractionToolContext` (`setProjection`, `capturePointer`, `releasePointer`, `hitTest`, `focus`, `kernel`, `session`, `commands`, `ports`, `diagnostics`), and are synchronously cancelled—clearing projection, releasing all captured pointers, and falling back to `'select'`—on tool switch, `Escape`, Document reset (`history.establish-baseline` or explicit `reset` transaction origin), registration `dispose()`, or Activation disposal. Stale, inactive, or disposed tool context calls fail explicitly with `InteractionError`.

Keyboard handling (shortcuts, `Delete`, `Space`, `Escape`, keyboard navigation, zoom shortcuts, and custom tool keyboard routing) ignores `key.down`/`key.up` inputs while `input.isComposing === true` without preventing browser defaults.

Optional `keyboardNavigation` (`KeyboardNavigationConfig`: `{ enabled?: boolean, onActivate?: (target: KeyboardActivationTarget) => void }`, default `{ enabled: true }`) traverses committed Nodes then Edges in canonical ascending ID order on `Tab` / `Shift+Tab` (without trapping `Tab` on empty graphs) and emits `interactionDiagnosticEvents.entityActivated` plus invokes `onActivate` on unmodified `Enter` for a single selected entity (isolating callback faults via `keyboardNavigationFault`). Optional `zoomShortcuts` (`ZoomShortcutsConfig`: `{ enabled?: boolean, zoomStep?: number, fitPadding?: number }`, default `{ enabled: true, zoomStep: 1.25, fitPadding: 48 }`) binds `Mod+=`/`+` (zoom in), `Mod+-` (zoom out), `Mod+0` (reset 100%), and `Mod+1` (fit view) around the viewport center through `sessionService` bounds in both `'edit'` and `'read-only'` modes; custom shortcuts registered via `interactionShortcutService` take precedence.

`interactionHoverService` provides an Activation-scoped read-only `HoverSnapshot` (`{ target: HitResult | null, screenPoint: ScreenPoint | null }`, `getSnapshot()`, `subscribe(listener)`). It updates on idle `pointer.move` through the single input authority via `renderer.hitTest`, deduplicates identical snapshots for reference stability, and clears on `pointer.leave`, `focus.lost`, Document `reset`, active drag/pan/tool gestures, and Activation disposal.
