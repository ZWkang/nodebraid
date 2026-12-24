import type { PluginDiagnostics } from '@nodebraid/diagnostics';
import type {
  ConnectionAnchorIdentity,
  ConnectionAnchorRole,
  ConnectionFeedbackTarget,
} from '@nodebraid/interaction-api';
import type { CanvasNode, EdgeEndpoint, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { CommandService } from '@nodebraid/plugin-command';
import type { PortService } from '@nodebraid/plugin-port';
import type { HitResult } from '@nodebraid/renderer-api';

import type {
  ConnectionMaterializer,
  DeleteSelectionInput,
  MoveNodeInput,
  ResizeNodeInput,
  UpdateEdgeWaypointsInput,
} from './contracts';
import { RejectedConnection, StaleConnection } from './connection-rule';
import { createEdgeCommand, creationFailures } from './create-edge-command';
import { deleteSelectionCommand } from './delete-selection-command';
import { interactionDiagnosticEvents } from './diagnostic-events';
import { InteractionError } from './interaction-error';
import type { InteractionMode } from './interaction-mode';
import { moveNodesCommand } from './move-nodes-command';
import { reconnectEdgeCommand, reconnectionFailures } from './reconnect-edge-command';
import { resizeNodeCommand } from './resize-node-command';
import { selectAllCommand } from './select-all-command';
import { updateEdgeWaypointsCommand } from './update-edge-waypoints-command';

/** @internal */
export interface ConnectionGesture {
  readonly type: 'connection';
  readonly pointerId: number;
  readonly source: ConnectionAnchorIdentity;
  currentScreenPoint: Point;
  pointerWorldPoint: Point;
  target: ConnectionFeedbackTarget;
}

/** @internal */
export interface EdgeReconnectionGesture {
  readonly type: 'edge-reconnection';
  readonly pointerId: number;
  readonly edgeId: EdgeId;
  readonly endpoint: ConnectionAnchorRole;
  readonly baseSource: EdgeEndpoint;
  readonly baseTarget: EdgeEndpoint;
  readonly fixedAnchor: ConnectionAnchorIdentity;
  readonly originalMovingAnchor: ConnectionAnchorIdentity;
  currentScreenPoint: Point;
  pointerWorldPoint: Point;
  target: ConnectionFeedbackTarget;
}

/** @internal */
export type ConnectionLikeGesture = ConnectionGesture | EdgeReconnectionGesture;

/** @internal */
export type SelectGestureCancellationReason =
  'lifecycle' | 'pointer-cancel' | 'stale' | 'escape' | 'invalid-target' | 'cancelled' | 'replaced' | 'read-only';

/** @internal */
export function updateConnectionGesture(
  gesture: ConnectionGesture,
  pointerWorldPoint: Point,
  hit: HitResult | null,
): void {
  gesture.pointerWorldPoint = pointerWorldPoint;
  if (!isConnectionAnchorHit(hit) || hit.role !== 'target') {
    gesture.target = { type: 'none' };
    return;
  }
  const anchor = toConnectionAnchor(hit);
  if (!anchor) {
    gesture.target = { type: 'none' };
    return;
  }
  gesture.target = hit.nodeId !== gesture.source.nodeId ? { type: 'valid', anchor } : invalidSelfLoop(anchor);
}

/** @internal */
export function updateReconnectionGesture(
  gesture: EdgeReconnectionGesture,
  pointerWorldPoint: Point,
  hit: HitResult | null,
): void {
  gesture.pointerWorldPoint = pointerWorldPoint;
  if (!isConnectionAnchorHit(hit) || hit.role !== gesture.endpoint) {
    gesture.target = { type: 'none' };
    return;
  }
  const anchor = toConnectionAnchor(hit);
  if (!anchor) {
    gesture.target = { type: 'none' };
    return;
  }
  gesture.target = anchor.nodeId !== gesture.fixedAnchor.nodeId ? { type: 'valid', anchor } : invalidSelfLoop(anchor);
}

/** @internal */
export function isEdgeEndpointHit(hit: unknown): hit is Readonly<{
  type: 'edge-endpoint';
  edgeId: EdgeId;
  endpoint: ConnectionAnchorRole;
}> {
  return (
    typeof hit === 'object' &&
    hit !== null &&
    Reflect.get(hit, 'type') === 'edge-endpoint' &&
    typeof Reflect.get(hit, 'edgeId') === 'string' &&
    (Reflect.get(hit, 'edgeId') as string).length > 0 &&
    (Reflect.get(hit, 'endpoint') === 'source' || Reflect.get(hit, 'endpoint') === 'target')
  );
}

/** @internal */
export function isEdgeWaypointHit(hit: unknown): hit is Readonly<{
  type: 'edge-waypoint';
  edgeId: EdgeId;
  index: number;
  worldPoint: Point;
}> {
  if (typeof hit !== 'object' || hit === null || Reflect.get(hit, 'type') !== 'edge-waypoint') return false;
  const edgeId = Reflect.get(hit, 'edgeId');
  const index = Reflect.get(hit, 'index');
  return (
    typeof edgeId === 'string' &&
    edgeId.length > 0 &&
    typeof index === 'number' &&
    Number.isInteger(index) &&
    index >= 0
  );
}

/** @internal */
export function endpointToAnchor(endpoint: EdgeEndpoint, role: ConnectionAnchorRole): ConnectionAnchorIdentity {
  return Object.freeze({
    nodeId: endpoint.nodeId,
    ...(endpoint.portId === undefined ? {} : { portId: endpoint.portId }),
    role,
  });
}

/** @internal */
export function reconnectionEndpoints(
  gesture: EdgeReconnectionGesture,
  candidate: ConnectionAnchorIdentity,
): Readonly<{ source: ConnectionAnchorIdentity; target: ConnectionAnchorIdentity }> {
  return gesture.endpoint === 'target'
    ? { source: gesture.fixedAnchor, target: candidate }
    : { source: candidate, target: gesture.fixedAnchor };
}

/** @internal */
export function sameAnchor(left: ConnectionAnchorIdentity, right: ConnectionAnchorIdentity): boolean {
  return left.nodeId === right.nodeId && left.portId === right.portId && left.role === right.role;
}

/** @internal */
export function endpointsEqual(left: EdgeEndpoint, right: EdgeEndpoint): boolean {
  return left.nodeId === right.nodeId && left.portId === right.portId;
}

/** @internal */
export function invalidSelfLoop(anchor: ConnectionAnchorIdentity): ConnectionFeedbackTarget {
  return {
    type: 'invalid',
    anchor,
    reason: Object.freeze({ origin: 'structure', code: 'SELF_LOOP', message: 'A node cannot connect to itself.' }),
  };
}

function isConnectionAnchorHit(hit: unknown): hit is Readonly<{
  type: 'connection-anchor' | 'port';
  nodeId: NodeId;
  portId?: string;
  role: 'source' | 'target';
}> {
  return (
    typeof hit === 'object' &&
    hit !== null &&
    (Reflect.get(hit, 'type') === 'connection-anchor' || Reflect.get(hit, 'type') === 'port') &&
    typeof Reflect.get(hit, 'nodeId') === 'string' &&
    (Reflect.get(hit, 'type') !== 'port' ||
      (typeof Reflect.get(hit, 'portId') === 'string' && (Reflect.get(hit, 'portId') as string).length > 0)) &&
    (Reflect.get(hit, 'role') === 'source' || Reflect.get(hit, 'role') === 'target')
  );
}

/** @internal */
export function toConnectionAnchor(hit: HitResult | null): ConnectionAnchorIdentity | undefined {
  if (!isConnectionAnchorHit(hit)) return undefined;
  return Object.freeze({
    nodeId: hit.nodeId,
    ...(hit.type === 'port' ? { portId: hit.portId } : {}),
    role: hit.role,
  });
}

/** @internal */
export function connectionAnchorAvailable(
  ports: PortService,
  anchor: ConnectionAnchorIdentity,
  node: CanvasNode | undefined,
): boolean {
  return node !== undefined && ports.isConnectionTargetDefined(node, anchor);
}

/** @internal */
export function emitGestureCancellation(
  diagnostics: PluginDiagnostics,
  gestureType: string,
  reason: SelectGestureCancellationReason,
): void {
  diagnostics.emit({
    name: interactionDiagnosticEvents.gestureCancelled,
    level: 'info',
    attributes: { gestureType, reason },
  });
}

/** @internal */
export function executeMoveNodes(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  moves: readonly MoveNodeInput[],
  isClosing: () => boolean,
  onCommitted?: () => void,
): void {
  void commands.execute(moveNodesCommand, { moves }).then(
    () => {
      if (isClosing()) return;
      onCommitted?.();
    },
    (error: unknown) => {
      if (isClosing()) return;
      if (error instanceof InteractionError && error.code === 'STALE_GESTURE') {
        emitGestureCancellation(diagnostics, 'node-drag', 'stale');
        return;
      }
      diagnostics.reportFault(error, {
        name: interactionDiagnosticEvents.commandFault,
        attributes: { gestureType: 'node-drag' },
      });
    },
  );
}

/** @internal */
export function executeResizeNode(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  input: ResizeNodeInput,
  isClosing: () => boolean,
): void {
  void commands.execute(resizeNodeCommand, input).catch((error) => {
    if (isClosing()) return;
    if (error instanceof InteractionError && error.code === 'STALE_GESTURE') {
      emitGestureCancellation(diagnostics, 'node-resize', 'stale');
      return;
    }
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.commandFault,
      attributes: { gestureType: 'node-resize' },
    });
  });
}

