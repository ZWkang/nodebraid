import type {
  AlignmentGuide,
  BoxSelectionInteractionProjection,
  ConnectionAnchorIdentity,
  ConnectionAnchorRole,
  ConnectionPreviewInteractionProjection,
  ConnectionPreviewTarget,
  EdgeReconnectionInteractionProjection,
  EdgeWaypointDragInteractionProjection,
  InteractionProjection,
  NodeDragDropTarget,
  NodeDragInteractionProjection,
  NodeResizeInteractionProjection,
  TransientOverlayPath,
  TransientPathOverlayProjection,
  ViewportPanInteractionProjection,
} from '@nodebraid/interaction-api';
import {
  edgeId as createEdgeId,
  type CanvasEdge,
  type CanvasNode,
  type CanvasSnapshot,
  type EdgeId,
  type NodeId,
  type Point,
  type Size,
} from '@nodebraid/kernel';
import { isConnectionTargetDefined, type NodePortSnapshot, type PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { captureIndexedArray, type ReadonlyEntityLookup } from './renderer-state';

/** @internal */
export interface InteractionValidationLookup {
  readonly nodesById?: ReadonlyEntityLookup<NodeId, CanvasNode>;
  readonly edgesById?: ReadonlyEntityLookup<EdgeId, CanvasEdge>;
  readonly portsByNode?: ReadonlyEntityLookup<NodeId, NodePortSnapshot>;
}

/** @internal */
export function acceptInteractionProjection(
  value: unknown,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  session: SessionSnapshot,
  lookup?: InteractionValidationLookup,
): InteractionProjection {
  if (!isRecord(value)) throwInvalidProjectionType();
  switch (value.type) {
    case 'node-drag':
      return acceptNodeDrag(value, document, lookup?.nodesById, lookup?.edgesById);
    case 'node-resize':
      return acceptNodeResize(value, document, lookup?.nodesById);
    case 'viewport-pan':
      return acceptViewportPan(value, session);
    case 'connection-preview':
      return acceptConnectionPreview(value, document, ports, lookup);
    case 'edge-reconnection':
      return acceptEdgeReconnection(value, document, ports, lookup);
    case 'edge-waypoint-drag':
      return acceptEdgeWaypointDrag(value, document, lookup?.edgesById);
    case 'box-selection':
      return acceptBoxSelection(value);
    case 'transient-overlay':
      return acceptTransientPathOverlay(value);
    default:
      throwInvalidProjectionType();
  }
}

/** @internal */
export function isInteractionCompatibleWithDocument(
  interaction: InteractionProjection | null,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): boolean {
  if (interaction?.type === 'connection-preview') {
    if (!connectionAnchorAvailable(interaction.source, document, ports, lookup)) return false;
    return (
      interaction.target.type === 'none' ||
      connectionAnchorAvailable(interaction.target.anchor, document, ports, lookup)
    );
  }
  if (interaction?.type === 'edge-reconnection') {
    const edge = lookup?.edgesById
      ? lookup.edgesById.get(interaction.edgeId)
      : document.edges.find((candidate) => candidate.id === interaction.edgeId);
    if (!edge) return false;
    const fixedEndpoint = interaction.endpoint === 'source' ? edge.target : edge.source;
    if (
      fixedEndpoint.nodeId !== interaction.fixedAnchor.nodeId ||
      fixedEndpoint.portId !== interaction.fixedAnchor.portId
    ) {
      return false;
    }
    if (!connectionAnchorAvailable(interaction.fixedAnchor, document, ports, lookup)) return false;
    return (
      interaction.target.type === 'none' ||
      connectionAnchorAvailable(interaction.target.anchor, document, ports, lookup)
    );
  }
  if (interaction?.type === 'edge-waypoint-drag') {
    const edge = lookup?.edgesById
      ? lookup.edgesById.get(interaction.edgeId)
      : document.edges.find((candidate) => candidate.id === interaction.edgeId);
    return edge !== undefined && waypointsEqual(edge.waypoints, interaction.baseWaypoints);
  }
  if (interaction?.type === 'node-resize') {
    const node = lookup?.nodesById
      ? lookup.nodesById.get(interaction.nodeId)
      : document.nodes.find((candidate) => candidate.id === interaction.nodeId);
    return (
      node !== undefined &&
      node.size !== undefined &&
      node.position.x === interaction.basePosition.x &&
      node.position.y === interaction.basePosition.y &&
      node.size.width === interaction.baseSize.width &&
      node.size.height === interaction.baseSize.height
    );
  }
  if (interaction?.type !== 'node-drag') return true;
  const nodes = lookup?.nodesById ?? new Map(document.nodes.map((node) => [node.id, node]));
  const nodesValid = interaction.nodes.every((candidate) => {
    const node = nodes.get(candidate.nodeId);
    return (
      node !== undefined && node.position.x === candidate.basePosition.x && node.position.y === candidate.basePosition.y
    );
  });
  if (!nodesValid) return false;
  if (interaction.dropTarget?.type === 'group') {
    return nodes.get(interaction.dropTarget.nodeId) !== undefined;
  }
  if (interaction.dropTarget?.type === 'edge') {
    const targetEdgeId = interaction.dropTarget.edgeId;
    const edge = lookup?.edgesById
      ? lookup.edgesById.get(targetEdgeId)
      : document.edges.find((candidate) => candidate.id === targetEdgeId);
    return edge !== undefined;
  }
  return true;
}

function acceptEdgeWaypointDrag(
  value: Record<string, unknown>,
  document: CanvasSnapshot,
  edgesById?: ReadonlyEntityLookup<EdgeId, CanvasEdge>,
): EdgeWaypointDragInteractionProjection {
  const rawEdgeId = value.edgeId;
  if (typeof rawEdgeId !== 'string' || rawEdgeId.length === 0) throwInvalidProjectionStructure('edgeId');
  const rawBaseWaypoints = value.baseWaypoints;
  if (!Array.isArray(rawBaseWaypoints)) throwInvalidProjectionStructure('baseWaypoints');
  const rawWaypoints = value.waypoints;
  if (!Array.isArray(rawWaypoints)) throwInvalidProjectionStructure('waypoints');
  const baseWaypoints = captureIndexedArray(
    rawBaseWaypoints,
    (raw, index): Point => {
      if (!isRecord(raw)) throwInvalidProjectionStructure(`baseWaypoints[${index}]`);
      return Object.freeze(capturePoint(`baseWaypoints[${index}]`, raw as unknown as Point));
    },
    () => throwInvalidProjectionStructure('baseWaypoints'),
    (index) => throwInvalidProjectionStructure(`baseWaypoints[${index}]`),
  );
  const waypoints = captureIndexedArray(
    rawWaypoints,
    (raw, index): Point => {
      if (!isRecord(raw)) throwInvalidProjectionStructure(`waypoints[${index}]`);
      return Object.freeze(capturePoint(`waypoints[${index}]`, raw as unknown as Point));
    },
    () => throwInvalidProjectionStructure('waypoints'),
    (index) => throwInvalidProjectionStructure(`waypoints[${index}]`),
  );
  const id = createEdgeId(rawEdgeId);
  const edge = edgesById ? edgesById.get(id) : document.edges.find((candidate) => candidate.id === id);
  if (!edge || !waypointsEqual(edge.waypoints, baseWaypoints)) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Edge Waypoint Drag base waypoints are out of sync.', {
      issue: 'EDGE_WAYPOINTS_OUT_OF_SYNC',
    });
  }
  return Object.freeze({
    type: 'edge-waypoint-drag',
    edgeId: id,
    baseWaypoints: Object.freeze(baseWaypoints),
    waypoints: Object.freeze(waypoints),
  });
}

