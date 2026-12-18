import {
  distanceToEdgeRoute,
  EdgeRoutingError,
  formatEdgeRouteArrowSvgPath,
  formatEdgeRouteSvgPath,
  routeEdge,
  type EdgeRouteBounds,
  type EdgeRouteObstacle,
  type EdgeRouteResult,
} from '@nodebraid/edge-routing';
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

import type { SvgEdgeConfig, SvgEdgePath, SvgEdgePresentation } from './contracts';
import type { ReadonlyEntityLookup } from './renderer-state';
import { resolveEdgeEndpointGeometry, type PortsByNode, type ResolvedEndpointGeometry } from './port-geometry';
import { SvgRendererError } from './svg-renderer-error';

export type EdgeLookup<Value> = Readonly<{ get(id: EdgeId): Value | undefined }>;
export type EdgePresentations = ReadonlyMap<EdgeId, Readonly<SvgEdgePresentation>>;
export type EdgeGeometries = EdgeLookup<EdgeGeometry>;
export type EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE' | 'INVALID_INTERACTION_PROJECTION';

export interface EdgeLaneInfo {
  readonly groupKey: string;
  readonly index: number;
  readonly count: number;
}

const SUPPORTED_EDGE_PATHS = new Set<SvgEdgePath>(['straight', 'orthogonal', 'bezier', 'orthogonal-avoid']);

export interface EdgeGeometry {
  readonly path: SvgEdgePath;
  readonly route: EdgeRouteResult;
  readonly pathData: string;
  readonly arrowData: string;
  readonly sourceHandle: Point;
  readonly targetHandle: Point;
  readonly label?: string;
  readonly labelPoint: Point;
  readonly bounds: EdgeRouteBounds;
}

export interface CreateEdgeGeometryOptions {
  readonly sourceBounds?: EdgeRouteBounds;
  readonly targetBounds?: EdgeRouteBounds;
  readonly waypoints?: readonly Point[];
  readonly obstacles?: readonly EdgeRouteObstacle[];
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

export function resolveEdgePresentations(
  snapshot: CanvasSnapshot,
  config: SvgEdgeConfig,
  assertActive?: () => void,
): EdgePresentations {
  return new Map(
    snapshot.edges.map((edge) => [edge.id, resolveSingleEdgePresentation(edge, config, assertActive)] as const),
  );
}

export function resolveIncrementalEdgePresentations(
  previous: EdgePresentations,
  changes: readonly GraphChange[],
  config: SvgEdgeConfig,
  assertActive?: () => void,
): { readonly presentations: EdgePresentations; readonly changedPresentationIds: ReadonlySet<EdgeId> } {
  let next: Map<EdgeId, Readonly<SvgEdgePresentation>> | undefined;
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
  config: SvgEdgeConfig,
  assertActive?: () => void,
): Readonly<SvgEdgePresentation> {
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
    !SUPPORTED_EDGE_PATHS.has(path as SvgEdgePath) ||
    (label !== undefined && typeof label !== 'string') ||
    keys.some((key) => key !== 'path' && key !== 'label')
  ) {
    invalidPresentation(edge.id);
  }
  return Object.freeze({ path: path as SvgEdgePath, ...(label === undefined ? {} : { label }) });
}

function invalidPresentation(edgeId: EdgeId): never {
  throw new SvgRendererError(
    'INVALID_EDGE_PRESENTATION',
    'Edge presentation must contain a supported path and optional plain-text label.',
    { edgeId },
  );
}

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

export function createEdgeGeometries(
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  presentations: EdgePresentations,
  portsByNode?: PortsByNode,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): Map<EdgeId, EdgeGeometry> {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const { lanes } = buildEdgeLaneMap(snapshot.edges);
  let cachedObstacles: readonly EdgeRouteObstacle[] | undefined;
  const getAllObstacles = (): readonly EdgeRouteObstacle[] => {
    cachedObstacles ??= collectObstacles(snapshot.nodes);
    return cachedObstacles;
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
        presentation.path === 'orthogonal-avoid' ? getAllObstacles() : undefined,
        errorCode,
      ),
    );
  }
  return result;
}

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
  let cachedObstacles: readonly EdgeRouteObstacle[] | undefined;
  const getAllObstacles = (): readonly EdgeRouteObstacle[] => {
    if (cachedObstacles === undefined) {
      cachedObstacles = getAllNodes ? collectObstacles(getAllNodes()) : [];
    }
    return cachedObstacles;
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
        presentation.path === 'orthogonal-avoid' ? getAllObstacles() : undefined,
        errorCode,
      ),
    );
  }
  return result;
}

