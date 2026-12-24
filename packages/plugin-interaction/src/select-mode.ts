import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import {
  createWorldRect,
  type AlignmentGuide,
  type ConnectionAnchorIdentity,
  type ConnectionAnchorRole,
  type ConnectionFeedbackSnapshot,
  type NodeDragDropTarget,
  type WorldRect,
} from '@nodebraid/interaction-api';
import {
  getNodeDescendants,
  type CanvasCommit,
  type CanvasNode,
  type CanvasView,
  type EdgeEndpoint,
  type EdgeId,
  type NodeId,
  type Point,
  type Size,
} from '@nodebraid/kernel';
import { isConnectionTargetDefined } from '@nodebraid/port-api';
import type { CommandService } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import { createNodeCommand } from '@nodebraid/plugin-node-editing';
import type { PortService } from '@nodebraid/plugin-port';
import type { InteractionProjectionBinding, RendererService } from '@nodebraid/plugin-renderer';
import type { SessionService, Viewport } from '@nodebraid/plugin-session';
import type {
  HitResult,
  InputDisposition,
  KeyboardInput,
  PointerType,
  RendererInput,
  ResizeHandle,
} from '@nodebraid/renderer-api';

import {
  buildAlignmentGuides,
  collectReferenceNodeBounds,
  computeDraggedUnionBounds,
  resolveAlignmentSnapDeltas,
  type AlignmentAxisBounds,
  type AlignmentSnap,
} from './alignment-snap';
import { computeAutoPanVelocity, createAutoPanController } from './auto-pan';
import { computeBoxSelection } from './box-selection';
import { ConnectionRules } from './connection-rule';
import type { EffectiveInteractionConfig, MoveNodeInput, ResizeNodeInput } from './contracts';
import { interactionDiagnosticEvents } from './diagnostic-events';
import { snapCoordinate, type GridSnap } from './grid-snap';
import { InteractionError } from './interaction-error';
import type { InteractionMode } from './interaction-mode';
import { decideKeyboardNavigationDisposition, handleKeyboardNavigationInput } from './keyboard-navigation';
import type { NodeMaterializer, NodePlacementResult, NodePlacementService } from './node-placement';
import { computeNodeResizeGeometry } from './resize-node-command';
import { computeSnappedWaypoint, resolveWaypointInsertIndex, waypointsEqual } from './update-edge-waypoints-command';
import {
  connectionAnchorAvailable,
  emitGestureCancellation,
  endpointsEqual,
  endpointToAnchor,
  executeCreateEdge,
  executeDeleteSelection,
  executeMoveNodes,
  executeReconnectEdge,
  executeResizeNode,
  executeSelectAll,
  executeUpdateEdgeWaypoints,
  invalidSelfLoop,
  isEdgeEndpointHit,
  isEdgeWaypointHit,
  reconnectionEndpoints,
  sameAnchor,
  toConnectionAnchor,
  updateConnectionGesture,
  updateReconnectionGesture,
  type ConnectionGesture,
  type ConnectionLikeGesture,
  type EdgeReconnectionGesture,
  type SelectGestureCancellationReason,
} from './select-connection-helpers';
import { computeClickSelection } from './selection-transition';
import { findMagneticConnectionAnchor, resolveNodeDragDropTarget } from './workflow-drop-helpers';
import { decideZoomShortcutDisposition, handleZoomShortcutInput } from './zoom-shortcuts';

type SelectionTargetEntity =
  { readonly kind: 'node'; readonly id: NodeId } | { readonly kind: 'edge'; readonly id: EdgeId };

interface SelectionGesture {
  readonly type: 'selection';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  readonly startScreenPoint: Point;
  currentScreenPoint: Point;
  readonly targetEntity?: SelectionTargetEntity;
  completeClick?: () => void;
  readOnlyDragCandidate?: boolean;
  readOnlyDragRejected?: boolean;
}

interface NodeDragGesture {
  readonly type: 'node-drag';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  readonly startScreenPoint: Point;
  currentScreenPoint: Point;
  readonly startWorldPoint: Point;
  currentWorldPoint: Point;
  shiftPressed: boolean;
  readonly anchorNodeId: NodeId;
  readonly anchorBasePosition: Point;
  readonly gridSnap: GridSnap;
  readonly alignmentSnap: AlignmentSnap;
  readonly nodes: readonly Readonly<{
    nodeId: NodeId;
    basePosition: Point;
    baseParentId: NodeId | undefined;
    baseSize: Size | undefined;
  }>[];
  readonly nodeIdSet: ReadonlySet<NodeId>;
  active: boolean;
  moves?: readonly MoveNodeInput[];
  guides?: readonly AlignmentGuide[];
  dropTarget?: NodeDragDropTarget;
  containingGroupId?: NodeId;
  cachedReferenceRevision?: number;
  cachedReferenceBounds?: readonly AlignmentAxisBounds[];
  selectOnActivate?: () => void;
  completeClick?: () => void;
}

interface NodeResizeGesture {
  readonly type: 'node-resize';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  readonly startScreenPoint: Point;
  currentScreenPoint: Point;
  readonly startWorldPoint: Point;
  readonly nodeId: NodeId;
  readonly handle: ResizeHandle;
  readonly basePosition: Point;
  readonly baseSize: Size;
  readonly gridSnap: GridSnap;
  active: boolean;
  resize?: ResizeNodeInput;
}

interface EdgeWaypointDragGesture {
  readonly type: 'edge-waypoint-drag';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  readonly startScreenPoint: Point;
  currentScreenPoint: Point;
  readonly startWorldPoint: Point;
  readonly edgeId: EdgeId;
  readonly mode: 'move' | 'insert';
  readonly waypointIndex: number;
  readonly baseSource: EdgeEndpoint;
  readonly baseTarget: EdgeEndpoint;
  readonly baseWaypoints: readonly Point[];
  readonly gridSnap: GridSnap;
  active: boolean;
  waypoints?: readonly Point[];
  completeClick?: () => void;
}

interface ViewportPanGesture {
  readonly type: 'viewport-pan';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  readonly startScreenPoint: Point;
  currentScreenPoint: Point;
  readonly baseViewport: Viewport;
  active: boolean;
  viewport?: Viewport;
}

interface PinchPointer {
  readonly id: number;
  screenPoint: Point;
}

interface ScaledDistance {
  readonly value: number;
  readonly scale: 1 | 4;
}

interface ViewportPinchGesture {
  readonly type: 'viewport-pinch';
  readonly baseViewport: Viewport;
  readonly startMidpoint: Point;
  readonly startDistance: ScaledDistance;
  readonly pointers: readonly [PinchPointer, PinchPointer];
  active: boolean;
  viewport?: Viewport;
}

interface BoxSelectionGesture {
  readonly type: 'box-selection';
  readonly pointerId: number;
  readonly pointerType: PointerType;
  readonly startScreenPoint: Point;
  currentScreenPoint: Point;
  readonly startWorldPoint: Point;
  baseViewport: Viewport;
  readonly additive: boolean;
  active: boolean;
  rect?: WorldRect;
  completeClick: () => void;
}

interface NodePlacementRequest {
  readonly materializeNode: NodeMaterializer;
  readonly resolve: (result: NodePlacementResult) => void;
  readonly reject: (error: unknown) => void;
  phase: 'armed' | 'materializing' | 'committing' | 'settled';
}

interface NodePlacementGesture {
  readonly type: 'node-placement';
  readonly pointerId: number;
  readonly request: NodePlacementRequest;
  readonly startScreenPoint: Point;
  readonly baseViewport: Viewport;
  eligible: boolean;
}

type ActiveGesture =
  | SelectionGesture
  | NodeDragGesture
  | NodeResizeGesture
  | EdgeWaypointDragGesture
  | ViewportPanGesture
  | ViewportPinchGesture
  | BoxSelectionGesture
  | ConnectionGesture
  | EdgeReconnectionGesture
  | NodePlacementGesture;

type AutoPanGesture = NodeDragGesture | BoxSelectionGesture | ConnectionGesture | EdgeReconnectionGesture;

export interface SelectModeOptions {
  readonly renderer: RendererService;
  readonly session: SessionService;
  readonly kernel: KernelService;
  readonly commands: CommandService;
  readonly ports: PortService;
  readonly projection: InteractionProjectionBinding;
  readonly diagnostics: PluginDiagnostics;
  readonly config: EffectiveInteractionConfig;
  readonly rules: ConnectionRules | undefined;
  readonly publishFeedback: (next: ConnectionFeedbackSnapshot) => void;
  readonly getGridSnap: () => GridSnap;
  readonly getAlignmentSnap: () => AlignmentSnap;
  readonly getHoverTarget: () => HitResult | null;
  readonly getMode: () => InteractionMode;
  readonly handleShortcutInput: (input: KeyboardInput) => InputDisposition | undefined;
  readonly isClosing: () => boolean;
  readonly isSelectModeActive: () => boolean;
  readonly beforePlacementBegin: () => void;
}

export interface SelectModeHandler {
  readonly placement: NodePlacementService;
  getActiveGestureType(): string | undefined;
  handleInput(input: RendererInput): void | InputDisposition;
  decideDisposition(input: RendererInput): InputDisposition | undefined;
  onKernelCommit(commit: CanvasCommit): void;
  onPortsChanged(): void;
  onSessionChanged(): void;
  cancelEditingForReadOnly(): void;
  cancelForToolSwitch(): void;
  dispose(cleanupErrors: unknown[]): void;
}