function waypointsEqual(left: readonly Point[] | undefined, right: readonly Point[] | undefined): boolean {
  const leftLen = left?.length ?? 0;
  const rightLen = right?.length ?? 0;
  if (leftLen !== rightLen) return false;
  for (let index = 0; index < leftLen; index += 1) {
    const a = left![index]!;
    const b = right![index]!;
    if (a.x !== b.x || a.y !== b.y) return false;
  }
  return true;
}

function acceptNodeDrag(
  value: Record<string, unknown>,
  document: CanvasSnapshot,
  nodesById?: ReadonlyEntityLookup<NodeId, CanvasNode>,
  edgesById?: ReadonlyEntityLookup<EdgeId, CanvasEdge>,
): NodeDragInteractionProjection {
  const rawNodes = value.nodes;
  if (!Array.isArray(rawNodes)) throwInvalidProjectionStructure('nodes');
  const rawCandidates = captureIndexedArray(
    rawNodes,
    (candidate, index) => {
      if (!isRecord(candidate)) throwInvalidProjectionStructure(`nodes[${index}]`);
      const nodeIdValue = candidate.nodeId;
      if (typeof nodeIdValue !== 'string' || nodeIdValue.length === 0) {
        throwInvalidProjectionStructure(`nodes[${index}].nodeId`);
      }
      const baseSource = candidate.basePosition;
      if (!isRecord(baseSource)) throwInvalidProjectionStructure(`nodes[${index}].basePosition`);
      const positionSource = candidate.position;
      if (!isRecord(positionSource)) throwInvalidProjectionStructure(`nodes[${index}].position`);
      return {
        nodeId: nodeIdValue as NodeId,
        baseSource: baseSource as unknown as Point,
        positionSource: positionSource as unknown as Point,
      };
    },
    () => throwInvalidProjectionStructure('nodes'),
    (index) => throwInvalidProjectionStructure(`nodes[${index}]`),
  );
  if (rawCandidates.length === 0) {
    throw new RendererError(
      'INVALID_INTERACTION_PROJECTION',
      'Node Drag Interaction Projection requires at least one Node.',
      { issue: 'EMPTY_NODE_DRAG' },
    );
  }
  const nodes = nodesById ?? new Map(document.nodes.map((node) => [node.id, node]));
  const seenNodeIds = new Set<string>();
  let previousNodeId: string | undefined;
  const validatedCandidates: {
    readonly nodeId: NodeId;
    readonly baseSource: Point;
    readonly positionSource: Point;
    readonly basePosition: Point;
    readonly position: Point;
  }[] = [];
  for (const { nodeId, baseSource, positionSource } of rawCandidates) {
    if (seenNodeIds.has(nodeId)) {
      throw new RendererError('INVALID_INTERACTION_PROJECTION', 'Interaction Projection Node IDs must be unique.', {
        issue: 'DUPLICATE_NODE',
      });
    }
    seenNodeIds.add(nodeId);
    if (previousNodeId !== undefined && previousNodeId > nodeId) {
      throw new RendererError(
        'INVALID_INTERACTION_PROJECTION',
        'Interaction Projection Node IDs must use canonical order.',
        { issue: 'NON_CANONICAL_NODE_ORDER' },
      );
    }
    previousNodeId = nodeId;
    const basePosition = { x: baseSource.x, y: baseSource.y };
    const position = { x: positionSource.x, y: positionSource.y };
    for (const [field, coordinate] of [
      ['basePosition.x', basePosition.x],
      ['basePosition.y', basePosition.y],
      ['position.x', position.x],
      ['position.y', position.y],
    ] as const) {
      if (Number.isFinite(coordinate)) continue;
      throw new RendererError(
        'INVALID_INTERACTION_PROJECTION',
        'Interaction Projection Node positions must be finite.',
        { issue: 'INVALID_NODE_POSITION', field },
      );
    }
    const node = nodes.get(nodeId);
    if (!node || node.position.x !== basePosition.x || node.position.y !== basePosition.y) {
      throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Interaction Projection Node Baseline is stale.', {
        issue: 'NODE_POSITION_MISMATCH',
      });
    }
    validatedCandidates.push({ nodeId, baseSource, positionSource, basePosition, position });
  }
  const guides = acceptAlignmentGuides(value.guides);
  const dropTarget = acceptNodeDragDropTarget(value.dropTarget, seenNodeIds, nodes, document, edgesById);
  return Object.freeze({
    type: 'node-drag',
    nodes: Object.freeze(
      validatedCandidates.map(({ nodeId, baseSource, positionSource, basePosition, position }) =>
        Object.freeze({
          nodeId,
          basePosition: ownGeometry(baseSource, basePosition),
          position: ownGeometry(positionSource, position),
        }),
      ),
    ),
    ...(guides === undefined ? {} : { guides }),
    ...(dropTarget === undefined ? {} : { dropTarget }),
  });
}