export function createEdgeGeometryForEdge(
  edge: CanvasEdge,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode | undefined,
  presentation: Readonly<SvgEdgePresentation>,
  lane: Readonly<{ index: number; count: number }>,
  allObstacles?: readonly EdgeRouteObstacle[],
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): EdgeGeometry {
  const source = resolveEdgeEndpointGeometry(getNode, ports, edge.source, 'source', edge.id, true, portsByNode);
  const target = resolveEdgeEndpointGeometry(getNode, ports, edge.target, 'target', edge.id, true, portsByNode);
  const sourceNode = getNode(edge.source.nodeId)!;
  const targetNode = getNode(edge.target.nodeId)!;
  const sourceBounds = toBounds(sourceNode);
  const targetBounds = toBounds(targetNode);
  const isSelfLoop = edge.source.nodeId === edge.target.nodeId;
  const obstacles =
    presentation.path === 'orthogonal-avoid' && allObstacles !== undefined
      ? allObstacles.filter((obstacle) => obstacle.id !== sourceNode.id && obstacle.id !== targetNode.id)
      : undefined;
  return createEdgeGeometry(source, target, presentation, {
    sourceBounds,
    targetBounds,
    waypoints: edge.waypoints,
    obstacles,
    laneIndex: lane.index,
    laneCount: lane.count,
    isSelfLoop,
    errorCode,
  });
}

function collectObstacles(nodes: Iterable<CanvasNode>): readonly EdgeRouteObstacle[] {
  const obstacles: EdgeRouteObstacle[] = [];
  for (const node of nodes) {
    if (!node.size) continue;
    obstacles.push({
      id: node.id,
      x: node.position.x,
      y: node.position.y,
      width: node.size.width,
      height: node.size.height,
    });
  }
  return obstacles;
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

export function endpointPairKey(source: EdgeEndpoint, target: EdgeEndpoint): string {
  const identity = (endpoint: EdgeEndpoint) => JSON.stringify([endpoint.nodeId, endpoint.portId ?? null]);
  const a = identity(source),
    b = identity(target);
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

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

export function computeRoutedEdgeBounds(geometry: EdgeGeometry): WorldBounds {
  return routeBoundsToWorldBounds(geometry.bounds, geometry.sourceHandle, geometry.targetHandle);
}

function clampFiniteCoordinate(value: number): number {
  if (Number.isFinite(value)) return value === 0 ? 0 : value;
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  if (value === Number.NEGATIVE_INFINITY) return -Number.MAX_VALUE;
  return 0;
}

export function createEdgeGeometry(
  sourceEndpoint: ResolvedEndpointGeometry,
  targetEndpoint: ResolvedEndpointGeometry,
  presentation: Readonly<SvgEdgePresentation>,
  options: CreateEdgeGeometryOptions = {},
): EdgeGeometry {
  let route: EdgeRouteResult;
  try {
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
  } catch (error) {
    if (error instanceof EdgeRoutingError) {
      throw new RendererError(options.errorCode ?? 'INVALID_DOCUMENT_UPDATE', 'SVG Edge Geometry must be finite.', {
        issue: 'NON_FINITE_EDGE_GEOMETRY',
      });
    }
    throw error;
  }

  return {
    path: presentation.path,
    route,
    pathData: formatEdgeRouteSvgPath(route.segments),
    arrowData: formatEdgeRouteArrowSvgPath(route.arrow),
    sourceHandle: route.sourceHandle,
    targetHandle: route.targetHandle,
    ...(presentation.label === undefined ? {} : { label: presentation.label }),
    labelPoint: route.labelPoint,
    bounds: route.bounds,
  };
}

export function isDefaultRoutedEdge(edge: CanvasEdge): boolean {
  return edge.source.nodeId === edge.target.nodeId || (edge.waypoints !== undefined && edge.waypoints.length > 0);
}

export function createDefaultEdgeRoute(
  edge: CanvasEdge,
  nodesById: ReadonlyEntityLookup<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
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
      throw new RendererError(errorCode, 'SVG Edge Geometry must be finite.', {
        issue: 'NON_FINITE_EDGE_GEOMETRY',
      });
    }
    throw error;
  }
}

export function resolveEdgeEndpointHandles(
  edge: CanvasEdge,
  nodesById: ReadonlyEntityLookup<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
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

export function distanceToEdge(point: Point, geometry: EdgeGeometry): number {
  return distanceToEdgeRoute(point, geometry.route);
}