/** @internal */
export function createSelectModeHandler(options: SelectModeOptions): SelectModeHandler {
  const {
    renderer,
    session,
    kernel,
    commands,
    ports,
    projection,
    diagnostics,
    config,
    rules,
    publishFeedback,
    getGridSnap,
    getAlignmentSnap,
    getHoverTarget,
    getMode,
    handleShortcutInput,
    isClosing,
    isSelectModeActive,
    beforePlacementBegin,
  } = options;

  let activeGesture: ActiveGesture | undefined;
  let focusedWaypoint: Readonly<{ edgeId: EdgeId; index: number }> | undefined;
  let placementRequest: NodePlacementRequest | undefined;
  let latestConnection: ConnectionLikeGesture | undefined;
  let spacePressed = false;
  const rejectedPointerIds = new Set<number>();
  let pendingRefresh: ConnectionLikeGesture | undefined;
  let autoPanPendingViewportUpdate = false;

  const magneticRadius = config.connection?.magneticRadius ?? 0;
  const nodeDropEnabled = config.nodeDrop.reparentToGroup.enabled || config.nodeDrop.onDropOnEdge !== undefined;

  const updateNodeDragDropState = (gesture: NodeDragGesture, view: CanvasView, viewport: Viewport): void => {
    if (!nodeDropEnabled) {
      gesture.dropTarget = undefined;
      gesture.containingGroupId = undefined;
      return;
    }
    const draggedTopLevelNodes = gesture.nodes.filter(
      (node) => node.baseParentId === undefined || !gesture.nodeIdSet.has(node.baseParentId),
    );
    const resolved = resolveNodeDragDropTarget({
      view,
      ports: ports.snapshot(view.snapshot),
      viewport,
      worldPoint: gesture.currentWorldPoint,
      draggedNodeIds: gesture.nodeIdSet,
      draggedTopLevelNodes,
      reparentEnabled: config.nodeDrop.reparentToGroup.enabled,
      isGroupNode: config.nodeDrop.reparentToGroup.isGroupNode,
      edgeDropEnabled: config.nodeDrop.onDropOnEdge !== undefined,
      singleDraggedNodeId: gesture.nodes.length === 1 ? gesture.anchorNodeId : undefined,
      onPredicateFault: (error) => {
        diagnostics.reportFault(error, {
          name: interactionDiagnosticEvents.commandFault,
          attributes: { gestureType: 'node-drag' },
        });
      },
    });
    gesture.dropTarget = resolved.dropTarget;
    gesture.containingGroupId = resolved.containingGroupId;
  };

  const updateGestureAfterAutoPan = (gesture: AutoPanGesture, viewport: Viewport): void => {
    const worldPoint: Point = {
      x: screenToWorldAxis(gesture.currentScreenPoint.x, viewport.x, viewport.zoom),
      y: screenToWorldAxis(gesture.currentScreenPoint.y, viewport.y, viewport.zoom),
    };
    if (gesture.type === 'node-drag') {
      gesture.currentWorldPoint = worldPoint;
      const view = kernel.read();
      const dragResult = computeNodeDragResult(gesture, worldPoint, view, viewport.zoom);
      gesture.moves = dragResult.moves;
      gesture.guides = dragResult.guides;
      updateNodeDragDropState(gesture, view, viewport);
      reapplyGestureProjection(gesture);
    } else if (gesture.type === 'box-selection') {
      gesture.rect = createWorldRect(gesture.startWorldPoint, worldPoint);
      reapplyGestureProjection(gesture);
    } else if (gesture.type === 'connection') {
      const hit = renderer.hitTest(gesture.currentScreenPoint);
      if (isClosing() || activeGesture !== gesture) return;
      updateConnectionGesture(gesture, worldPoint, hit);
      if (rules || magneticRadius > 0) refreshActiveConnection(gesture);
      else reapplyGestureProjection(gesture);
    } else {
      const hit = renderer.hitTest(gesture.currentScreenPoint);
      if (isClosing() || activeGesture !== gesture) return;
      updateReconnectionGesture(gesture, worldPoint, hit);
      if (rules || magneticRadius > 0) refreshActiveConnection(gesture);
      else reapplyGestureProjection(gesture);
    }
  };

  const autoPan = createAutoPanController((dtMs: number): boolean => {
    if (isClosing() || !isSelectModeActive() || !config.autoPan.enabled) return false;
    const gesture = activeGesture;
    if (!gesture || !isAutoPanGesture(gesture)) return false;
    try {
      const velocity = computeAutoPanVelocity(
        gesture.currentScreenPoint,
        renderer.getProjectionSnapshot().targetSize,
        config.autoPan,
      );
      if (velocity.vx === 0 && velocity.vy === 0) return false;
      if (dtMs > 0) {
        const dtSeconds = dtMs / 1000;
        const dx = velocity.vx * dtSeconds;
        const dy = velocity.vy * dtSeconds;
        const beforeViewport = session.getSnapshot().viewport;
        const candidateViewport: Viewport = {
          x: normalizeZero(beforeViewport.x + dx),
          y: normalizeZero(beforeViewport.y + dy),
          zoom: beforeViewport.zoom,
        };
        autoPanPendingViewportUpdate = true;
        try {
          session.setViewport(candidateViewport);
        } finally {
          autoPanPendingViewportUpdate = false;
        }
        if (isClosing() || !isSelectModeActive() || activeGesture !== gesture) return false;
        const afterViewport = session.getSnapshot().viewport;
        if (!viewportsEqual(beforeViewport, afterViewport)) {
          updateGestureAfterAutoPan(gesture, afterViewport);
          if (isClosing() || !isSelectModeActive() || activeGesture !== gesture) return false;
        }
      }
      const nextVelocity = computeAutoPanVelocity(
        gesture.currentScreenPoint,
        renderer.getProjectionSnapshot().targetSize,
        config.autoPan,
      );
      return nextVelocity.vx !== 0 || nextVelocity.vy !== 0;
    } catch (error) {
      if (!isClosing()) {
        diagnostics.reportFault(error, {
          name: interactionDiagnosticEvents.commandFault,
          attributes: { gestureType: gesture.type },
        });
      }
      return false;
    }
  });

  const syncAutoPan = (): void => {
    if (!config.autoPan.enabled || isClosing() || !isSelectModeActive()) {
      autoPan.stop();
      return;
    }
    const gesture = activeGesture;
    if (!gesture || !isAutoPanGesture(gesture)) {
      autoPan.stop();
      return;
    }
    const velocity = computeAutoPanVelocity(
      gesture.currentScreenPoint,
      renderer.getProjectionSnapshot().targetSize,
      config.autoPan,
    );
    if (velocity.vx !== 0 || velocity.vy !== 0) {
      autoPan.start();
    } else {
      autoPan.stop();
    }
  };

  const reapplyGestureProjection = (gesture: ActiveGesture): void => {
    if (gesture.type === 'node-drag' && gesture.active && gesture.moves) {
      projection.update({
        type: 'node-drag',
        nodes: gesture.moves,
        ...(gesture.guides && gesture.guides.length > 0 ? { guides: gesture.guides } : {}),
        ...(gesture.dropTarget ? { dropTarget: gesture.dropTarget } : {}),
      });
    } else if (gesture.type === 'node-resize' && gesture.active && gesture.resize) {
      projection.update({
        type: 'node-resize',
        nodeId: gesture.resize.nodeId,
        basePosition: gesture.resize.basePosition,
        baseSize: gesture.resize.baseSize,
        position: gesture.resize.position,
        size: gesture.resize.size,
      });
    } else if (gesture.type === 'edge-waypoint-drag' && gesture.active && gesture.waypoints) {
      projection.update({
        type: 'edge-waypoint-drag',
        edgeId: gesture.edgeId,
        baseWaypoints: gesture.baseWaypoints,
        waypoints: gesture.waypoints,
      });
    } else if (
      (gesture.type === 'viewport-pan' || gesture.type === 'viewport-pinch') &&
      gesture.active &&
      gesture.viewport
    ) {
      projection.update({
        type: 'viewport-pan',
        baseViewport: gesture.baseViewport,
        viewport: gesture.viewport,
      });
    } else if (gesture.type === 'connection') {
      projection.update({
        type: 'connection-preview',
        source: gesture.source,
        pointerWorldPoint: gesture.pointerWorldPoint,
        target: gesture.target,
      });
      if (activeGesture === gesture) {
        publishFeedback({ type: 'preview', source: gesture.source, target: gesture.target });
      }
    } else if (gesture.type === 'edge-reconnection') {
      projection.update({
        type: 'edge-reconnection',
        edgeId: gesture.edgeId,
        endpoint: gesture.endpoint,
        fixedAnchor: gesture.fixedAnchor,
        pointerWorldPoint: gesture.pointerWorldPoint,
        target: gesture.target,
      });
      if (activeGesture === gesture) {
        if (gesture.target.type === 'none') {
          publishFeedback({
            type: 'preview',
            edgeId: gesture.edgeId,
            endpoint: gesture.endpoint,
            source: gesture.endpoint === 'target' ? gesture.fixedAnchor : gesture.originalMovingAnchor,
            target: { type: 'none' },
          });
        } else {
          const directed = reconnectionEndpoints(gesture, gesture.target.anchor);
          publishFeedback({
            type: 'preview',
            edgeId: gesture.edgeId,
            endpoint: gesture.endpoint,
            source: directed.source,
            target:
              gesture.target.type === 'valid'
                ? { type: 'valid', anchor: directed.target }
                : { type: 'invalid', anchor: directed.target, reason: gesture.target.reason },
          });
        }
      }
    } else if (gesture.type === 'box-selection' && gesture.active && gesture.rect) {
      projection.update({ type: 'box-selection', rect: gesture.rect });
    }
  };

  const cancelGesture = (
    gesture: ActiveGesture,
    reason: SelectGestureCancellationReason,
    releasePointer: boolean,
  ): void => {
    if (activeGesture !== gesture) return;
    activeGesture = undefined;
    const errors: unknown[] = [];
    const attempt = (operation: () => void): void => {
      try {
        operation();
      } catch (error) {
        errors.push(error);
      }
    };
    attempt(() => autoPan.stop());
    if (hasPreview(gesture)) attempt(() => projection.update(null));
    if (releasePointer) {
      for (const pointerId of gesturePointerIds(gesture)) {
        attempt(() => renderer.releasePointer(pointerId));
      }
    }
    if ((gesture.type === 'connection' || gesture.type === 'edge-reconnection') && latestConnection === gesture) {
      publishFeedback({ type: 'idle' });
    }
    attempt(() => emitGestureCancellation(diagnostics, gesture.type, reason));
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'Interaction Gesture cancellation failed.');
  };

  const failPlacement = (request: NodePlacementRequest, error: unknown): void => {
    if (placementRequest === request) placementRequest = undefined;
    if (request.phase === 'settled') {
      diagnostics.reportFault(error, { name: interactionDiagnosticEvents.nodePlacementFault });
      return;
    }
    request.phase = 'settled';
    request.reject(error);
  };

  const finishPlacementCancellation = (
    request: NodePlacementRequest,
    reason: SelectGestureCancellationReason,
  ): void => {
    try {
      if (activeGesture?.type === 'node-placement' && activeGesture.request === request) {
        cancelGesture(activeGesture, reason, true);
      }
    } catch (error) {
      request.phase = 'settled';
      request.reject(error);
      throw error;
    }
    request.phase = 'settled';
    request.resolve({ type: 'cancelled' });
  };

  const cancelPlacement = (request: NodePlacementRequest, reason: SelectGestureCancellationReason): void => {
    if (placementRequest !== request || request.phase === 'committing') return;
    placementRequest = undefined;
    finishPlacementCancellation(request, reason);
  };

  const placement: NodePlacementService = Object.freeze({
    begin(materializeNode: NodeMaterializer) {
      if (isClosing()) throw new InteractionError('PLACEMENT_DISPOSED', 'Node Placement Service is disposed.');
      if (typeof materializeNode !== 'function') {
        throw new InteractionError('INVALID_NODE_PLACEMENT', 'Node materializer must be a function.');
      }
      if (getMode() === 'read-only') {
        throw new InteractionError('READ_ONLY', 'Node placement is disabled while Interaction mode is read-only.');
      }
      if (activeGesture && activeGesture.type !== 'node-placement') {
        throw new InteractionError('PLACEMENT_BUSY', 'An active Pointer Gesture must finish before Node placement.');
      }
      beforePlacementBegin();
      if (isClosing()) throw new InteractionError('PLACEMENT_DISPOSED', 'Node Placement Service is disposed.');
      if (getMode() === 'read-only') {
        throw new InteractionError('READ_ONLY', 'Node placement is disabled while Interaction mode is read-only.');
      }
      if (activeGesture && activeGesture.type !== 'node-placement') {
        throw new InteractionError('PLACEMENT_BUSY', 'An active Pointer Gesture must finish before Node placement.');
      }
      const previous = placementRequest;
      let resolve!: NodePlacementRequest['resolve'];
      let reject!: NodePlacementRequest['reject'];
      const result = new Promise<NodePlacementResult>((onResolve, onReject) => {
        resolve = onResolve;
        reject = onReject;
      });
      const request: NodePlacementRequest = { materializeNode, resolve, reject, phase: 'armed' };
      placementRequest = request;
      try {
        if (previous && previous.phase !== 'committing') finishPlacementCancellation(previous, 'replaced');
        if (placementRequest === request) renderer.focus();
      } catch (error) {
        failPlacement(request, error);
      }
      return Object.freeze({ result, cancel: () => cancelPlacement(request, 'cancelled') });
    },
  });

  const commitPlacement = (request: NodePlacementRequest, worldPoint: Point): void => {
    if (placementRequest !== request || isClosing() || getMode() === 'read-only') return;
    const selection = session.getSnapshot().selection;
    request.phase = 'materializing';
    let node: CanvasNode;
    try {
      node = request.materializeNode(
        Object.freeze({ worldPoint: Object.freeze({ x: worldPoint.x, y: worldPoint.y }) }),
      );
    } catch (error) {
      failPlacement(request, error);
      return;
    }
    if (placementRequest !== request || isClosing() || getMode() === 'read-only') return;
    request.phase = 'committing';
    void commands.execute(createNodeCommand, { node }).then(
      (commit) => {
        try {
          const created = commit.changeSet.changes.find((change) => change.entity === 'node' && change.before === null);
          if (!created || created.entity !== 'node' || !created.after) {
            throw new Error('Create Node Command must return its created Node.');
          }
          if (
            !isClosing() &&
            placementRequest === request &&
            session.getSnapshot().selection === selection &&
            kernel.read().query.getNode(created.id) === created.after
          ) {
            session.setSelection({ nodeIds: [created.id], edgeIds: [] });
          }
          if (placementRequest === request) placementRequest = undefined;
          request.phase = 'settled';
          request.resolve({ type: 'created', nodeId: created.id, commit });
        } catch (error) {
          failPlacement(request, error);
        }
      },
      (error: unknown) => failPlacement(request, error),
    );
  };

  function refreshConnection(gesture: ConnectionLikeGesture): boolean {
    const target = gesture.target;
    const candidate = target.type === 'none' ? undefined : target.anchor;
    if (rules) {
      return rules.evaluate((evidence) => {
        const exists = (anchor: ConnectionAnchorIdentity) =>
          !!evidence.view.query.getNode(anchor.nodeId) && isConnectionTargetDefined(evidence.ports, anchor);
        if (gesture.type === 'edge-reconnection') {
          const edge = evidence.view.query.getEdge(gesture.edgeId);
          if (
            !edge ||
            !endpointsEqual(edge.source, gesture.baseSource) ||
            !endpointsEqual(edge.target, gesture.baseTarget) ||
            !exists(gesture.fixedAnchor)
          ) {
            return false;
          }
          if (!candidate || !exists(candidate)) gesture.target = { type: 'none' };
          else if (candidate.nodeId === gesture.fixedAnchor.nodeId) gesture.target = invalidSelfLoop(candidate);
          else if (sameAnchor(candidate, gesture.originalMovingAnchor)) {
            gesture.target = { type: 'valid', anchor: candidate };
          } else {
            const { source, target: nextTarget } = reconnectionEndpoints(gesture, candidate);
            const decision = evidence.decide(source, nextTarget, gesture.edgeId);
            gesture.target =
              decision.type === 'allow'
                ? { type: 'valid', anchor: candidate }
                : { type: 'invalid', anchor: candidate, reason: Object.freeze({ origin: 'rule', ...decision.reason }) };
          }
          if (gesture.target.type !== 'valid' && magneticRadius > 0) {
            const magneticAnchor = findMagneticConnectionAnchor({
              view: evidence.view,
              ports: evidence.ports,
              viewport: session.getSnapshot().viewport,
              pointerScreenPoint: gesture.currentScreenPoint,
              radius: magneticRadius,
              requiredRole: gesture.endpoint,
              excludedNodeId: gesture.fixedAnchor.nodeId,
              isAllowed: (anchor) => {
                if (sameAnchor(anchor, gesture.originalMovingAnchor)) return true;
                const { source, target: nextTarget } = reconnectionEndpoints(gesture, anchor);
                return evidence.decide(source, nextTarget, gesture.edgeId).type === 'allow';
              },
            });
            if (magneticAnchor) {
              gesture.target = { type: 'valid', anchor: magneticAnchor };
            }
          }
          return true;
        }
        if (!exists(gesture.source)) return false;
        if (!candidate || !exists(candidate)) gesture.target = { type: 'none' };
        else if (candidate.nodeId === gesture.source.nodeId) gesture.target = invalidSelfLoop(candidate);
        else {
          const decision = evidence.decide(gesture.source, candidate);
          gesture.target =
            decision.type === 'allow'
              ? { type: 'valid', anchor: candidate }
              : { type: 'invalid', anchor: candidate, reason: Object.freeze({ origin: 'rule', ...decision.reason }) };
        }
        if (gesture.target.type !== 'valid' && magneticRadius > 0) {
          const magneticAnchor = findMagneticConnectionAnchor({
            view: evidence.view,
            ports: evidence.ports,
            viewport: session.getSnapshot().viewport,
            pointerScreenPoint: gesture.currentScreenPoint,
            radius: magneticRadius,
            requiredRole: 'target',
            excludedNodeId: gesture.source.nodeId,
            isAllowed: (anchor) => evidence.decide(gesture.source, anchor).type === 'allow',
          });
          if (magneticAnchor) {
            gesture.target = { type: 'valid', anchor: magneticAnchor };
          }
        }
        return true;
      });
    }
    const view = kernel.read();
    const portSnapshot = magneticRadius > 0 ? ports.snapshot(view.snapshot) : undefined;
    if (gesture.type === 'edge-reconnection') {
      const edge = view.query.getEdge(gesture.edgeId);
      if (
        !edge ||
        !endpointsEqual(edge.source, gesture.baseSource) ||
        !endpointsEqual(edge.target, gesture.baseTarget) ||
        !connectionAnchorAvailable(ports, gesture.fixedAnchor, view.query.getNode(gesture.fixedAnchor.nodeId))
      ) {
        return false;
      }
      if (candidate && !connectionAnchorAvailable(ports, candidate, view.query.getNode(candidate.nodeId))) {
        gesture.target = { type: 'none' };
      }
      if (gesture.target.type !== 'valid' && magneticRadius > 0 && portSnapshot) {
        const magneticAnchor = findMagneticConnectionAnchor({
          view,
          ports: portSnapshot,
          viewport: session.getSnapshot().viewport,
          pointerScreenPoint: gesture.currentScreenPoint,
          radius: magneticRadius,
          requiredRole: gesture.endpoint,
          excludedNodeId: gesture.fixedAnchor.nodeId,
        });
        if (magneticAnchor) {
          gesture.target = { type: 'valid', anchor: magneticAnchor };
        }
      }
      return true;
    }
    if (!connectionAnchorAvailable(ports, gesture.source, view.query.getNode(gesture.source.nodeId))) return false;
    if (candidate && !connectionAnchorAvailable(ports, candidate, view.query.getNode(candidate.nodeId))) {
      gesture.target = { type: 'none' };
    }
    if (gesture.target.type !== 'valid' && magneticRadius > 0 && portSnapshot) {
      const magneticAnchor = findMagneticConnectionAnchor({
        view,
        ports: portSnapshot,
        viewport: session.getSnapshot().viewport,
        pointerScreenPoint: gesture.currentScreenPoint,
        radius: magneticRadius,
        requiredRole: 'target',
        excludedNodeId: gesture.source.nodeId,
      });
      if (magneticAnchor) {
        gesture.target = { type: 'valid', anchor: magneticAnchor };
      }
    }
    return true;
  }

  function refreshActiveConnection(gesture: ConnectionLikeGesture): void {
    try {
      if (!refreshConnection(gesture)) cancelGesture(gesture, 'stale', true);
      else if (activeGesture === gesture) reapplyGestureProjection(gesture);
    } catch (error) {
      try {
        cancelGesture(gesture, 'stale', true);
      } catch (cleanup) {
        throw new AggregateError([error, cleanup], 'Connection refresh and cleanup failed.');
      }
      throw error;
    }
  }

  function graphChangedDuringEvaluation(gesture: ActiveGesture): boolean {
    if ((gesture.type !== 'connection' && gesture.type !== 'edge-reconnection') || !rules?.evaluating) return false;
    // A failed command may have invalidated a different, held gesture.
    if (rules.evaluating === 'command' && pendingRefresh !== gesture) {
      pendingRefresh = gesture;
      queueMicrotask(() => {
        if (pendingRefresh !== gesture) return;
        pendingRefresh = undefined;
        if (isClosing() || activeGesture !== gesture) return;
        try {
          refreshActiveConnection(gesture);
        } catch (error) {
          diagnostics.reportFault(error, { name: interactionDiagnosticEvents.connectionFeedbackFault });
        }
      });
    }
    return true;
  }

  return {
    placement,
    getActiveGestureType(): string | undefined {
      return activeGesture?.type;
    },
    onKernelCommit(commit: CanvasCommit): void {
      if (focusedWaypoint) {
        const focusedEdge = commit.after.query.getEdge(focusedWaypoint.edgeId);
        if (!focusedEdge || focusedWaypoint.index >= (focusedEdge.waypoints?.length ?? 0)) {
          focusedWaypoint = undefined;
        }
      }
      if (isClosing() || !activeGesture || graphChangedDuringEvaluation(activeGesture)) return;
      const gesture = activeGesture;
      if (gesture.type === 'node-drag') {
        const stale = gesture.nodes.some((evidence) => {
          const node = commit.after.query.getNode(evidence.nodeId);
          if (
            !node ||
            node.position.x !== evidence.basePosition.x ||
            node.position.y !== evidence.basePosition.y ||
            node.parentId !== evidence.baseParentId
          ) {
            return true;
          }
          for (const child of commit.after.query.getChildren(evidence.nodeId)) {
            if (!gesture.nodeIdSet.has(child.id)) return true;
          }
          return false;
        });
        if (stale) cancelGesture(gesture, 'stale', true);
        else {
          if (gesture.active) {
            updateNodeDragDropState(gesture, commit.after, session.getSnapshot().viewport);
          }
          reapplyGestureProjection(gesture);
        }
      } else if (gesture.type === 'node-resize') {
        const node = commit.after.query.getNode(gesture.nodeId);
        const stale =
          !node ||
          !node.size ||
          node.position.x !== gesture.basePosition.x ||
          node.position.y !== gesture.basePosition.y ||
          node.size.width !== gesture.baseSize.width ||
          node.size.height !== gesture.baseSize.height;
        if (stale) cancelGesture(gesture, 'stale', true);
        else reapplyGestureProjection(gesture);
      } else if (gesture.type === 'edge-waypoint-drag') {
        const edge = commit.after.query.getEdge(gesture.edgeId);
        const stale =
          !edge ||
          !endpointsEqual(edge.source, gesture.baseSource) ||
          !endpointsEqual(edge.target, gesture.baseTarget) ||
          !waypointsEqual(edge.waypoints, gesture.baseWaypoints);
        if (stale) cancelGesture(gesture, 'stale', true);
        else reapplyGestureProjection(gesture);
      } else if (gesture.type === 'viewport-pan' || gesture.type === 'viewport-pinch') {
        reapplyGestureProjection(gesture);
      } else if (gesture.type === 'connection' || gesture.type === 'edge-reconnection') {
        refreshActiveConnection(gesture);
      } else if (gesture.type === 'box-selection') {
        reapplyGestureProjection(gesture);
      } else if (gesture.type === 'selection' && gesture.completeClick && gesture.targetEntity) {
        const exists =
          gesture.targetEntity.kind === 'node'
            ? commit.after.query.getNode(gesture.targetEntity.id) !== undefined
            : commit.after.query.getEdge(gesture.targetEntity.id) !== undefined;
        if (!exists) cancelGesture(gesture, 'stale', true);
      }
    },
    onPortsChanged(): void {
      rules?.portsChanged();
      if (isClosing() || !activeGesture || graphChangedDuringEvaluation(activeGesture)) return;
      const gesture = activeGesture;
      if (gesture.type === 'connection' || gesture.type === 'edge-reconnection') refreshActiveConnection(gesture);
      else reapplyGestureProjection(gesture);
    },
    onSessionChanged(): void {
      if (focusedWaypoint && !session.getSnapshot().selection.edgeIds.includes(focusedWaypoint.edgeId)) {
        focusedWaypoint = undefined;
      }
      if (
        isClosing() ||
        !activeGesture ||
        ((activeGesture.type === 'connection' || activeGesture.type === 'edge-reconnection') && rules?.evaluating)
      ) {
        return;
      }
      const gesture = activeGesture;
      if (autoPanPendingViewportUpdate) {
        autoPanPendingViewportUpdate = false;
        if (gesture.type === 'box-selection') {
          gesture.baseViewport = session.getSnapshot().viewport;
        }
        return;
      }
      if (
        gesture.type === 'viewport-pan' ||
        gesture.type === 'viewport-pinch' ||
        gesture.type === 'box-selection' ||
        gesture.type === 'node-placement'
      ) {
        if (!viewportsEqual(session.getSnapshot().viewport, gesture.baseViewport)) {
          try {
            cancelGesture(gesture, 'stale', true);
          } catch (error) {
            if (gesture.type === 'node-placement') failPlacement(gesture.request, error);
            throw error;
          }
        } else {
          reapplyGestureProjection(gesture);
        }
      } else if (
        gesture.type === 'node-drag' ||
        gesture.type === 'node-resize' ||
        gesture.type === 'edge-waypoint-drag' ||
        gesture.type === 'connection' ||
        gesture.type === 'edge-reconnection'
      ) {
        reapplyGestureProjection(gesture);
      }
    },
    decideDisposition(input: RendererInput): InputDisposition | undefined {
      if ((input.type === 'key.down' || input.type === 'key.up') && input.isComposing === true) {
        return undefined;
      }
      if (input.type === 'wheel' && config.wheelMode === 'pan-and-pinch' && input.modifiers.control) {
        return { defaultAction: 'prevent' };
      }
      if (
        input.type === 'key.down' &&
        input.code === 'Escape' &&
        ((placementRequest && placementRequest.phase !== 'committing') ||
          (!isDeleteSelectionKey(input) && isEscapeCancellableGesture(activeGesture)))
      ) {
        return preventDefaultDisposition;
      }
      if (isSelectAllKey(input)) return preventDefaultDisposition;
      if (isSpacePanKeyDown(input)) return preventDefaultDisposition;
      const navigationDisposition = decideKeyboardNavigationDisposition({
        config: config.keyboardNavigation,
        kernel,
        session,
        input,
      });
      if (navigationDisposition) return navigationDisposition;
      const zoomDisposition = decideZoomShortcutDisposition({
        config: config.zoomShortcuts,
        input,
      });
      if (zoomDisposition) return zoomDisposition;
      return undefined;
    },
    handleInput(input: RendererInput): void | InputDisposition {
      if (input.type === 'key.down' || input.type === 'key.up') {
        if (input.isComposing === true) return;
        if (input.type === 'key.down' && input.code === 'Escape') {
          if (placementRequest && placementRequest.phase !== 'committing') {
            cancelPlacement(placementRequest, 'escape');
            return preventDefaultDisposition;
          }
          if (!isDeleteSelectionKey(input) && isEscapeCancellableGesture(activeGesture)) {
            cancelGesture(activeGesture, 'escape', true);
            return preventDefaultDisposition;
          }
          if (focusedWaypoint) {
            focusedWaypoint = undefined;
          }
        }
        const shortcutDisposition = handleShortcutInput(input);
        if (shortcutDisposition) return shortcutDisposition;
        if (activeGesture?.type === 'node-drag' && isShiftKeyInput(input)) {
          const nextShift = input.type === 'key.down' ? true : input.modifiers.shift;
          if (activeGesture.shiftPressed !== nextShift) {
            activeGesture.shiftPressed = nextShift;
            if (activeGesture.active) {
              const dragResult = computeNodeDragResult(
                activeGesture,
                activeGesture.currentWorldPoint,
                kernel.read(),
                session.getSnapshot().viewport.zoom,
              );
              activeGesture.moves = dragResult.moves;
              activeGesture.guides = dragResult.guides;
              reapplyGestureProjection(activeGesture);
            }
          }
          return;
        }
        if (isSelectAllKey(input)) {
          if (input.repeat || activeGesture) {
            diagnostics.emit({
              name: interactionDiagnosticEvents.inputRejected,
              level: 'info',
              attributes: {
                inputType: input.type,
                ...(activeGesture ? { gestureType: activeGesture.type } : {}),
                reason: input.repeat ? 'repeat' : 'active-gesture',
              },
            });
            return preventDefaultDisposition;
          }
          executeSelectAll(commands, diagnostics, isClosing);
          return preventDefaultDisposition;
        }
        if (isDeleteSelectionKey(input)) {
          if (getMode() === 'read-only') {
            diagnostics.emit({
              name: interactionDiagnosticEvents.inputRejected,
              level: 'info',
              attributes: {
                inputType: 'key.down',
                ...(activeGesture ? { gestureType: activeGesture.type } : {}),
                reason: 'read-only',
              },
            });
            return;
          }
          if (input.repeat || activeGesture) {
            diagnostics.emit({
              name: interactionDiagnosticEvents.inputRejected,
              level: 'info',
              attributes: {
                inputType: 'key.down',
                ...(activeGesture ? { gestureType: activeGesture.type } : {}),
                reason: input.repeat ? 'repeat' : 'active-gesture',
              },
            });
            return;
          }
          const selection = session.getSnapshot().selection;
          const view = kernel.read();
          const deleteTargetWaypoint = resolveDeletableWaypoint(
            focusedWaypoint,
            getHoverTarget(),
            selection.edgeIds,
            view,
          );
          if (deleteTargetWaypoint) {
            focusedWaypoint = undefined;
            const remaining = deleteTargetWaypoint.edge.waypoints!.filter(
              (_, idx) => idx !== deleteTargetWaypoint.index,
            );
            executeUpdateEdgeWaypoints(
              commands,
              diagnostics,
              {
                edgeId: deleteTargetWaypoint.edge.id,
                baseWaypoints: deleteTargetWaypoint.edge.waypoints,
                waypoints: remaining.length > 0 ? Object.freeze(remaining) : undefined,
              },
              isClosing,
            );
            return;
          }
          if (selection.nodeIds.length === 0 && selection.edgeIds.length === 0) return;
          executeDeleteSelection(commands, diagnostics, { selection, evidence: view.snapshot }, isClosing);
          return;
        }
        if (isSpacePanKeyDown(input)) {
          spacePressed = true;
          return preventDefaultDisposition;
        }
        if (input.type === 'key.up' && input.code === 'Space') {
          spacePressed = false;
        }
        const navigationDisposition = handleKeyboardNavigationInput({
          config: config.keyboardNavigation,
          kernel,
          session,
          diagnostics,
          getMode,
          activeGestureType: activeGesture?.type,
          input,
        });
        if (navigationDisposition) return navigationDisposition;
        const zoomDisposition = handleZoomShortcutInput({
          config: config.zoomShortcuts,
          minZoom: config.minZoom,
          maxZoom: config.maxZoom,
          kernel,
          renderer,
          session,
          diagnostics,
          activeGestureType: activeGesture?.type,
          input,
        });
        if (zoomDisposition) return zoomDisposition;
        return;
      }
      if (input.type === 'focus.lost') {
        spacePressed = false;
        focusedWaypoint = undefined;
        autoPan.stop();
        return;
      }
      if (input.type === 'double-click') {
        if (activeGesture || input.button !== 'primary') return;
        const hit = renderer.hitTest(input.screenPoint);
        if (!hit) return;
        const selection = session.getSnapshot().selection;
        if (isEdgeWaypointHit(hit) && selection.edgeIds.includes(hit.edgeId)) {
          if (getMode() === 'read-only') {
            diagnostics.emit({
              name: interactionDiagnosticEvents.inputRejected,
              level: 'info',
              attributes: { inputType: 'double-click', gestureType: 'edge-waypoint-drag', reason: 'read-only' },
            });
            return;
          }
          const edge = kernel.read().query.getEdge(hit.edgeId);
          if (!edge?.waypoints || hit.index >= edge.waypoints.length) return;
          focusedWaypoint = undefined;
          const remaining = edge.waypoints.filter((_, idx) => idx !== hit.index);
          executeUpdateEdgeWaypoints(
            commands,
            diagnostics,
            {
              edgeId: edge.id,
              baseWaypoints: edge.waypoints,
              waypoints: remaining.length > 0 ? Object.freeze(remaining) : undefined,
            },
            isClosing,
          );
          return;
        }
        if (hit.type === 'edge' && selection.edgeIds.includes(hit.edgeId)) {
          if (getMode() === 'read-only') {
            diagnostics.emit({
              name: interactionDiagnosticEvents.inputRejected,
              level: 'info',
              attributes: { inputType: 'double-click', gestureType: 'edge-waypoint-drag', reason: 'read-only' },
            });
            return;
          }
          const view = kernel.read();
          const edge = view.query.getEdge(hit.edgeId);
          if (!edge) return;
          const baseWaypoints = edge.waypoints ?? EMPTY_WAYPOINTS;
          const insertIndex = resolveWaypointInsertIndex(edge, view, ports.snapshot(view.snapshot), hit.worldPoint);
          const snapped = computeSnappedWaypoint(hit.worldPoint, getGridSnap());
          const nextWaypoints = [...baseWaypoints.slice(0, insertIndex), snapped, ...baseWaypoints.slice(insertIndex)];
          focusedWaypoint = Object.freeze({ edgeId: edge.id, index: insertIndex });
          executeUpdateEdgeWaypoints(
            commands,
            diagnostics,
            {
              edgeId: edge.id,
              baseWaypoints: edge.waypoints,
              waypoints: Object.freeze(nextWaypoints),
            },
            isClosing,
          );
        }
        return;
      }
      if (input.type === 'focus.gained' || input.type === 'pointer.leave' || input.type === 'context-menu') {
        return;
      }
      if (input.type === 'wheel') {
        if (activeGesture) {
          diagnostics.emit({
            name: interactionDiagnosticEvents.inputRejected,
            level: 'info',
            attributes: {
              inputType: 'wheel',
              gestureType: activeGesture.type,
              reason: 'active-gesture',
            },
          });
          return;
        }
        const current = session.getSnapshot().viewport;
        if (config.wheelMode === 'pan-and-pinch' && !input.modifiers.control) {
          const nextX = normalizeZero(current.x - input.deltaX);
          const nextY = normalizeZero(current.y - input.deltaY);
          if (nextX === current.x && nextY === current.y) return;
          session.setViewport({
            x: nextX,
            y: nextY,
            zoom: current.zoom,
          });
          return;
        }
        const zoom = computeWheelZoom(
          current.zoom,
          -input.deltaY * config.wheelZoomSensitivity,
          config.minZoom,
          config.maxZoom,
        );
        if (zoom === current.zoom) return;
        session.setViewport({
          x: normalizeZero(zoomAxisOffset(input.screenPoint.x, input.screenPoint.x, current.x, current.zoom, zoom)),
          y: normalizeZero(zoomAxisOffset(input.screenPoint.y, input.screenPoint.y, current.y, current.zoom, zoom)),
          zoom,
        });
        return;
      }
      if (input.type === 'pointer.move' && rejectedPointerIds.has(input.pointerId)) return;
      if (
        (input.type === 'pointer.up' || input.type === 'pointer.cancel') &&
        rejectedPointerIds.delete(input.pointerId)
      ) {
        return;
      }
      if (input.type === 'pointer.down') {
        if (activeGesture) {
          if (
            config.touchGestures &&
            input.pointerType === 'touch' &&
            input.button === 'primary' &&
            !gestureOwnsPointer(activeGesture, input.pointerId)
          ) {
            const firstScreenPoint = getPinchFirstScreenPoint(activeGesture, config.dragThreshold);
            if (firstScreenPoint && activeGesture.type !== 'viewport-pinch') {
              rejectedPointerIds.delete(input.pointerId);
              const firstPointerId = activeGesture.pointerId;
              const previousGesture = activeGesture;
              try {
                renderer.capturePointer(input.pointerId);
              } catch (error) {
                try {
                  cancelGesture(previousGesture, 'cancelled', true);
                } catch (cleanupError) {
                  throw new AggregateError(
                    [error, cleanupError],
                    'Touch pinch pointer capture and cleanup both failed.',
                  );
                }
                throw error;
              }
              if (isClosing() || activeGesture !== previousGesture) {
                renderer.releasePointer(input.pointerId);
                return;
              }
              const baseViewport = session.getSnapshot().viewport;
              const startMidpoint = midpointOf(firstScreenPoint, input.screenPoint);
              const startDistance = measurePointDistance(firstScreenPoint, input.screenPoint);
              activeGesture = {
                type: 'viewport-pinch',
                baseViewport,
                startMidpoint,
                startDistance,
                pointers: [
                  { id: firstPointerId, screenPoint: firstScreenPoint },
                  { id: input.pointerId, screenPoint: input.screenPoint },
                ],
                active: false,
              };
              autoPan.stop();
              return;
            }
          }
          if (!gestureOwnsPointer(activeGesture, input.pointerId) && !rejectedPointerIds.has(input.pointerId)) {
            rejectedPointerIds.add(input.pointerId);
            diagnostics.emit({
              name: interactionDiagnosticEvents.pointerRejected,
              level: 'info',
              attributes: {
                inputType: 'pointer.down',
                gestureType: activeGesture.type,
                reason: 'additional-pointer',
              },
            });
          }
          return;
        }
        rejectedPointerIds.delete(input.pointerId);
        if (input.button !== 'primary' && input.button !== 'auxiliary') return;
        let hit: HitResult | null;
        try {
          hit = renderer.hitTest(input.screenPoint);
        } catch (error) {
          if (placementRequest?.phase === 'armed' && input.button === 'primary' && !spacePressed) {
            failPlacement(placementRequest, error);
            return;
          }
          throw error;
        }
        if (hit === null) return;
        if (placementRequest?.phase === 'armed' && input.button === 'primary' && !spacePressed) {
          const request = placementRequest;
          let captured = false;
          try {
            renderer.focus();
            if (!isSelectModeActive() || placementRequest !== request || activeGesture !== undefined) return;
            renderer.capturePointer(input.pointerId);
            captured = true;
            if (!isSelectModeActive() || placementRequest !== request || activeGesture !== undefined) {
              captured = false;
              renderer.releasePointer(input.pointerId);
              return;
            }
            activeGesture = {
              type: 'node-placement',
              pointerId: input.pointerId,
              request,
              startScreenPoint: input.screenPoint,
              baseViewport: session.getSnapshot().viewport,
              eligible: hit.type === 'canvas',
            };
          } catch (error) {
            if (captured) {
              try {
                renderer.releasePointer(input.pointerId);
              } catch (cleanupError) {
                failPlacement(
                  request,
                  new AggregateError([error, cleanupError], 'Node placement and capture cleanup failed.'),
                );
                return;
              }
            }
            failPlacement(request, error);
          }
          return;
        }
        const additive = input.modifiers.shift || input.modifiers.meta || input.modifiers.control;
        const connectionHit = toConnectionAnchor(hit);
        const edgeEndpointHit = isEdgeEndpointHit(hit) ? hit : undefined;
        const edgeWaypointHit = isEdgeWaypointHit(hit) ? hit : undefined;
        const resizeHandleHit = hit.type === 'resize-handle' ? hit : undefined;
        const readOnlyPointerRejection = ():
          'connection' | 'edge-reconnection' | 'edge-waypoint-drag' | 'node-resize' | undefined => {
          if (getMode() !== 'read-only' || additive || input.button !== 'primary' || spacePressed) return undefined;
          if (connectionHit?.role === 'source' && config.connection) return 'connection';
          if (edgeEndpointHit) return 'edge-reconnection';
          if (edgeWaypointHit) return 'edge-waypoint-drag';
          if (resizeHandleHit) return 'node-resize';
          return undefined;
        };
        const emitReadOnlyPointerRejection = (
          gestureType: 'connection' | 'edge-reconnection' | 'edge-waypoint-drag' | 'node-resize',
        ): void => {
          diagnostics.emit({
            name: interactionDiagnosticEvents.inputRejected,
            level: 'info',
            attributes: { inputType: 'pointer.down', gestureType, reason: 'read-only' },
          });
        };
        const blockedBeforeFocus = readOnlyPointerRejection();
        if (blockedBeforeFocus) {
          emitReadOnlyPointerRejection(blockedBeforeFocus);
          return;
        }
        if (
          connectionHit?.role === 'source' &&
          config.connection &&
          !additive &&
          input.button === 'primary' &&
          !spacePressed &&
          !isSupportedConnectionPointer(input.pointerType, config.touchGestures)
        ) {
          diagnostics.emit({
            name: interactionDiagnosticEvents.inputRejected,
            level: 'info',
            attributes: { inputType: 'pointer.down', gestureType: 'connection', reason: 'unsupported-pointer' },
          });
          return;
        }
        if (
          edgeEndpointHit &&
          !additive &&
          input.button === 'primary' &&
          !spacePressed &&
          !isSupportedConnectionPointer(input.pointerType, config.touchGestures)
        ) {
          diagnostics.emit({
            name: interactionDiagnosticEvents.inputRejected,
            level: 'info',
            attributes: { inputType: 'pointer.down', gestureType: 'edge-reconnection', reason: 'unsupported-pointer' },
          });
          return;
        }
        const initialPlacement = placementRequest;
        renderer.focus();
        if (!isSelectModeActive() || placementRequest !== initialPlacement || activeGesture !== undefined) return;
        const blockedAfterFocus = readOnlyPointerRejection();
        if (blockedAfterFocus) {
          emitReadOnlyPointerRejection(blockedAfterFocus);
          return;
        }
        renderer.capturePointer(input.pointerId);
        if (!isSelectModeActive() || placementRequest !== initialPlacement || activeGesture !== undefined) {
          renderer.releasePointer(input.pointerId);
          return;
        }
        const blockedAfterCapture = readOnlyPointerRejection();
        if (blockedAfterCapture) {
          renderer.releasePointer(input.pointerId);
          emitReadOnlyPointerRejection(blockedAfterCapture);
          return;
        }
        const selectionGesture: SelectionGesture = {
          type: 'selection',
          pointerId: input.pointerId,
          pointerType: input.pointerType,
          startScreenPoint: input.screenPoint,
          currentScreenPoint: input.screenPoint,
          targetEntity: selectionTargetEntity(hit),
        };
        activeGesture = selectionGesture;
        try {
          if (input.button === 'auxiliary' || spacePressed) {
            activeGesture = {
              type: 'viewport-pan',
              pointerId: input.pointerId,
              pointerType: input.pointerType,
              startScreenPoint: input.screenPoint,
              currentScreenPoint: input.screenPoint,
              baseViewport: session.getSnapshot().viewport,
              active: false,
            };
            return;
          }
          if (connectionHit?.role === 'source' && config.connection && !additive && input.button === 'primary') {
            const gesture: ConnectionGesture = {
              type: 'connection',
              pointerId: input.pointerId,
              source: connectionHit,
              currentScreenPoint: input.screenPoint,
              pointerWorldPoint: input.worldPoint,
              target: { type: 'none' },
            };
            latestConnection = gesture;
            activeGesture = gesture;
            reapplyGestureProjection(gesture);
            return;
          }
          if (resizeHandleHit && !additive && input.button === 'primary') {
            const view = kernel.read();
            const targetNode = view.query.getNode(resizeHandleHit.nodeId);
            if (!targetNode?.size) {
              throw new Error('Node Resize target must exist and have a size in the current Canvas View.');
            }
            activeGesture = {
              type: 'node-resize',
              pointerId: input.pointerId,
              pointerType: input.pointerType,
              startScreenPoint: input.screenPoint,
              currentScreenPoint: input.screenPoint,
              startWorldPoint: input.worldPoint,
              nodeId: targetNode.id,
              handle: resizeHandleHit.handle,
              basePosition: targetNode.position,
              baseSize: targetNode.size,
              gridSnap: getGridSnap(),
              active: false,
            };
            return;
          }
          if (edgeWaypointHit && !additive && input.button === 'primary') {
            const view = kernel.read();
            const edge = view.query.getEdge(edgeWaypointHit.edgeId);
            if (edge?.waypoints && edgeWaypointHit.index < edge.waypoints.length) {
              focusedWaypoint = Object.freeze({ edgeId: edge.id, index: edgeWaypointHit.index });
              activeGesture = {
                type: 'edge-waypoint-drag',
                pointerId: input.pointerId,
                pointerType: input.pointerType,
                startScreenPoint: input.screenPoint,
                currentScreenPoint: input.screenPoint,
                startWorldPoint: input.worldPoint,
                edgeId: edge.id,
                mode: 'move',
                waypointIndex: edgeWaypointHit.index,
                baseSource: edge.source,
                baseTarget: edge.target,
                baseWaypoints: edge.waypoints,
                gridSnap: getGridSnap(),
                active: false,
              };
              return;
            }
          }
          focusedWaypoint = undefined;
          if (edgeEndpointHit && !additive && input.button === 'primary') {
            const view = kernel.read();
            const edge = view.query.getEdge(edgeEndpointHit.edgeId);
            if (edge) {
              const fixedRole: ConnectionAnchorRole = edgeEndpointHit.endpoint === 'source' ? 'target' : 'source';
              const fixedEndpoint = fixedRole === 'source' ? edge.source : edge.target;
              const movingEndpoint = edgeEndpointHit.endpoint === 'source' ? edge.source : edge.target;
              const fixedAnchor = endpointToAnchor(fixedEndpoint, fixedRole);
              const originalMovingAnchor = endpointToAnchor(movingEndpoint, edgeEndpointHit.endpoint);
              if (connectionAnchorAvailable(ports, fixedAnchor, view.query.getNode(fixedAnchor.nodeId))) {
                const gesture: EdgeReconnectionGesture = {
                  type: 'edge-reconnection',
                  pointerId: input.pointerId,
                  edgeId: edge.id,
                  endpoint: edgeEndpointHit.endpoint,
                  baseSource: edge.source,
                  baseTarget: edge.target,
                  fixedAnchor,
                  originalMovingAnchor,
                  currentScreenPoint: input.screenPoint,
                  pointerWorldPoint: input.worldPoint,
                  target: { type: 'none' },
                };
                latestConnection = gesture;
                activeGesture = gesture;
                reapplyGestureProjection(gesture);
                return;
              }
            }
          }
          if (hit.type === 'canvas') {
            activeGesture = {
              type: 'box-selection',
              pointerId: input.pointerId,
              pointerType: input.pointerType,
              startScreenPoint: input.screenPoint,
              currentScreenPoint: input.screenPoint,
              startWorldPoint: input.worldPoint,
              baseViewport: session.getSnapshot().viewport,
              additive,
              active: false,
              completeClick: () =>
                session.setSelection(computeClickSelection(session.getSnapshot().selection, hit, additive)),
            };
            return;
          }
          if (additive) {
            selectionGesture.completeClick = () =>
              session.setSelection(computeClickSelection(session.getSnapshot().selection, hit, true));
            return;
          }
          if (hit.type === 'edge' && !additive && input.button === 'primary') {
            const selection = session.getSnapshot().selection;
            if (selection.edgeIds.includes(hit.edgeId) && getMode() !== 'read-only') {
              const view = kernel.read();
              const edge = view.query.getEdge(hit.edgeId);
              if (edge) {
                const baseWaypoints = edge.waypoints ?? EMPTY_WAYPOINTS;
                const insertIndex = resolveWaypointInsertIndex(
                  edge,
                  view,
                  ports.snapshot(view.snapshot),
                  input.worldPoint,
                );
                activeGesture = {
                  type: 'edge-waypoint-drag',
                  pointerId: input.pointerId,
                  pointerType: input.pointerType,
                  startScreenPoint: input.screenPoint,
                  currentScreenPoint: input.screenPoint,
                  startWorldPoint: input.worldPoint,
                  edgeId: edge.id,
                  mode: 'insert',
                  waypointIndex: insertIndex,
                  baseSource: edge.source,
                  baseTarget: edge.target,
                  baseWaypoints,
                  gridSnap: getGridSnap(),
                  active: false,
                  completeClick: () =>
                    session.setSelection(computeClickSelection(session.getSnapshot().selection, hit, false)),
                };
                return;
              }
            }
          }
          if (hit.type === 'node') {
            if (getMode() === 'read-only') {
              selectionGesture.readOnlyDragCandidate = true;
            } else {
              const selection = session.getSnapshot().selection;
              const seedNodeIds = selection.nodeIds.includes(hit.nodeId) ? selection.nodeIds : [hit.nodeId];
              const view = kernel.read();
              const expandedIds = new Set<NodeId>();
              for (const id of seedNodeIds) {
                if (!view.query.getNode(id)) {
                  throw new Error('Node Drag candidate must exist in the current Canvas View.');
                }
                if (expandedIds.has(id)) continue;
                expandedIds.add(id);
                for (const descendant of getNodeDescendants(view, id)) {
                  expandedIds.add(descendant.id);
                }
              }
              const nodeIds = [...expandedIds].sort(compareIds);
              let anchorBasePosition: Point | undefined;
              const nodes = nodeIds.map((nodeId) => {
                const node = view.query.getNode(nodeId);
                if (!node) throw new Error('Node Drag candidate must exist in the current Canvas View.');
                if (nodeId === hit.nodeId) anchorBasePosition = node.position;
                return { nodeId, basePosition: node.position, baseParentId: node.parentId, baseSize: node.size };
              });
              if (!anchorBasePosition) throw new Error('Node Drag anchor must exist in the current Canvas View.');
              activeGesture = {
                type: 'node-drag',
                pointerId: input.pointerId,
                pointerType: input.pointerType,
                startScreenPoint: input.screenPoint,
                currentScreenPoint: input.screenPoint,
                startWorldPoint: input.worldPoint,
                currentWorldPoint: input.worldPoint,
                shiftPressed: input.modifiers.shift,
                anchorNodeId: hit.nodeId,
                anchorBasePosition,
                gridSnap: getGridSnap(),
                alignmentSnap: getAlignmentSnap(),
                nodes,
                nodeIdSet: expandedIds,
                active: false,
              };
            }
          }
          if (hit.type === 'node' || hit.type === 'port') {
            const selection = session.getSnapshot().selection;
            if (
              selection.nodeIds.includes(hit.nodeId) &&
              (selection.nodeIds.length > 1 || selection.edgeIds.length > 0)
            ) {
              const completeClick = () =>
                session.setSelection(computeClickSelection(session.getSnapshot().selection, hit, false));
              if (activeGesture.type === 'node-drag' || activeGesture.type === 'selection') {
                activeGesture.completeClick = completeClick;
              }
              return;
            }
          }
          if (config.touchGestures && input.pointerType === 'touch') {
            const selectHit = () =>
              session.setSelection(computeClickSelection(session.getSnapshot().selection, hit, false));
            if (activeGesture.type === 'node-drag') {
              activeGesture.selectOnActivate = selectHit;
              activeGesture.completeClick = selectHit;
            } else if (activeGesture.type === 'selection') {
              activeGesture.completeClick = selectHit;
            }
            return;
          }
          session.setSelection(computeClickSelection(session.getSnapshot().selection, hit, false));
        } catch (error) {
          activeGesture = undefined;
          const cleanupErrors: unknown[] = [];
          try {
            autoPan.stop();
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
          try {
            renderer.releasePointer(input.pointerId);
          } catch (cleanupError) {
            cleanupErrors.push(cleanupError);
          }
          if (cleanupErrors.length > 0) {
            throw new AggregateError([error, ...cleanupErrors], 'Interaction Input handling and cleanup both failed.');
          }
          throw error;
        }
        return;
      }
      const gesture = activeGesture;
      if (input.type === 'pointer.move' && gesture && gestureOwnsPointer(gesture, input.pointerId)) {
        if (gesture.type === 'viewport-pinch') {
          const moved = gesture.pointers[0].id === input.pointerId ? gesture.pointers[0] : gesture.pointers[1];
          moved.screenPoint = input.screenPoint;
          const [first, second] = gesture.pointers;
          const midpoint = midpointOf(first.screenPoint, second.screenPoint);
          const distance = measurePointDistance(first.screenPoint, second.screenPoint);
          const zoom = computePinchZoom(
            gesture.baseViewport.zoom,
            gesture.startDistance,
            distance,
            config.minZoom,
            config.maxZoom,
          );
          gesture.active = true;
          gesture.viewport = {
            x: normalizeZero(
              zoomAxisOffset(
                midpoint.x,
                gesture.startMidpoint.x,
                gesture.baseViewport.x,
                gesture.baseViewport.zoom,
                zoom,
              ),
            ),
            y: normalizeZero(
              zoomAxisOffset(
                midpoint.y,
                gesture.startMidpoint.y,
                gesture.baseViewport.y,
                gesture.baseViewport.zoom,
                zoom,
              ),
            ),
            zoom,
          };
          reapplyGestureProjection(gesture);
        } else if (gesture.type === 'selection') {
          gesture.currentScreenPoint = input.screenPoint;
          if (
            getMode() === 'read-only' &&
            gesture.readOnlyDragCandidate &&
            !gesture.readOnlyDragRejected &&
            !isBelowDragThreshold(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)
          ) {
            gesture.readOnlyDragRejected = true;
            gesture.completeClick = undefined;
            diagnostics.emit({
              name: interactionDiagnosticEvents.inputRejected,
              level: 'info',
              attributes: {
                inputType: 'pointer.move',
                gestureType: 'node-drag',
                reason: 'read-only',
              },
            });
          }
        } else if (gesture.type === 'node-placement') {
          if (!isPlacementClick(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)) {
            gesture.eligible = false;
          }
        } else if (gesture.type === 'node-drag') {
          gesture.currentScreenPoint = input.screenPoint;
          gesture.currentWorldPoint = input.worldPoint;
          gesture.shiftPressed = input.modifiers.shift;
          if (
            !gesture.active &&
            isBelowDragThreshold(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)
          ) {
            return;
          }
          if (!gesture.active && gesture.selectOnActivate) {
            const selectOnActivate = gesture.selectOnActivate;
            gesture.selectOnActivate = undefined;
            gesture.completeClick = undefined;
            selectOnActivate();
            if (activeGesture !== gesture) return;
          }
          gesture.active = true;
          gesture.completeClick = undefined;
          const view = kernel.read();
          const viewport = session.getSnapshot().viewport;
          const dragResult = computeNodeDragResult(gesture, input.worldPoint, view, viewport.zoom);
          gesture.moves = dragResult.moves;
          gesture.guides = dragResult.guides;
          updateNodeDragDropState(gesture, view, viewport);
          reapplyGestureProjection(gesture);
          syncAutoPan();
        } else if (gesture.type === 'node-resize') {
          gesture.currentScreenPoint = input.screenPoint;
          if (
            !gesture.active &&
            isBelowDragThreshold(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)
          ) {
            return;
          }
          gesture.active = true;
          const next = computeNodeResizeGeometry({
            handle: gesture.handle,
            basePosition: gesture.basePosition,
            baseSize: gesture.baseSize,
            startWorldPoint: gesture.startWorldPoint,
            worldPoint: input.worldPoint,
            gridSnap: gesture.gridSnap,
            minNodeSize: config.minNodeSize,
          });
          gesture.resize = {
            nodeId: gesture.nodeId,
            basePosition: gesture.basePosition,
            baseSize: gesture.baseSize,
            position: next.position,
            size: next.size,
          };
          reapplyGestureProjection(gesture);
        } else if (gesture.type === 'edge-waypoint-drag') {
          gesture.currentScreenPoint = input.screenPoint;
          if (
            !gesture.active &&
            isBelowDragThreshold(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)
          ) {
            return;
          }
          gesture.active = true;
          const snapped = computeSnappedWaypoint(input.worldPoint, gesture.gridSnap);
          const nextWaypoints =
            gesture.mode === 'move'
              ? gesture.baseWaypoints.map((point, idx) => (idx === gesture.waypointIndex ? snapped : point))
              : [
                  ...gesture.baseWaypoints.slice(0, gesture.waypointIndex),
                  snapped,
                  ...gesture.baseWaypoints.slice(gesture.waypointIndex),
                ];
          gesture.waypoints = Object.freeze(nextWaypoints);
          reapplyGestureProjection(gesture);
        } else if (gesture.type === 'viewport-pan') {
          gesture.currentScreenPoint = input.screenPoint;
          if (
            !gesture.active &&
            isBelowDragThreshold(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)
          ) {
            return;
          }
          gesture.active = true;
          gesture.viewport = {
            x: applyPointDeltaAxis(gesture.baseViewport.x, gesture.startScreenPoint.x, input.screenPoint.x),
            y: applyPointDeltaAxis(gesture.baseViewport.y, gesture.startScreenPoint.y, input.screenPoint.y),
            zoom: gesture.baseViewport.zoom,
          };
          reapplyGestureProjection(gesture);
        } else if (gesture.type === 'connection') {
          gesture.currentScreenPoint = input.screenPoint;
          const hit = renderer.hitTest(input.screenPoint);
          if (activeGesture !== gesture) return;
          updateConnectionGesture(gesture, input.worldPoint, hit);
          if (rules || magneticRadius > 0) refreshActiveConnection(gesture);
          else reapplyGestureProjection(gesture);
          syncAutoPan();
        } else if (gesture.type === 'edge-reconnection') {
          gesture.currentScreenPoint = input.screenPoint;
          const hit = renderer.hitTest(input.screenPoint);
          if (activeGesture !== gesture) return;
          updateReconnectionGesture(gesture, input.worldPoint, hit);
          if (rules || magneticRadius > 0) refreshActiveConnection(gesture);
          else reapplyGestureProjection(gesture);
          syncAutoPan();
        } else if (gesture.type === 'box-selection') {
          gesture.currentScreenPoint = input.screenPoint;
          if (
            !gesture.active &&
            isBelowDragThreshold(gesture.startScreenPoint, input.screenPoint, config.dragThreshold)
          ) {
            return;
          }
          const rect = createWorldRect(gesture.startWorldPoint, input.worldPoint);
          gesture.active = true;
          gesture.rect = rect;
          reapplyGestureProjection(gesture);
          syncAutoPan();
        }
        return;
      }
      if (input.type === 'pointer.up' && gesture && gestureOwnsPointer(gesture, input.pointerId)) {
        const stopAutoPanErrors: unknown[] = [];
        try {
          autoPan.stop();
        } catch (error) {
          stopAutoPanErrors.push(error);
        }
        if (gesture.type === 'viewport-pinch') {
          activeGesture = undefined;
          const terminalErrors: unknown[] = [...stopAutoPanErrors];
          const attempt = (cleanup: () => void): void => {
            try {
              cleanup();
            } catch (error) {
              terminalErrors.push(error);
            }
          };
          if (gesture.active) attempt(() => projection.update(null));
          for (const pointerId of gesturePointerIds(gesture)) {
            attempt(() => renderer.releasePointer(pointerId));
          }
          if (terminalErrors.length === 1) throw terminalErrors[0];
          if (terminalErrors.length > 1) {
            throw new AggregateError(terminalErrors, 'Viewport Pinch Gesture terminal failed.');
          }
          if (gesture.active && gesture.viewport && !viewportsEqual(gesture.viewport, gesture.baseViewport)) {
            session.setViewport(gesture.viewport);
          }
          return;
        }
        if (gesture.type === 'node-placement') {
          activeGesture = undefined;
          try {
            renderer.releasePointer(gesture.pointerId);
            if (stopAutoPanErrors.length > 0) {
              throw stopAutoPanErrors[0];
            }
            if (
              gesture.eligible &&
              input.button === 'primary' &&
              isPlacementClick(gesture.startScreenPoint, input.screenPoint, config.dragThreshold) &&
              viewportsEqual(session.getSnapshot().viewport, gesture.baseViewport) &&
              renderer.hitTest(input.screenPoint)?.type === 'canvas'
            ) {
              commitPlacement(gesture.request, input.worldPoint);
            }
          } catch (error) {
            if (stopAutoPanErrors.length > 0 && error !== stopAutoPanErrors[0]) {
              failPlacement(
                gesture.request,
                new AggregateError([...stopAutoPanErrors, error], 'Node placement terminal cleanup failed.'),
              );
            } else {
              failPlacement(gesture.request, error);
            }
          }
          return;
        }
        if (gesture.type === 'connection') {
          activeGesture = undefined;
          const terminalErrors: unknown[] = [...stopAutoPanErrors];
          let releaseHit: HitResult | null = null;
          let sourceAvailable = true;
          try {
            gesture.currentScreenPoint = input.screenPoint;
            releaseHit = renderer.hitTest(input.screenPoint);
            updateConnectionGesture(gesture, input.worldPoint, releaseHit);
            if (rules || magneticRadius > 0) {
              if (!refreshConnection(gesture)) {
                gesture.target = { type: 'none' };
                sourceAvailable = false;
              }
            } else {
              const currentView = kernel.read();
              sourceAvailable = connectionAnchorAvailable(
                ports,
                gesture.source,
                currentView.query.getNode(gesture.source.nodeId),
              );
            }
          } catch (error) {
            terminalErrors.push(error);
          }
          for (const cleanup of [() => projection.update(null), () => renderer.releasePointer(gesture.pointerId)]) {
            try {
              cleanup();
            } catch (error) {
              terminalErrors.push(error);
            }
          }
          if (latestConnection === gesture) {
            const target = gesture.target;
            publishFeedback(
              !terminalErrors.length && target.type === 'invalid' && getMode() !== 'read-only'
                ? { type: 'rejected', source: gesture.source, target: target.anchor, reason: target.reason }
                : { type: 'idle' },
            );
          }
          if (terminalErrors.length === 1) throw terminalErrors[0];
          if (terminalErrors.length > 1) {
            throw new AggregateError(terminalErrors, 'Connection Gesture terminal failed.');
          }
          if (getMode() === 'read-only') {
            emitGestureCancellation(diagnostics, 'connection', 'read-only');
          } else if (gesture.target.type === 'valid' && config.connection) {
            executeCreateEdge(
              commands,
              diagnostics,
              config.connection.materializeEdge,
              gesture,
              isClosing,
              getMode,
              (target, error) => {
                if (latestConnection === gesture) {
                  publishFeedback({
                    type: 'rejected',
                    source: gesture.source,
                    target,
                    reason: Object.freeze({ origin: 'rule', ...error.reason }),
                  });
                }
              },
            );
          } else if (
            sourceAvailable &&
            gesture.target.type === 'none' &&
            releaseHit?.type === 'canvas' &&
            config.connection?.onDropOnCanvas
          ) {
            const onDropOnCanvas = config.connection.onDropOnCanvas;
            try {
              onDropOnCanvas(
                Object.freeze({
                  source: gesture.source,
                  worldPoint: Object.freeze({ x: input.worldPoint.x, y: input.worldPoint.y }),
                  screenPoint: Object.freeze({ x: input.screenPoint.x, y: input.screenPoint.y }),
                  modifiers: Object.freeze({ ...input.modifiers }),
                }),
              );
            } catch (error) {
              if (!isClosing()) {
                diagnostics.reportFault(error, {
                  name: interactionDiagnosticEvents.commandFault,
                  attributes: { gestureType: 'connection' },
                });
              }
            }
          } else {
            emitGestureCancellation(diagnostics, 'connection', sourceAvailable ? 'invalid-target' : 'stale');
          }
          return;
        }
        if (gesture.type === 'edge-reconnection') {
          activeGesture = undefined;
          const terminalErrors: unknown[] = [...stopAutoPanErrors];
          try {
            gesture.currentScreenPoint = input.screenPoint;
            updateReconnectionGesture(gesture, input.worldPoint, renderer.hitTest(input.screenPoint));
            if ((rules || magneticRadius > 0) && !refreshConnection(gesture)) gesture.target = { type: 'none' };
          } catch (error) {
            terminalErrors.push(error);
          }
          for (const cleanup of [() => projection.update(null), () => renderer.releasePointer(gesture.pointerId)]) {
            try {
              cleanup();
            } catch (error) {
              terminalErrors.push(error);
            }
          }
          if (latestConnection === gesture) {
            const target = gesture.target;
            if (!terminalErrors.length && target.type === 'invalid' && getMode() !== 'read-only') {
              const directed = reconnectionEndpoints(gesture, target.anchor);
              publishFeedback({
                type: 'rejected',
                edgeId: gesture.edgeId,
                endpoint: gesture.endpoint,
                source: directed.source,
                target: directed.target,
                reason: target.reason,
              });
            } else {
              publishFeedback({ type: 'idle' });
            }
          }
          if (terminalErrors.length === 1) throw terminalErrors[0];
          if (terminalErrors.length > 1) {
            throw new AggregateError(terminalErrors, 'Edge Reconnection Gesture terminal failed.');
          }
          if (getMode() === 'read-only') {
            emitGestureCancellation(diagnostics, 'edge-reconnection', 'read-only');
          } else if (gesture.target.type === 'valid') {
            if (sameAnchor(gesture.target.anchor, gesture.originalMovingAnchor)) {
              emitGestureCancellation(diagnostics, 'edge-reconnection', 'cancelled');
            } else {
              const directed = reconnectionEndpoints(gesture, gesture.target.anchor);
              executeReconnectEdge(
                commands,
                diagnostics,
                gesture,
                directed.source,
                directed.target,
                isClosing,
                (error) => {
                  if (latestConnection === gesture) {
                    publishFeedback({
                      type: 'rejected',
                      edgeId: gesture.edgeId,
                      endpoint: gesture.endpoint,
                      source: directed.source,
                      target: directed.target,
                      reason: Object.freeze({ origin: 'rule', ...error.reason }),
                    });
                  }
                },
              );
            }
          } else {
            emitGestureCancellation(diagnostics, 'edge-reconnection', 'invalid-target');
          }
          return;
        }
        activeGesture = undefined;
        const terminalErrors: unknown[] = [...stopAutoPanErrors];
        const attemptCleanup = (cleanup: () => void): void => {
          try {
            cleanup();
          } catch (error) {
            terminalErrors.push(error);
          }
        };
        if (hasPreview(gesture)) attemptCleanup(() => projection.update(null));
        attemptCleanup(() => renderer.releasePointer(gesture.pointerId));
        if (terminalErrors.length === 1) throw terminalErrors[0];
        if (terminalErrors.length > 1) {
          throw new AggregateError(terminalErrors, 'Interaction Gesture terminal cleanup failed.');
        }
        if (gesture.type === 'node-drag' && gesture.active) {
          if (getMode() === 'read-only') {
            emitGestureCancellation(diagnostics, 'node-drag', 'read-only');
          } else if (gesture.moves) {
            let finalMoves = gesture.moves;
            if (config.nodeDrop.reparentToGroup.enabled) {
              const targetParentId = gesture.containingGroupId;
              const evidenceById = new Map(gesture.nodes.map((node) => [node.nodeId, node]));
              finalMoves = gesture.moves.map((move) => {
                const evidence = evidenceById.get(move.nodeId);
                if (!evidence) return move;
                const isTopLevel = evidence.baseParentId === undefined || !gesture.nodeIdSet.has(evidence.baseParentId);
                if (!isTopLevel || evidence.baseParentId === targetParentId) return move;
                return Object.freeze({
                  ...move,
                  ...(evidence.baseParentId === undefined ? {} : { baseParentId: evidence.baseParentId }),
                  parentId: targetParentId ?? null,
                });
              });
            }
            const edgeDropTarget = gesture.dropTarget?.type === 'edge' ? gesture.dropTarget : undefined;
            const onDropOnEdge = config.nodeDrop.onDropOnEdge;
            const onCommitted =
              edgeDropTarget && onDropOnEdge
                ? () => {
                    if (getMode() === 'read-only') return;
                    const currentView = kernel.read();
                    if (
                      !currentView.query.getNode(gesture.anchorNodeId) ||
                      !currentView.query.getEdge(edgeDropTarget.edgeId)
                    ) {
                      return;
                    }
                    try {
                      onDropOnEdge(
                        Object.freeze({
                          nodeId: gesture.anchorNodeId,
                          edgeId: edgeDropTarget.edgeId,
                          worldPoint: Object.freeze({ x: input.worldPoint.x, y: input.worldPoint.y }),
                          screenPoint: Object.freeze({ x: input.screenPoint.x, y: input.screenPoint.y }),
                          modifiers: Object.freeze({ ...input.modifiers }),
                        }),
                      );
                    } catch (error) {
                      if (!isClosing()) {
                        diagnostics.reportFault(error, {
                          name: interactionDiagnosticEvents.commandFault,
                          attributes: { gestureType: 'node-drag' },
                        });
                      }
                    }
                  }
                : undefined;
            executeMoveNodes(commands, diagnostics, finalMoves, isClosing, onCommitted);
          }
        } else if (gesture.type === 'node-resize' && gesture.active) {
          if (getMode() === 'read-only') {
            emitGestureCancellation(diagnostics, 'node-resize', 'read-only');
          } else if (gesture.resize) {
            executeResizeNode(commands, diagnostics, gesture.resize, isClosing);
          }
        } else if (gesture.type === 'edge-waypoint-drag' && gesture.active) {
          if (getMode() === 'read-only') {
            emitGestureCancellation(diagnostics, 'edge-waypoint-drag', 'read-only');
          } else if (gesture.waypoints) {
            focusedWaypoint = Object.freeze({ edgeId: gesture.edgeId, index: gesture.waypointIndex });
            executeUpdateEdgeWaypoints(
              commands,
              diagnostics,
              {
                edgeId: gesture.edgeId,
                baseWaypoints: gesture.baseWaypoints.length > 0 ? gesture.baseWaypoints : undefined,
                waypoints: gesture.waypoints,
              },
              isClosing,
            );
          }
        } else if (gesture.type === 'viewport-pan' && gesture.active) {
          if (gesture.viewport) session.setViewport(gesture.viewport);
        } else if (gesture.type === 'box-selection' && gesture.active) {
          const snapshot = kernel.read().snapshot;
          const rect = createWorldRect(gesture.startWorldPoint, input.worldPoint);
          session.setSelection(
            computeBoxSelection(session.getSnapshot().selection, snapshot.nodes, rect, gesture.additive, {
              edges: snapshot.edges,
              config: config.boxSelection,
              startWorldPoint: gesture.startWorldPoint,
              endWorldPoint: input.worldPoint,
            }),
          );
        } else if (gesture.type !== 'viewport-pan' && gesture.type !== 'node-resize') {
          gesture.completeClick?.();
        }
      } else if (input.type === 'pointer.cancel' && gesture && gestureOwnsPointer(gesture, input.pointerId)) {
        try {
          cancelGesture(gesture, 'pointer-cancel', true);
        } catch (error) {
          if (gesture.type === 'node-placement') failPlacement(gesture.request, error);
          throw error;
        }
      }
    },
    cancelEditingForReadOnly(): void {
      const errors: unknown[] = [];
      const attempt = (operation: () => void): void => {
        try {
          operation();
        } catch (error) {
          errors.push(error);
        }
      };
      attempt(() => autoPan.stop());
      if (placementRequest && placementRequest.phase !== 'committing') {
        const request = placementRequest;
        attempt(() => cancelPlacement(request, 'read-only'));
      }
      const gesture = activeGesture;
      if (
        gesture &&
        (gesture.type === 'node-drag' ||
          gesture.type === 'node-resize' ||
          gesture.type === 'edge-waypoint-drag' ||
          gesture.type === 'connection' ||
          gesture.type === 'edge-reconnection' ||
          gesture.type === 'node-placement')
      ) {
        attempt(() => cancelGesture(gesture, 'read-only', true));
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, 'Read-only mode transition cancellation failed.');
      }
    },
    cancelForToolSwitch(): void {
      spacePressed = false;
      focusedWaypoint = undefined;
      rejectedPointerIds.clear();
      const errors: unknown[] = [];
      const attempt = (operation: () => void): void => {
        try {
          operation();
        } catch (error) {
          errors.push(error);
        }
      };
      attempt(() => autoPan.stop());
      if (placementRequest && placementRequest.phase !== 'committing') {
        const request = placementRequest;
        attempt(() => cancelPlacement(request, 'cancelled'));
      }
      if (activeGesture) {
        const gesture = activeGesture;
        attempt(() => cancelGesture(gesture, 'cancelled', true));
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) {
        throw new AggregateError(errors, 'Tool switch cancellation failed.');
      }
    },
    dispose(cleanupErrors: unknown[]): void {
      const attempt = (cleanup: () => void): void => {
        try {
          cleanup();
        } catch (error) {
          cleanupErrors.push(error);
        }
      };
      const waitingPlacement = placementRequest;
      placementRequest = undefined;
      if (waitingPlacement && waitingPlacement.phase !== 'committing') {
        waitingPlacement.phase = 'settled';
        waitingPlacement.resolve({ type: 'cancelled' });
      }
      const gesture = activeGesture;
      activeGesture = undefined;
      spacePressed = false;
      rejectedPointerIds.clear();
      attempt(() => autoPan.stop());
      if (gesture) {
        for (const pointerId of gesturePointerIds(gesture)) {
          attempt(() => renderer.releasePointer(pointerId));
        }
        attempt(() => emitGestureCancellation(diagnostics, gesture.type, 'lifecycle'));
      }
    },
  };
}