function acceptNodeDragDropTarget(
  rawDropTarget: unknown,
  draggedNodeIds: ReadonlySet<string>,
  nodes: ReadonlyEntityLookup<NodeId, CanvasNode>,
  document: CanvasSnapshot,
  edgesById?: ReadonlyEntityLookup<EdgeId, CanvasEdge>,
): NodeDragDropTarget | undefined {
  if (rawDropTarget === undefined) return undefined;
  if (!isRecord(rawDropTarget)) throwInvalidProjectionStructure('dropTarget');
  if (rawDropTarget.type === 'group') {
    const rawNodeId = rawDropTarget.nodeId;
    if (typeof rawNodeId !== 'string' || rawNodeId.length === 0) {
      throwInvalidProjectionStructure('dropTarget.nodeId');
    }
    if (draggedNodeIds.has(rawNodeId)) {
      throw new RendererError(
        'INVALID_INTERACTION_PROJECTION',
        'Node Drag drop target cannot be one of the dragged Nodes.',
        { issue: 'INVALID_DROP_TARGET' },
      );
    }
    const targetId = rawNodeId as NodeId;
    if (!nodes.get(targetId)) {
      throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Node Drag drop target group is unavailable.', {
        issue: 'DROP_TARGET_UNAVAILABLE',
      });
    }
    return Object.freeze({ type: 'group', nodeId: targetId });
  }
  if (rawDropTarget.type === 'edge') {
    const rawEdgeId = rawDropTarget.edgeId;
    if (typeof rawEdgeId !== 'string' || rawEdgeId.length === 0) {
      throwInvalidProjectionStructure('dropTarget.edgeId');
    }
    const targetId = createEdgeId(rawEdgeId);
    const edge = edgesById ? edgesById.get(targetId) : document.edges.find((candidate) => candidate.id === targetId);
    if (!edge) {
      throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Node Drag drop target edge is unavailable.', {
        issue: 'DROP_TARGET_UNAVAILABLE',
      });
    }
    return Object.freeze({ type: 'edge', edgeId: targetId });
  }
  throwInvalidProjectionStructure('dropTarget.type');
}