/** @internal */
export function executeUpdateEdgeWaypoints(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  input: UpdateEdgeWaypointsInput,
  isClosing: () => boolean,
): void {
  void commands.execute(updateEdgeWaypointsCommand, input).catch((error) => {
    if (isClosing()) return;
    if (error instanceof InteractionError && error.code === 'STALE_GESTURE') {
      emitGestureCancellation(diagnostics, 'edge-waypoint-drag', 'stale');
      return;
    }
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.commandFault,
      attributes: { gestureType: 'edge-waypoint-drag' },
    });
  });
}

/** @internal */
export function executeCreateEdge(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  materializeEdge: ConnectionMaterializer,
  gesture: ConnectionGesture,
  isClosing: () => boolean,
  getMode: () => InteractionMode,
  rejected: (target: ConnectionAnchorIdentity, error: RejectedConnection) => void,
): void {
  if (gesture.target.type !== 'valid') return;
  const targetAnchor = gesture.target.anchor;
  const source = Object.freeze({
    nodeId: gesture.source.nodeId,
    ...(gesture.source.portId === undefined ? {} : { portId: gesture.source.portId }),
  });
  const target = Object.freeze({
    nodeId: gesture.target.anchor.nodeId,
    ...(gesture.target.anchor.portId === undefined ? {} : { portId: gesture.target.anchor.portId }),
  });
  let edge;
  try {
    edge = materializeEdge(Object.freeze({ source, target }));
  } catch (error) {
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.connectionMaterializerFault,
      attributes: { gestureType: 'connection' },
    });
    return;
  }
  if (isClosing()) return;
  if (getMode() === 'read-only') {
    emitGestureCancellation(diagnostics, 'connection', 'read-only');
    return;
  }
  const input = { edge, source: gesture.source, target: targetAnchor };
  void commands.execute(createEdgeCommand, input).catch((error) => {
    if (isClosing()) return;
    if (creationFailures.get(input) === error && error instanceof RejectedConnection) {
      rejected(targetAnchor, error);
      return;
    }
    if (creationFailures.get(input) === error && error instanceof StaleConnection) {
      emitGestureCancellation(diagnostics, 'connection', 'stale');
      return;
    }
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.commandFault,
      attributes: { gestureType: 'connection' },
    });
  });
}