const preventDefaultDisposition: InputDisposition = Object.freeze({ defaultAction: 'prevent' });

function isSelectAllKey(input: RendererInput): boolean {
  if (input.type !== 'key.down' || input.isComposing === true || input.code !== 'KeyA') return false;
  const { alt, control, meta, shift } = input.modifiers;
  return !alt && !shift && control !== meta;
}

function isDeleteSelectionKey(input: RendererInput): boolean {
  if (input.type !== 'key.down' || input.isComposing === true) return false;
  if (input.key !== 'Delete' && input.code !== 'Delete' && input.key !== 'Backspace' && input.code !== 'Backspace') {
    return false;
  }
  const { alt, control, meta, shift } = input.modifiers;
  return !alt && !control && !meta && !shift;
}

function isSpacePanKeyDown(input: RendererInput): boolean {
  if (input.type !== 'key.down' || input.isComposing === true || input.code !== 'Space') return false;
  if (input.key === 'Delete' || input.key === 'Backspace') return false;
  const { alt, control, meta, shift } = input.modifiers;
  return !alt && !control && !meta && !shift;
}

function isShiftKeyInput(input: KeyboardInput): boolean {
  return input.code === 'ShiftLeft' || input.code === 'ShiftRight' || input.key === 'Shift';
}

function isAutoPanGesture(gesture: ActiveGesture): gesture is AutoPanGesture {
  return (
    gesture.type === 'connection' ||
    gesture.type === 'edge-reconnection' ||
    ((gesture.type === 'node-drag' || gesture.type === 'box-selection') && gesture.active)
  );
}