function acceptNodeResize(
  value: Record<string, unknown>,
  document: CanvasSnapshot,
  nodesById?: ReadonlyEntityLookup<NodeId, CanvasNode>,
): NodeResizeInteractionProjection {
  const nodeIdValue = value.nodeId;
  if (typeof nodeIdValue !== 'string' || nodeIdValue.length === 0) {
    throwInvalidProjectionStructure('nodeId');
  }
  const basePositionSource = value.basePosition;
  if (!isRecord(basePositionSource)) throwInvalidProjectionStructure('basePosition');
  const baseSizeSource = value.baseSize;
  if (!isRecord(baseSizeSource)) throwInvalidProjectionStructure('baseSize');
  const positionSource = value.position;
  if (!isRecord(positionSource)) throwInvalidProjectionStructure('position');
  const sizeSource = value.size;
  if (!isRecord(sizeSource)) throwInvalidProjectionStructure('size');

  const nodeId = nodeIdValue as NodeId;
  const basePosition = capturePoint('basePosition', basePositionSource as unknown as Point);
  const baseSize = captureSize('baseSize', baseSizeSource as unknown as Size);
  const position = capturePoint('position', positionSource as unknown as Point);
  const size = captureSize('size', sizeSource as unknown as Size);

  if (
    !Number.isFinite(basePosition.x + baseSize.width) ||
    !Number.isFinite(basePosition.y + baseSize.height) ||
    !Number.isFinite(position.x + size.width) ||
    !Number.isFinite(position.y + size.height)
  ) {
    throwInvalidProjectionStructure('size');
  }

  const node = nodesById ? nodesById.get(nodeId) : document.nodes.find((candidate) => candidate.id === nodeId);
  if (
    !node ||
    !node.size ||
    node.position.x !== basePosition.x ||
    node.position.y !== basePosition.y ||
    node.size.width !== baseSize.width ||
    node.size.height !== baseSize.height
  ) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Node Resize Interaction Projection baseline is stale.', {
      issue: 'NODE_MISMATCH',
      nodeId,
    });
  }

  return Object.freeze({
    type: 'node-resize',
    nodeId,
    basePosition: ownGeometry(basePositionSource, basePosition),
    baseSize: ownGeometry(baseSizeSource, baseSize),
    position: ownGeometry(positionSource, position),
    size: ownGeometry(sizeSource, size),
  });
}