/** @internal */
export function executeReconnectEdge(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  gesture: EdgeReconnectionGesture,
  source: ConnectionAnchorIdentity,
  target: ConnectionAnchorIdentity,
  isClosing: () => boolean,
  rejected: (error: RejectedConnection) => void,
): void {
  const input = {
    edgeId: gesture.edgeId,
    baseSource: gesture.baseSource,
    baseTarget: gesture.baseTarget,
    source,
    target,
  };
  void commands.execute(reconnectEdgeCommand, input).catch((error) => {
    if (isClosing()) return;
    if (reconnectionFailures.get(input) === error && error instanceof RejectedConnection) {
      rejected(error);
      return;
    }
    if (reconnectionFailures.get(input) === error && error instanceof StaleConnection) {
      emitGestureCancellation(diagnostics, 'edge-reconnection', 'stale');
      return;
    }
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.commandFault,
      attributes: { gestureType: 'edge-reconnection' },
    });
  });
}

/** @internal */
export function executeDeleteSelection(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  input: DeleteSelectionInput,
  isClosing: () => boolean,
): void {
  void commands.execute(deleteSelectionCommand, input).catch((error) => {
    if (isClosing()) return;
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.commandFault,
      attributes: { commandId: deleteSelectionCommand.id },
    });
  });
}

/** @internal */
export function executeSelectAll(
  commands: CommandService,
  diagnostics: PluginDiagnostics,
  isClosing: () => boolean,
): void {
  void commands.execute(selectAllCommand, undefined).catch((error) => {
    if (isClosing()) return;
    diagnostics.reportFault(error, {
      name: interactionDiagnosticEvents.commandFault,
      attributes: { commandId: selectAllCommand.id },
    });
  });
}