function computeNodeDragResult(
  gesture: NodeDragGesture,
  worldPoint: Point,
  view: CanvasView,
  zoom: number,
): { readonly moves: readonly MoveNodeInput[]; readonly guides?: readonly AlignmentGuide[] } {
  let lockX = false;
  let lockY = false;
  if (gesture.shiftPressed) {
    if (isHorizontalDominantDelta(gesture.startWorldPoint, worldPoint)) {
      lockY = true;
    } else {
      lockX = true;
    }
  }
  const rawAnchorX = lockX
    ? gesture.anchorBasePosition.x
    : applyPointDeltaAxis(gesture.anchorBasePosition.x, gesture.startWorldPoint.x, worldPoint.x);
  const rawAnchorY = lockY
    ? gesture.anchorBasePosition.y
    : applyPointDeltaAxis(gesture.anchorBasePosition.y, gesture.startWorldPoint.y, worldPoint.y);

  let matchedAlignX = false;
  let alignDeltaX = 0;
  let matchedAlignY = false;
  let alignDeltaY = 0;
  let referenceBounds: ReturnType<typeof collectReferenceNodeBounds> | undefined;
  const sizesById = new Map(gesture.nodes.map((node) => [node.nodeId, node.baseSize]));

  if (gesture.alignmentSnap.enabled && Number.isFinite(zoom) && zoom > 0) {
    if (gesture.cachedReferenceRevision !== view.snapshot.revision || !gesture.cachedReferenceBounds) {
      gesture.cachedReferenceRevision = view.snapshot.revision;
      gesture.cachedReferenceBounds = collectReferenceNodeBounds(view.snapshot.nodes, gesture.nodeIdSet);
    }
    referenceBounds = gesture.cachedReferenceBounds;
    if (referenceBounds.length > 0) {
      const rawPositions = new Map<NodeId, Point>();
      for (const node of gesture.nodes) {
        rawPositions.set(
          node.nodeId,
          node.nodeId === gesture.anchorNodeId
            ? { x: rawAnchorX, y: rawAnchorY }
            : {
                x: lockX
                  ? node.basePosition.x
                  : applyPointDeltaAxis(node.basePosition.x, gesture.anchorBasePosition.x, rawAnchorX),
                y: lockY
                  ? node.basePosition.y
                  : applyPointDeltaAxis(node.basePosition.y, gesture.anchorBasePosition.y, rawAnchorY),
              },
        );
      }
      const rawUnion = computeDraggedUnionBounds(
        gesture.nodes,
        (id) => rawPositions.get(id)!,
        (id) => sizesById.get(id),
      );
      if (rawUnion) {
        const resolved = resolveAlignmentSnapDeltas(
          rawUnion,
          referenceBounds,
          gesture.alignmentSnap.threshold / zoom,
          lockX,
          lockY,
        );
        if (resolved.matchedX && Number.isFinite(rawAnchorX + resolved.deltaX)) {
          matchedAlignX = true;
          alignDeltaX = resolved.deltaX;
        }
        if (resolved.matchedY && Number.isFinite(rawAnchorY + resolved.deltaY)) {
          matchedAlignY = true;
          alignDeltaY = resolved.deltaY;
        }
      }
    }
  }

  let finalAnchorX: number;
  if (lockX) {
    finalAnchorX = gesture.anchorBasePosition.x;
  } else if (matchedAlignX) {
    finalAnchorX = normalizeZero(rawAnchorX + alignDeltaX);
  } else if (gesture.gridSnap.enabled) {
    finalAnchorX = snapCoordinate(rawAnchorX, gesture.gridSnap.step);
  } else {
    finalAnchorX = rawAnchorX;
  }

  let finalAnchorY: number;
  if (lockY) {
    finalAnchorY = gesture.anchorBasePosition.y;
  } else if (matchedAlignY) {
    finalAnchorY = normalizeZero(rawAnchorY + alignDeltaY);
  } else if (gesture.gridSnap.enabled) {
    finalAnchorY = snapCoordinate(rawAnchorY, gesture.gridSnap.step);
  } else {
    finalAnchorY = rawAnchorY;
  }

  const useAnchorTranslation = matchedAlignX || matchedAlignY || gesture.gridSnap.enabled;
  const moves: readonly MoveNodeInput[] = useAnchorTranslation
    ? gesture.nodes.map((node) => ({
        nodeId: node.nodeId,
        basePosition: node.basePosition,
        position:
          node.nodeId === gesture.anchorNodeId
            ? { x: finalAnchorX, y: finalAnchorY }
            : {
                x: lockX
                  ? node.basePosition.x
                  : applyPointDeltaAxis(node.basePosition.x, gesture.anchorBasePosition.x, finalAnchorX),
                y: lockY
                  ? node.basePosition.y
                  : applyPointDeltaAxis(node.basePosition.y, gesture.anchorBasePosition.y, finalAnchorY),
              },
      }))
    : gesture.nodes.map((node) => ({
        nodeId: node.nodeId,
        basePosition: node.basePosition,
        position: {
          x: lockX
            ? node.basePosition.x
            : applyPointDeltaAxis(node.basePosition.x, gesture.startWorldPoint.x, worldPoint.x),
          y: lockY
            ? node.basePosition.y
            : applyPointDeltaAxis(node.basePosition.y, gesture.startWorldPoint.y, worldPoint.y),
        },
      }));

  if (!referenceBounds || (!matchedAlignX && !matchedAlignY)) {
    return { moves };
  }
  const finalPositions = new Map(moves.map((move) => [move.nodeId, move.position]));
  const finalUnion = computeDraggedUnionBounds(
    gesture.nodes,
    (id) => finalPositions.get(id)!,
    (id) => sizesById.get(id),
  );
  if (!finalUnion) return { moves };
  const guides = buildAlignmentGuides(finalUnion, referenceBounds, matchedAlignX, matchedAlignY);
  return guides ? { moves, guides } : { moves };
}