function acceptAlignmentGuides(rawGuides: unknown): readonly AlignmentGuide[] | undefined {
  if (rawGuides === undefined) return undefined;
  if (!Array.isArray(rawGuides)) throwInvalidProjectionStructure('guides');
  const guides = captureIndexedArray(
    rawGuides,
    (candidate, index): AlignmentGuide => {
      if (!isRecord(candidate)) throwInvalidProjectionStructure(`guides[${index}]`);
      const orientation = candidate.orientation;
      if (orientation !== 'vertical' && orientation !== 'horizontal') {
        throwInvalidProjectionStructure(`guides[${index}].orientation`);
      }
      const position = candidate.position;
      const start = candidate.start;
      const end = candidate.end;
      if (
        typeof position !== 'number' ||
        !Number.isFinite(position) ||
        typeof start !== 'number' ||
        !Number.isFinite(start) ||
        typeof end !== 'number' ||
        !Number.isFinite(end) ||
        start > end
      ) {
        throwInvalidProjectionStructure(`guides[${index}]`);
      }
      return Object.freeze({
        orientation,
        position: position === 0 ? 0 : position,
        start: start === 0 ? 0 : start,
        end: end === 0 ? 0 : end,
      });
    },
    () => throwInvalidProjectionStructure('guides'),
    (index) => throwInvalidProjectionStructure(`guides[${index}]`),
  );
  return guides.length === 0 ? undefined : Object.freeze(guides);
}

function acceptViewportPan(value: Record<string, unknown>, session: SessionSnapshot): ViewportPanInteractionProjection {
  const baseSource = value.baseViewport;
  if (!isRecord(baseSource)) throwInvalidProjectionStructure('baseViewport');
  const viewportSource = value.viewport;
  if (!isRecord(viewportSource)) throwInvalidProjectionStructure('viewport');
  const baseViewport = captureViewport('baseViewport', baseSource as unknown as SessionSnapshot['viewport']);
  const viewport = captureViewport('viewport', viewportSource as unknown as SessionSnapshot['viewport']);
  if (!viewportsEqual(baseViewport, session.viewport)) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Interaction Projection Viewport Baseline is stale.', {
      issue: 'VIEWPORT_MISMATCH',
    });
  }
  return Object.freeze({
    type: 'viewport-pan',
    baseViewport: ownGeometry(baseSource, baseViewport),
    viewport: ownGeometry(viewportSource, viewport),
  });
}

