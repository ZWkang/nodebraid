import {
  distanceToEdgeRoute,
  EdgeRoutingError,
  routeEdge,
  type EdgeRouteBounds,
  type EdgeRouteObstacle,
  type EdgeRouteResult,
} from '@nodebraid/edge-routing';
import {
  captureEdgeRouteObstacles,
  isAvoidRouteAffectedByObstacleChanges,
  routeEdgeWithPreparedObstacles,
  type AvoidObstacleChange,
  type AvoidRouteDependency,
  type EdgeRouteObstacleSet,
} from '@nodebraid/edge-routing/internal';
import type {
  ConnectionPreviewInteractionProjection,
  EdgeReconnectionInteractionProjection,
} from '@nodebraid/interaction-api';
import type {
  CanvasEdge,
  CanvasNode,
  CanvasSnapshot,
  EdgeEndpoint,
  EdgeId,
  GraphChange,
  NodeId,
  Point,
} from '@nodebraid/kernel';
import type { PortSide, PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import type { Canvas2dEdgeConfig, Canvas2dEdgePath, Canvas2dEdgePresentation } from './contracts';
import { Canvas2dRendererError } from './canvas2d-renderer-error';
import {
  oppositePortSide,
  resolveConnectionAnchorGeometry,
  resolveEdgeEndpointGeometry,
  type PortsByNode,
  type ResolvedEndpointGeometry,
} from './port-geometry';

/** @internal */
export type EdgeLookup<Value> = Readonly<{ get(id: EdgeId): Value | undefined }>;
/** @internal */
export type EdgePresentations = ReadonlyMap<EdgeId, Readonly<Canvas2dEdgePresentation>>;
/** @internal */
export type EdgeGeometries = EdgeLookup<EdgeGeometry>;
/** @internal */
export type EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE' | 'INVALID_INTERACTION_PROJECTION';

/** @internal */
export interface EdgeLaneInfo {
  readonly groupKey: string;
  readonly index: number;
  readonly count: number;
}

const SUPPORTED_EDGE_PATHS = new Set<Canvas2dEdgePath>(['straight', 'orthogonal', 'bezier', 'orthogonal-avoid']);

/** @internal */
export interface EdgeGeometry {
  readonly path: Canvas2dEdgePath;
  readonly route: EdgeRouteResult;
  readonly sourceHandle: Point;
  readonly targetHandle: Point;
  readonly label?: string;
  readonly labelPoint: Point;
  readonly bounds: EdgeRouteBounds;
  readonly avoidDependency?: AvoidRouteDependency;
}

/** @internal */
export interface CreateEdgeGeometryOptions {
  readonly sourceBounds?: EdgeRouteBounds;
  readonly targetBounds?: EdgeRouteBounds;
  readonly waypoints?: readonly Point[];
  readonly obstacles?: readonly EdgeRouteObstacle[];
  readonly obstacleSet?: EdgeRouteObstacleSet;
  readonly excludedObstacleIds?: readonly string[];
  readonly recordAvoidDependency?: boolean;
  readonly laneIndex?: number;
  readonly laneCount?: number;
  readonly isSelfLoop?: boolean;
  readonly errorCode?: EdgeGeometryErrorCode;
}

function sideNormal(side: PortSide): Point {
  switch (side) {
    case 'top':
      return { x: 0, y: -1 };
    case 'right':
      return { x: 1, y: 0 };
    case 'bottom':
      return { x: 0, y: 1 };
    case 'left':
      return { x: -1, y: 0 };
  }
}

/** @internal */
export function resolveEdgePresentations(
  snapshot: CanvasSnapshot,
  config: Canvas2dEdgeConfig,
  assertActive?: () => void,
): EdgePresentations {
  return new Map(
    snapshot.edges.map((edge) => [edge.id, resolveSingleEdgePresentation(edge, config, assertActive)] as const),
  );
}

/** @internal */
export function resolveIncrementalEdgePresentations(
  previous: EdgePresentations,
  changes: readonly GraphChange[],
  config: Canvas2dEdgeConfig,
  assertActive?: () => void,
): { readonly presentations: EdgePresentations; readonly changedPresentationIds: ReadonlySet<EdgeId> } {
  let next: Map<EdgeId, Readonly<Canvas2dEdgePresentation>> | undefined;
  const changedPresentationIds = new Set<EdgeId>();
  for (const change of changes) {
    if (change.entity !== 'edge') continue;
    next ??= new Map(previous);
    if (change.after === null) {
      next.delete(change.id);
    } else {
      const resolved = resolveSingleEdgePresentation(change.after, config, assertActive);
      next.set(change.id, resolved);
      changedPresentationIds.add(change.id);
    }
  }
  return { presentations: next ?? previous, changedPresentationIds };
}

function resolveSingleEdgePresentation(
  edge: CanvasEdge,
  config: Canvas2dEdgeConfig,
  assertActive?: () => void,
): Readonly<Canvas2dEdgePresentation> {
  assertActive?.();
  const waypoints =
    edge.waypoints === undefined
      ? undefined
      : Object.freeze(edge.waypoints.map((point) => Object.freeze({ x: point.x, y: point.y })));
  const input = Object.freeze({
    ...edge,
    source: Object.freeze({ ...edge.source }),
    target: Object.freeze({ ...edge.target }),
    ...(waypoints === undefined ? {} : { waypoints }),
  });
  const value: unknown = config.resolve(input);
  assertActive?.();
  if (typeof value !== 'object' || value === null || Array.isArray(value)) invalidPresentation(edge.id);
  const path: unknown = Reflect.get(value, 'path');
  assertActive?.();
  const label: unknown = Reflect.get(value, 'label');
  assertActive?.();
  const keys = Reflect.ownKeys(value);
  assertActive?.();
  if (
    typeof path !== 'string' ||
    !SUPPORTED_EDGE_PATHS.has(path as Canvas2dEdgePath) ||
    (label !== undefined && typeof label !== 'string') ||
    keys.some((key) => key !== 'path' && key !== 'label')
  ) {
    invalidPresentation(edge.id);
  }
  return Object.freeze({ path: path as Canvas2dEdgePath, ...(label === undefined ? {} : { label }) });
}

function invalidPresentation(edgeId: EdgeId): never {
  throw new Canvas2dRendererError(
    'INVALID_EDGE_PRESENTATION',
    'Edge presentation must contain a supported path and optional plain-text label.',
    { edgeId },
  );
}

/** @internal */
export function buildEdgeLaneMap(edges: readonly CanvasEdge[]): {
  readonly groups: Map<string, EdgeId[]>;
  readonly lanes: Map<EdgeId, EdgeLaneInfo>;
} {
  const groups = new Map<string, EdgeId[]>();
  for (const edge of edges) {
    const key = endpointPairKey(edge.source, edge.target);
    const group = groups.get(key);
    if (group) group.push(edge.id);
    else groups.set(key, [edge.id]);
  }
  const lanes = new Map<EdgeId, EdgeLaneInfo>();
  for (const [groupKey, group] of groups) {
    group.forEach((id, index) => lanes.set(id, { groupKey, index, count: group.length }));
  }
  return { groups, lanes };
}

/** @internal */
export function createEdgeGeometries(
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  presentations: EdgePresentations,
  portsByNode?: PortsByNode,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): Map<EdgeId, EdgeGeometry> {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const { lanes } = buildEdgeLaneMap(snapshot.edges);
  let cachedObstacleSet: EdgeRouteObstacleSet | undefined;
  const getObstacleSet = (): EdgeRouteObstacleSet => {
    cachedObstacleSet ??= captureNodeObstacles(snapshot.nodes);
    return cachedObstacleSet;
  };
  const result = new Map<EdgeId, EdgeGeometry>();
  for (const edge of snapshot.edges) {
    const lane = lanes.get(edge.id)!;
    const presentation = presentations.get(edge.id);
    if (!presentation) throw new Error('Accepted Edge presentation is missing.');
    result.set(
      edge.id,
      createEdgeGeometryForEdge(
        edge,
        (id) => nodes.get(id),
        ports,
        portsByNode,
        presentation,
        lane,
        presentation.path === 'orthogonal-avoid' ? getObstacleSet() : undefined,
        errorCode,
      ),
    );
  }
  return result;
}

/** @internal */
export function createEdgeGeometriesForIds(
  edgeIds: Iterable<EdgeId>,
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode | undefined,
  presentations: EdgePresentations,
  lanes: EdgeLookup<EdgeLaneInfo>,
  getAllNodes?: () => Iterable<CanvasNode>,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): Map<EdgeId, EdgeGeometry> {
  let cachedObstacleSet: EdgeRouteObstacleSet | undefined;
  const getObstacleSet = (): EdgeRouteObstacleSet => {
    if (cachedObstacleSet === undefined) {
      cachedObstacleSet = getAllNodes ? captureNodeObstacles(getAllNodes()) : captureEdgeRouteObstacles([]);
    }
    return cachedObstacleSet;
  };
  const result = new Map<EdgeId, EdgeGeometry>();
  for (const edgeId of edgeIds) {
    const edge = getEdge(edgeId);
    if (!edge) continue;
    const lane = lanes.get(edgeId);
    const presentation = presentations.get(edgeId);
    if (!lane || !presentation) throw new Error('Accepted Edge presentation or lane metadata is missing.');
    result.set(
      edgeId,
      createEdgeGeometryForEdge(
        edge,
        getNode,
        ports,
        portsByNode,
        presentation,
        lane,
        presentation.path === 'orthogonal-avoid' ? getObstacleSet() : undefined,
        errorCode,
      ),
    );
  }
  return result;
}

/** @internal */
export function createEdgeGeometryForEdge(
  edge: CanvasEdge,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode | undefined,
  presentation: Readonly<Canvas2dEdgePresentation>,
  lane: Readonly<{ index: number; count: number }>,
  obstacleSet?: EdgeRouteObstacleSet,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): EdgeGeometry {
  const source = resolveEdgeEndpointGeometry(getNode, ports, edge.source, 'source', edge.id, true, portsByNode);
  const target = resolveEdgeEndpointGeometry(getNode, ports, edge.target, 'target', edge.id, true, portsByNode);
  const sourceNode = getNode(edge.source.nodeId)!;
  const targetNode = getNode(edge.target.nodeId)!;
  const sourceBounds = toBounds(sourceNode);
  const targetBounds = toBounds(targetNode);
  const isSelfLoop = edge.source.nodeId === edge.target.nodeId;
  const isAvoid = presentation.path === 'orthogonal-avoid';
  return createEdgeGeometry(source, target, presentation, {
    sourceBounds,
    targetBounds,
    waypoints: edge.waypoints,
    obstacleSet: isAvoid ? obstacleSet : undefined,
    excludedObstacleIds: isAvoid ? (isSelfLoop ? [sourceNode.id] : [sourceNode.id, targetNode.id]) : undefined,
    recordAvoidDependency: isAvoid,
    laneIndex: lane.index,
    laneCount: lane.count,
    isSelfLoop,
    errorCode,
  });
}

function* iterNodeObstacles(nodes: Iterable<CanvasNode>): Iterable<EdgeRouteObstacle> {
  for (const node of nodes) {
    if (!node.size) continue;
    yield {
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: node.size.width,
      height: node.size.height,
    };
  }
}

function captureNodeObstacles(nodes: Iterable<CanvasNode>): EdgeRouteObstacleSet {
  return captureEdgeRouteObstacles(iterNodeObstacles(nodes));
}

function routeBoundsEqual(a: EdgeRouteBounds | undefined, b: EdgeRouteBounds | undefined): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

/** @internal */
export function collectAffectedAvoidEdgeIds(
  orthogonalAvoidEdgeIds: ReadonlySet<EdgeId>,
  alreadyDirtyEdgeIds: ReadonlySet<EdgeId>,
  candidateNodeIds: Iterable<NodeId>,
  getBeforeNode: (id: NodeId) => CanvasNode | undefined,
  getAfterNode: (id: NodeId) => CanvasNode | undefined,
  geometries: EdgeGeometries | undefined,
  hasAfterEdge?: (id: EdgeId) => boolean,
): EdgeId[] {
  if (orthogonalAvoidEdgeIds.size === 0) return [];
  const seenNodes = new Set<NodeId>();
  const obstacleChanges: AvoidObstacleChange[] = [];
  for (const nodeId of candidateNodeIds) {
    if (seenNodes.has(nodeId)) continue;
    seenNodes.add(nodeId);
    const beforeNode = getBeforeNode(nodeId);
    const afterNode = getAfterNode(nodeId);
    const before = beforeNode ? toBounds(beforeNode) : undefined;
    const after = afterNode ? toBounds(afterNode) : undefined;
    if (routeBoundsEqual(before, after)) continue;
    obstacleChanges.push({ id: nodeId, before, after });
  }
  if (obstacleChanges.length === 0) return [];

  const affected: EdgeId[] = [];
  for (const edgeId of orthogonalAvoidEdgeIds) {
    if (alreadyDirtyEdgeIds.has(edgeId)) continue;
    if (hasAfterEdge && !hasAfterEdge(edgeId)) continue;
    const dependency = geometries?.get(edgeId)?.avoidDependency;
    if (!dependency || isAvoidRouteAffectedByObstacleChanges(dependency, obstacleChanges)) {
      affected.push(edgeId);
    }
  }
  return affected;
}

/** @internal */
export function toNodeRouteBounds(node: CanvasNode | undefined): EdgeRouteBounds | undefined {
  if (!node?.size) return undefined;
  return toBounds(node);
}

function toBounds(node: CanvasNode): EdgeRouteBounds | undefined {
  if (!node.size) return undefined;
  return {
    x: node.position.x,
    y: node.position.y,
    width: node.size.width,
    height: node.size.height,
  };
}

/** @internal */
export function endpointPairKey(source: EdgeEndpoint, target: EdgeEndpoint): string {
  const identity = (endpoint: EdgeEndpoint) => JSON.stringify([endpoint.nodeId, endpoint.portId ?? null]);
  const a = identity(source);
  const b = identity(target);
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

/** @internal */
export function routeBoundsToWorldBounds(
  bounds: EdgeRouteBounds,
  sourceHandle: Point,
  targetHandle: Point,
): WorldBounds {
  const minX = clampFiniteCoordinate(Math.min(bounds.x, sourceHandle.x, targetHandle.x));
  const minY = clampFiniteCoordinate(Math.min(bounds.y, sourceHandle.y, targetHandle.y));
  const maxX = Math.max(minX, clampFiniteCoordinate(Math.max(bounds.x + bounds.width, sourceHandle.x, targetHandle.x)));
  const maxY = Math.max(
    minY,
    clampFiniteCoordinate(Math.max(bounds.y + bounds.height, sourceHandle.y, targetHandle.y)),
  );
  return { minX, minY, maxX, maxY };
}

/** @internal */
export function computeRoutedEdgeBounds(geometry: EdgeGeometry): WorldBounds {
  return routeBoundsToWorldBounds(geometry.bounds, geometry.sourceHandle, geometry.targetHandle);
}

/** @internal */
export function clampFiniteCoordinate(value: number): number {
  if (Number.isFinite(value)) return value === 0 ? 0 : value;
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  if (value === Number.NEGATIVE_INFINITY) return -Number.MAX_VALUE;
  return 0;
}

/** @internal */
export function createEdgeGeometry(
  sourceEndpoint: ResolvedEndpointGeometry,
  targetEndpoint: ResolvedEndpointGeometry,
  presentation: Readonly<Canvas2dEdgePresentation>,
  options: CreateEdgeGeometryOptions = {},
): EdgeGeometry {
  let route: EdgeRouteResult;
  let avoidDependency: AvoidRouteDependency | undefined;
  try {
    if (options.obstacleSet !== undefined || options.recordAvoidDependency) {
      const prepared = routeEdgeWithPreparedObstacles({
        strategy: presentation.path,
        source: sourceEndpoint.point,
        target: targetEndpoint.point,
        sourceNormal: sideNormal(sourceEndpoint.side),
        targetNormal: sideNormal(targetEndpoint.side),
        sourceBounds: options.sourceBounds,
        targetBounds: options.targetBounds,
        waypoints: options.waypoints,
        obstacleSet: options.obstacleSet,
        excludedObstacleIds: options.excludedObstacleIds,
        recordAvoidDependency: options.recordAvoidDependency,
        parallel:
          options.laneCount !== undefined && options.laneCount > 1
            ? { index: options.laneIndex ?? 0, count: options.laneCount }
            : undefined,
        isSelfLoop: options.isSelfLoop ?? false,
      });
      route = prepared.route;
      avoidDependency = prepared.avoidDependency;
    } else {
      route = routeEdge({
        strategy: presentation.path,
        source: sourceEndpoint.point,
        target: targetEndpoint.point,
        sourceNormal: sideNormal(sourceEndpoint.side),
        targetNormal: sideNormal(targetEndpoint.side),
        sourceBounds: options.sourceBounds,
        targetBounds: options.targetBounds,
        waypoints: options.waypoints,
        obstacles: options.obstacles,
        parallel:
          options.laneCount !== undefined && options.laneCount > 1
            ? { index: options.laneIndex ?? 0, count: options.laneCount }
            : undefined,
        isSelfLoop: options.isSelfLoop ?? false,
      });
    }
  } catch (error) {
    if (error instanceof EdgeRoutingError) {
      throw new RendererError(
        options.errorCode ?? 'INVALID_DOCUMENT_UPDATE',
        'Canvas 2D Edge Geometry must be finite.',
        {
          issue: 'NON_FINITE_EDGE_GEOMETRY',
        },
      );
    }
    throw error;
  }

  return {
    path: presentation.path,
    route,
    sourceHandle: route.sourceHandle,
    targetHandle: route.targetHandle,
    ...(presentation.label === undefined ? {} : { label: presentation.label }),
    labelPoint: route.labelPoint,
    bounds: route.bounds,
    ...(avoidDependency === undefined ? {} : { avoidDependency }),
  };
}

/** @internal */
export function isDefaultRoutedEdge(edge: CanvasEdge): boolean {
  return edge.source.nodeId === edge.target.nodeId || (edge.waypoints !== undefined && edge.waypoints.length > 0);
}

/** @internal */
export function createDefaultEdgeRoute(
  edge: CanvasEdge,
  nodesById: ReadonlyMap<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  ports: PortSnapshot,
  portsByNode?: PortsByNode,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): EdgeRouteResult {
  const isSelfLoop = edge.source.nodeId === edge.target.nodeId;
  const source = resolveEdgeEndpointGeometry(nodesById, ports, edge.source, 'source', edge.id, isSelfLoop, portsByNode);
  const target = resolveEdgeEndpointGeometry(nodesById, ports, edge.target, 'target', edge.id, isSelfLoop, portsByNode);
  const lookup = typeof nodesById === 'function' ? nodesById : (id: NodeId) => nodesById.get(id);
  const sourceNode = lookup(edge.source.nodeId);
  const targetNode = lookup(edge.target.nodeId);
  try {
    return routeEdge({
      strategy: isSelfLoop && (edge.waypoints === undefined || edge.waypoints.length === 0) ? 'orthogonal' : 'straight',
      source: source.point,
      target: target.point,
      sourceNormal: sideNormal(source.side),
      targetNormal: sideNormal(target.side),
      sourceBounds: sourceNode ? toBounds(sourceNode) : undefined,
      targetBounds: targetNode ? toBounds(targetNode) : undefined,
      waypoints: edge.waypoints,
      isSelfLoop,
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
  } catch (error) {
    if (error instanceof EdgeRoutingError) {
      throw new RendererError(errorCode, 'Canvas 2D Edge Geometry must be finite.', {
        issue: 'NON_FINITE_EDGE_GEOMETRY',
      });
    }
    throw error;
  }
}

/** @internal */
export function resolveEdgeEndpointHandles(
  edge: CanvasEdge,
  nodesById: ReadonlyMap<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  ports: PortSnapshot,
  edgeGeometries?: EdgeGeometries,
  portsByNode?: PortsByNode,
): Readonly<{ source: Point; target: Point }> {
  if (edgeGeometries) {
    const geometry = edgeGeometries.get(edge.id);
    if (!geometry) throw new Error('Accepted Edge Geometry is missing.');
    return { source: geometry.sourceHandle, target: geometry.targetHandle };
  }
  const route = createDefaultEdgeRoute(edge, nodesById, ports, portsByNode);
  return { source: route.sourceHandle, target: route.targetHandle };
}

/** @internal */
export function distanceToEdge(point: Point, geometry: EdgeGeometry): number {
  return distanceToEdgeRoute(point, geometry.route);
}

/** @internal */
export interface ResolvedInteractionPreview {
  readonly source: ResolvedEndpointGeometry;
  readonly target: ResolvedEndpointGeometry;
  readonly geometry: EdgeGeometry | undefined;
}

/** @internal */
export function resolveInteractionPreview(
  projection: ConnectionPreviewInteractionProjection | EdgeReconnectionInteractionProjection,
  baseline: CanvasSnapshot,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  getNode: (id: NodeId) => CanvasNode | undefined,
  getAllNodes: () => Iterable<CanvasNode>,
  path: Canvas2dEdgePath | undefined,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): ResolvedInteractionPreview {
  const nodesMap = new Map<NodeId, CanvasNode>();
  let source: ResolvedEndpointGeometry;
  let target: ResolvedEndpointGeometry;
  let sourceNode: CanvasNode | undefined;
  let targetNode: CanvasNode | undefined;

  if (projection.type === 'connection-preview') {
    sourceNode = getNode(projection.source.nodeId);
    if (sourceNode) nodesMap.set(sourceNode.id, sourceNode);
    targetNode = projection.target.type === 'none' ? undefined : getNode(projection.target.anchor.nodeId);
    if (targetNode) nodesMap.set(targetNode.id, targetNode);
    source = resolveConnectionAnchorGeometry(baseline, ports, projection.source, nodesMap, portsByNode);
    target =
      projection.target.type === 'none'
        ? { point: projection.pointerWorldPoint, side: oppositePortSide(source.side) }
        : resolveConnectionAnchorGeometry(baseline, ports, projection.target.anchor, nodesMap, portsByNode);
  } else {
    const fixedNode = getNode(projection.fixedAnchor.nodeId);
    if (fixedNode) nodesMap.set(fixedNode.id, fixedNode);
    const movingNode = projection.target.type === 'none' ? undefined : getNode(projection.target.anchor.nodeId);
    if (movingNode) nodesMap.set(movingNode.id, movingNode);
    const fixed = resolveConnectionAnchorGeometry(baseline, ports, projection.fixedAnchor, nodesMap, portsByNode);
    const moving: ResolvedEndpointGeometry =
      projection.target.type === 'none'
        ? { point: projection.pointerWorldPoint, side: oppositePortSide(fixed.side) }
        : resolveConnectionAnchorGeometry(baseline, ports, projection.target.anchor, nodesMap, portsByNode);
    source = projection.endpoint === 'source' ? moving : fixed;
    target = projection.endpoint === 'source' ? fixed : moving;
    sourceNode = projection.endpoint === 'source' ? movingNode : fixedNode;
    targetNode = projection.endpoint === 'source' ? fixedNode : movingNode;
  }

  let geometry: EdgeGeometry | undefined;
  if (path) {
    let obstacles: EdgeRouteObstacle[] | undefined;
    if (path === 'orthogonal-avoid') {
      obstacles = [];
      for (const node of getAllNodes()) {
        if (!node.size || node.id === sourceNode?.id || node.id === targetNode?.id) continue;
        obstacles.push({
          id: node.id,
          x: node.position.x,
          y: node.position.y,
          width: node.size.width,
          height: node.size.height,
        });
      }
    }
    geometry = createEdgeGeometry(
      source,
      target,
      { path },
      {
        sourceBounds: toNodeRouteBounds(sourceNode),
        targetBounds: toNodeRouteBounds(targetNode),
        obstacles,
        isSelfLoop: sourceNode !== undefined && targetNode !== undefined && sourceNode.id === targetNode.id,
        errorCode,
      },
    );
  }

  return { source, target, geometry };
}