function gesturePointerIds(gesture: ActiveGesture): readonly number[] {
  return gesture.type === 'viewport-pinch' ? [gesture.pointers[0].id, gesture.pointers[1].id] : [gesture.pointerId];
}

function gestureOwnsPointer(gesture: ActiveGesture, pointerId: number): boolean {
  return gesture.type === 'viewport-pinch'
    ? gesture.pointers[0].id === pointerId || gesture.pointers[1].id === pointerId
    : gesture.pointerId === pointerId;
}

function getPinchFirstScreenPoint(gesture: ActiveGesture, threshold: number): Point | undefined {
  if (gesture.type === 'box-selection' || gesture.type === 'node-drag' || gesture.type === 'viewport-pan') {
    return gesture.pointerType === 'touch' && !gesture.active ? gesture.currentScreenPoint : undefined;
  }
  if (gesture.type === 'selection') {
    return gesture.pointerType === 'touch' &&
      isPlacementClick(gesture.startScreenPoint, gesture.currentScreenPoint, threshold)
      ? gesture.currentScreenPoint
      : undefined;
  }
  return undefined;
}

function isSupportedConnectionPointer(pointerType: PointerType, touchGestures: boolean): boolean {
  return pointerType === 'mouse' || (touchGestures && (pointerType === 'touch' || pointerType === 'pen'));
}