function acceptConnectionPreview(
  value: Record<string, unknown>,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): ConnectionPreviewInteractionProjection {
  const { source, pointerWorldPoint: pointer, target } = value;
  const acceptedSource = acceptAnchor(source, 'source', 'source', document, ports, lookup);
  if (!isRecord(pointer) || !isRecord(target)) throwInvalidProjectionStructure('connection-preview');
  const point = ownGeometry(
    pointer as unknown as Point,
    capturePoint('pointerWorldPoint', pointer as unknown as Point),
  );
  return Object.freeze({
    type: 'connection-preview',
    source: acceptedSource,
    pointerWorldPoint: point,
    target: Object.freeze(acceptPreviewTarget(target, 'target', document, ports, lookup)),
  });
}

function acceptEdgeReconnection(
  value: Record<string, unknown>,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): EdgeReconnectionInteractionProjection {
  const { edgeId, endpoint, fixedAnchor, pointerWorldPoint: pointer, target } = value;
  if (typeof edgeId !== 'string' || edgeId.length === 0) throwInvalidProjectionStructure('edgeId');
  if (endpoint !== 'source' && endpoint !== 'target') throwInvalidProjectionStructure('endpoint');
  const fixedRole: ConnectionAnchorRole = endpoint === 'source' ? 'target' : 'source';
  const acceptedFixed = acceptAnchor(fixedAnchor, fixedRole, 'fixedAnchor', document, ports, lookup);
  const edge = lookup?.edgesById
    ? lookup.edgesById.get(edgeId as EdgeId)
    : document.edges.find((candidate) => candidate.id === edgeId);
  const fixedEndpoint = edge ? (fixedRole === 'source' ? edge.source : edge.target) : undefined;
  if (
    !edge ||
    !fixedEndpoint ||
    fixedEndpoint.nodeId !== acceptedFixed.nodeId ||
    fixedEndpoint.portId !== acceptedFixed.portId
  ) {
    throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Edge Reconnection Edge Baseline is unavailable.', {
      issue: 'EDGE_RECONNECTION_UNAVAILABLE',
    });
  }
  if (!isRecord(pointer) || !isRecord(target)) throwInvalidProjectionStructure('edge-reconnection');
  const point = ownGeometry(
    pointer as unknown as Point,
    capturePoint('pointerWorldPoint', pointer as unknown as Point),
  );
  return Object.freeze({
    type: 'edge-reconnection',
    edgeId: createEdgeId(edgeId),
    endpoint,
    fixedAnchor: acceptedFixed,
    pointerWorldPoint: point,
    target: Object.freeze(acceptPreviewTarget(target, endpoint, document, ports, lookup)),
  });
}

function acceptAnchor(
  input: unknown,
  role: ConnectionAnchorRole,
  field: string,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): ConnectionAnchorIdentity {
  if (!isRecord(input)) throwInvalidProjectionStructure(field);
  const { nodeId, portId, role: actualRole } = input;
  const captured = { nodeId, ...(portId === undefined ? {} : { portId }), role: actualRole };
  if (!isConnectionAnchor(captured)) throwInvalidProjectionStructure(field);
  assertConnectionAnchorBaseline(captured, role, document, ports, lookup);
  return Object.freeze(captured);
}

function acceptPreviewTarget(
  raw: Record<string, unknown>,
  expectedRole: ConnectionAnchorRole,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): ConnectionPreviewTarget {
  const type = raw.type;
  if (type === 'none') return { type };
  if (type !== 'valid' && type !== 'invalid') throwInvalidProjectionStructure('target');
  const accepted = acceptAnchor(raw.anchor, expectedRole, 'target', document, ports, lookup);
  const reason = type === 'invalid' ? raw.reason : undefined;
  if (reason === undefined) return { type, anchor: accepted };
  if (!isRecord(reason)) throwInvalidProjectionStructure('target.reason');
  const { origin, code, message } = reason;
  if (
    (origin !== 'structure' && origin !== 'rule') ||
    typeof code !== 'string' ||
    !code.length ||
    typeof message !== 'string' ||
    !message.length
  ) {
    throwInvalidProjectionStructure('target.reason');
  }
  return { type: 'invalid', anchor: accepted, reason: Object.freeze({ origin, code, message }) };
}