const MIN_NORMAL_NUMBER = 2.2250738585072014e-308;

function midpointAxis(first: number, second: number): number {
  const sum = first + second;
  return Number.isFinite(sum) ? sum / 2 : first / 2 + second / 2;
}

function midpointOf(first: Point, second: Point): Point {
  return {
    x: midpointAxis(first.x, second.x),
    y: midpointAxis(first.y, second.y),
  };
}

function measurePointDistance(first: Point, second: Point): ScaledDistance {
  const dx = second.x - first.x;
  const dy = second.y - first.y;
  if (Number.isFinite(dx) && Number.isFinite(dy)) {
    const distance = Math.hypot(dx, dy);
    if (Number.isFinite(distance)) {
      return { value: distance, scale: 1 };
    }
  }
  return {
    value: Math.hypot(second.x / 4 - first.x / 4, second.y / 4 - first.y / 4),
    scale: 4,
  };
}

function normalizePositive(value: number): { readonly mantissa: number; readonly exp2: number } {
  let mantissa = value;
  let exp2 = 0;
  if (mantissa < 2 ** -512) {
    mantissa *= 2 ** 512;
    exp2 -= 512;
  } else if (mantissa > 2 ** 512) {
    mantissa *= 2 ** -512;
    exp2 += 512;
  }
  if (mantissa < 2 ** -256) {
    mantissa *= 2 ** 256;
    exp2 -= 256;
  } else if (mantissa > 2 ** 256) {
    mantissa *= 2 ** -256;
    exp2 += 256;
  }
  if (mantissa < 2 ** -256) {
    mantissa *= 2 ** 256;
    exp2 -= 256;
  }
  return { mantissa, exp2 };
}

function scaleByPowerOfTwo(value: number, exp2: number): number {
  if (value === 0 || !Number.isFinite(value)) return value;
  const normalized = normalizePositive(Math.abs(value));
  let result = value < 0 ? -normalized.mantissa : normalized.mantissa;
  let remaining = exp2 + normalized.exp2;
  while (remaining > 1023) {
    result *= 2 ** 512;
    remaining -= 512;
    if (!Number.isFinite(result)) return result;
  }
  while (remaining < -1022) {
    result *= 2 ** -512;
    remaining += 512;
    if (result === 0) return 0;
  }
  return result * 2 ** remaining;
}

function computeWheelZoom(currentZoom: number, exponent: number, minZoom: number, maxZoom: number): number {
  if (!Number.isFinite(currentZoom) || currentZoom <= 0 || Number.isNaN(exponent)) {
    return Number.NaN;
  }
  if (exponent === Number.POSITIVE_INFINITY) return maxZoom;
  if (exponent === Number.NEGATIVE_INFINITY) return minZoom;
  const factor = Math.exp(exponent);
  const rawZoom =
    Number.isFinite(factor) && factor >= MIN_NORMAL_NUMBER
      ? currentZoom * factor
      : Math.exp(Math.log(currentZoom) + exponent);
  return Math.max(minZoom, Math.min(maxZoom, rawZoom));
}