function acceptBoxSelection(value: Record<string, unknown>): BoxSelectionInteractionProjection {
  const rect = value.rect;
  if (!isRecord(rect)) throwInvalidProjectionStructure('rect');
  const read = (field: 'x' | 'y' | 'width' | 'height'): number => {
    const coordinate = rect[field];
    if (
      typeof coordinate === 'number' &&
      Number.isFinite(coordinate) &&
      ((field !== 'width' && field !== 'height') || coordinate >= 0)
    ) {
      return coordinate;
    }
    throw new RendererError('INVALID_INTERACTION_PROJECTION', 'Box Selection rect must be finite and non-negative.', {
      issue: 'INVALID_BOX_SELECTION_RECT',
      field: 'rect.' + field,
    });
  };
  const values = { x: read('x'), y: read('y'), width: read('width'), height: read('height') };
  return Object.freeze({ type: 'box-selection', rect: ownGeometry(rect, values) });
}

function acceptTransientPathOverlay(value: Record<string, unknown>): TransientPathOverlayProjection {
  const rawPaths = value.paths;
  if (!Array.isArray(rawPaths)) throwInvalidProjectionStructure('paths');
  const paths: TransientOverlayPath[] = captureIndexedArray(
    rawPaths,
    (candidate, index) => {
      if (!isRecord(candidate)) throwInvalidProjectionStructure(`paths[${index}]`);
      const kind = candidate.kind;
      if (typeof kind !== 'string' || kind.length === 0) throwInvalidProjectionStructure(`paths[${index}].kind`);
      const closed = candidate.closed;
      if (closed !== undefined && typeof closed !== 'boolean') {
        throwInvalidProjectionStructure(`paths[${index}].closed`);
      }
      const rawPoints = candidate.points;
      if (!Array.isArray(rawPoints)) throwInvalidProjectionStructure(`paths[${index}].points`);
      const points = captureIndexedArray(
        rawPoints,
        (rawPoint, pointIndex) => {
          if (!isRecord(rawPoint)) {
            throwInvalidProjectionStructure(`paths[${index}].points[${pointIndex}]`);
          }
          return Object.freeze(capturePoint(`paths[${index}].points[${pointIndex}]`, rawPoint as unknown as Point));
        },
        () => throwInvalidProjectionStructure(`paths[${index}].points`),
        (pointIndex) => throwInvalidProjectionStructure(`paths[${index}].points[${pointIndex}]`),
      );
      return Object.freeze({
        points: Object.freeze(points),
        ...(closed === undefined ? {} : { closed }),
        kind,
      });
    },
    () => throwInvalidProjectionStructure('paths'),
    (index) => throwInvalidProjectionStructure(`paths[${index}]`),
  );
  return Object.freeze({ type: 'transient-overlay', paths: Object.freeze(paths) });
}

function assertConnectionAnchorBaseline(
  anchor: ConnectionAnchorIdentity,
  role: ConnectionAnchorIdentity['role'],
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): void {
  if (anchor.role !== role) {
    throw new RendererError('INVALID_INTERACTION_PROJECTION', 'Connection Anchor role is invalid.', {
      issue: 'INVALID_CONNECTION_ANCHOR_ROLE',
    });
  }
  if (connectionAnchorAvailable(anchor, document, ports, lookup)) return;
  throw new RendererError('INTERACTION_OUT_OF_SYNC', 'Connection Anchor Node is unavailable.', {
    issue: 'CONNECTION_ANCHOR_UNAVAILABLE',
  });
}

function capturePoint(field: string, point: Point): Point {
  const read = (coordinate: 'x' | 'y'): number => {
    const value = point[coordinate];
    if (Number.isFinite(value)) return value;
    throw new RendererError('INVALID_INTERACTION_PROJECTION', 'Interaction Projection Point must be finite.', {
      issue: 'INVALID_POINT',
      field: field + '.' + coordinate,
    });
  };
  return { x: read('x'), y: read('y') };
}

function captureSize(field: string, size: Size): Size {
  const read = (dimension: 'width' | 'height'): number => {
    const value = size[dimension];
    if (Number.isFinite(value) && value >= 0) return value;
    throw new RendererError(
      'INVALID_INTERACTION_PROJECTION',
      'Interaction Projection Size must be finite and non-negative.',
      {
        issue: 'INVALID_SIZE',
        field: field + '.' + dimension,
      },
    );
  };
  return { width: read('width'), height: read('height') };
}

function captureViewport(
  prefix: 'baseViewport' | 'viewport',
  viewport: SessionSnapshot['viewport'],
): SessionSnapshot['viewport'] {
  const read = (field: 'x' | 'y' | 'zoom'): number => {
    const coordinate = viewport[field];
    if (Number.isFinite(coordinate) && (field !== 'zoom' || coordinate > 0)) return coordinate;
    throw new RendererError(
      'INVALID_INTERACTION_PROJECTION',
      'Interaction Projection Viewport values must be finite with positive zoom.',
      { issue: 'INVALID_VIEWPORT', field: prefix + '.' + field },
    );
  };
  return { x: read('x'), y: read('y'), zoom: read('zoom') };
}

function isConnectionAnchor(value: unknown): value is ConnectionAnchorIdentity {
  return (
    isRecord(value) &&
    typeof value.nodeId === 'string' &&
    value.nodeId.length > 0 &&
    (value.portId === undefined || (typeof value.portId === 'string' && value.portId.length > 0)) &&
    (value.role === 'source' || value.role === 'target')
  );
}

function connectionAnchorAvailable(
  anchor: ConnectionAnchorIdentity,
  document: CanvasSnapshot,
  ports: PortSnapshot,
  lookup?: InteractionValidationLookup,
): boolean {
  const node = lookup?.nodesById
    ? lookup.nodesById.get(anchor.nodeId)
    : document.nodes.find((candidate) => candidate.id === anchor.nodeId);
  if (!node?.size || node.size.width <= 0 || node.size.height <= 0) return false;
  if (lookup?.portsByNode) {
    const nodePorts = lookup.portsByNode.get(anchor.nodeId);
    if (anchor.portId === undefined) return (nodePorts?.ports.length ?? 0) === 0;
    return nodePorts?.ports.some((port) => port.id === anchor.portId && port.role === anchor.role) ?? false;
  }
  return isConnectionTargetDefined(ports, anchor);
}

function throwInvalidProjectionType(): never {
  throw new RendererError('INVALID_INTERACTION_PROJECTION', 'Interaction Projection type is invalid.', {
    issue: 'INVALID_PROJECTION_TYPE',
  });
}

function throwInvalidProjectionStructure(field: string): never {
  throw new RendererError('INVALID_INTERACTION_PROJECTION', 'Interaction Projection structure is invalid.', {
    issue: 'INVALID_PROJECTION_STRUCTURE',
    field,
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function viewportsEqual(left: SessionSnapshot['viewport'], right: SessionSnapshot['viewport']): boolean {
  return left.x === right.x && left.y === right.y && left.zoom === right.zoom;
}

function ownGeometry<T extends object>(source: object, values: T): Readonly<T> {
  const snapshot: Record<PropertyKey, unknown> = {};
  for (const key of Reflect.ownKeys(source)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(source, key);
    if (!descriptor?.enumerable) continue;
    Object.defineProperty(snapshot, key, {
      value: Object.hasOwn(values, key) ? Reflect.get(values, key) : Reflect.get(source, key),
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return Object.freeze(Object.assign(snapshot, values));
}