function computePinchZoom(
  baseZoom: number,
  startDistance: ScaledDistance,
  currentDistance: ScaledDistance,
  minZoom: number,
  maxZoom: number,
): number {
  if (!Number.isFinite(baseZoom) || !Number.isFinite(startDistance.value) || !Number.isFinite(currentDistance.value)) {
    return Number.NaN;
  }
  if (startDistance.value <= 0) return baseZoom;
  if (currentDistance.value === 0) return minZoom;
  const scaleRatio = currentDistance.scale / startDistance.scale;
  const rawRatio = currentDistance.value / startDistance.value;
  const ratio = rawRatio * scaleRatio;
  let rawZoom: number;
  if (Number.isFinite(ratio) && rawRatio >= MIN_NORMAL_NUMBER && ratio >= MIN_NORMAL_NUMBER) {
    rawZoom = baseZoom * ratio;
  } else {
    const z = normalizePositive(baseZoom);
    const cur = normalizePositive(currentDistance.value);
    const start = normalizePositive(startDistance.value);
    const scaleShift = (currentDistance.scale === 4 ? 2 : 0) - (startDistance.scale === 4 ? 2 : 0);
    rawZoom = scaleByPowerOfTwo(
      (z.mantissa * cur.mantissa) / start.mantissa,
      z.exp2 + cur.exp2 - start.exp2 + scaleShift,
    );
  }
  return Math.max(minZoom, Math.min(maxZoom, rawZoom));
}

function applyPointDeltaAxis(base: number, start: number, current: number): number {
  if (!Number.isFinite(base) || !Number.isFinite(start) || !Number.isFinite(current)) {
    return Number.NaN;
  }
  if (base === start) {
    return normalizeZero(current);
  }
  const delta = current - start;
  if (Number.isFinite(delta)) {
    return normalizeZero(base + delta);
  }
  const shifted = base - start;
  return Number.isFinite(shifted) ? normalizeZero(shifted + current) : delta;
}

function isHorizontalDominantDelta(start: Point, current: Point): boolean {
  const deltaX = current.x - start.x;
  const deltaY = current.y - start.y;
  if (Number.isFinite(deltaX) && Number.isFinite(deltaY)) {
    return Math.abs(deltaX) >= Math.abs(deltaY);
  }
  return Math.abs(current.x / 2 - start.x / 2) >= Math.abs(current.y / 2 - start.y / 2);
}

function screenToWorldAxis(screen: number, offset: number, zoom: number): number {
  const diff = screen - offset;
  if (Number.isFinite(diff)) {
    return normalizeZero(diff / zoom);
  }
  return normalizeZero(screen / zoom - offset / zoom);
}

function zoomAxisOffset(target: number, start: number, current: number, currentZoom: number, nextZoom: number): number {
  if (
    !Number.isFinite(target) ||
    !Number.isFinite(start) ||
    !Number.isFinite(current) ||
    !Number.isFinite(currentZoom) ||
    !Number.isFinite(nextZoom) ||
    currentZoom <= 0 ||
    nextZoom <= 0
  ) {
    return Number.NaN;
  }
  if (start === current) {
    return target;
  }
  if (nextZoom === currentZoom) {
    return applyPointDeltaAxis(current, start, target);
  }
  const ratio = nextZoom / currentZoom;
  const diff = start - current;
  if (Number.isFinite(ratio) && ratio >= MIN_NORMAL_NUMBER && Number.isFinite(diff)) {
    const scaled = diff * ratio;
    if (Number.isFinite(scaled)) {
      return target - scaled;
    }
  }
  const diffExp2 = Number.isFinite(diff) ? 0 : 1;
  const signedDiff = diffExp2 === 0 ? diff : start / 2 - current / 2;
  const diffSign = signedDiff < 0 ? -1 : 1;
  const d = normalizePositive(Math.abs(signedDiff));
  const n = normalizePositive(nextZoom);
  const c = normalizePositive(currentZoom);
  const mantissa = (d.mantissa * n.mantissa) / c.mantissa;
  const exp2 = d.exp2 + diffExp2 + n.exp2 - c.exp2;
  const scaled = diffSign * scaleByPowerOfTwo(mantissa, exp2);
  if (Number.isFinite(scaled)) {
    return target - scaled;
  }
  const halfScaled = diffSign * scaleByPowerOfTwo(mantissa, exp2 - 1);
  if (Number.isFinite(halfScaled)) {
    return (target / 2 - halfScaled) * 2;
  }
  return diffSign > 0 ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY;
}

function selectionTargetEntity(hit: HitResult): SelectionTargetEntity | undefined {
  switch (hit.type) {
    case 'node':
    case 'port':
    case 'connection-anchor':
    case 'resize-handle':
      return { kind: 'node', id: hit.nodeId };
    case 'edge':
    case 'edge-endpoint':
    case 'edge-waypoint':
      return { kind: 'edge', id: hit.edgeId };
    case 'canvas':
      return undefined;
  }
}

function isEscapeCancellableGesture(gesture: ActiveGesture | undefined): gesture is ActiveGesture {
  return (
    gesture?.type === 'connection' ||
    gesture?.type === 'edge-reconnection' ||
    gesture?.type === 'box-selection' ||
    gesture?.type === 'node-drag' ||
    gesture?.type === 'node-resize' ||
    gesture?.type === 'edge-waypoint-drag'
  );
}

function hasPreview(gesture: ActiveGesture): boolean {
  return (
    gesture.type === 'connection' ||
    gesture.type === 'edge-reconnection' ||
    ((gesture.type === 'node-drag' ||
      gesture.type === 'node-resize' ||
      gesture.type === 'edge-waypoint-drag' ||
      gesture.type === 'viewport-pan' ||
      gesture.type === 'viewport-pinch' ||
      gesture.type === 'box-selection') &&
      gesture.active)
  );
}

const EMPTY_WAYPOINTS: readonly Point[] = Object.freeze([]);

function resolveDeletableWaypoint(
  focused: Readonly<{ edgeId: EdgeId; index: number }> | undefined,
  hovered: HitResult | null,
  selectedEdgeIds: readonly EdgeId[],
  view: CanvasView,
): Readonly<{ edge: NonNullable<ReturnType<CanvasView['query']['getEdge']>>; index: number }> | undefined {
  const candidate =
    focused ?? (hovered?.type === 'edge-waypoint' ? { edgeId: hovered.edgeId, index: hovered.index } : undefined);
  if (!candidate || !selectedEdgeIds.includes(candidate.edgeId)) return undefined;
  const edge = view.query.getEdge(candidate.edgeId);
  if (!edge?.waypoints || candidate.index < 0 || candidate.index >= edge.waypoints.length) return undefined;
  return { edge, index: candidate.index };
}

function isBelowDragThreshold(start: Point, current: Point, threshold: number): boolean {
  return Math.hypot(current.x - start.x, current.y - start.y) < threshold;
}

function isPlacementClick(start: Point, current: Point, threshold: number): boolean {
  const distance = Math.hypot(current.x - start.x, current.y - start.y);
  return distance === 0 || distance < threshold;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function viewportsEqual(left: Viewport, right: Viewport): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
