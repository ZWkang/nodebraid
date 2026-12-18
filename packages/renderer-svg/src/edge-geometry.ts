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
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeEndpoint, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';

import type { SvgEdgeConfig, SvgEdgePath, SvgEdgePresentation } from './contracts';
import { resolveEdgeEndpointPoint } from './port-geometry';
import { SvgRendererError } from './svg-renderer-error';

export type EdgePresentations = ReadonlyMap<EdgeId, Readonly<SvgEdgePresentation>>;
export type EdgeGeometries = ReadonlyMap<EdgeId, EdgeGeometry>;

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

export function resolveEdgePresentations(
  snapshot: CanvasSnapshot,
  config: SvgEdgeConfig,
  assertActive?: () => void,
): EdgePresentations {
  return new Map(
    snapshot.edges.map((edge) => {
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
      return [
        edge.id,
        Object.freeze({ path: path as SvgEdgePath, ...(label === undefined ? {} : { label }) }),
      ] as const;
    }),
  );
}

function invalidPresentation(edgeId: EdgeId): never {
  throw new SvgRendererError(
    'INVALID_EDGE_PRESENTATION',
    'Edge presentation must contain a supported path and optional plain-text label.',
    { edgeId },
  );
}

export type EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE' | 'INVALID_INTERACTION_PROJECTION';

export function createEdgeGeometries(
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  presentations: EdgePresentations,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): EdgeGeometries {
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const allObstacles: readonly EdgeRouteObstacle[] = snapshot.nodes.flatMap((node) =>
    node.size
      ? [
          {
            id: node.id,
            x: node.position.x,
            y: node.position.y,
            width: node.size.width,
            height: node.size.height,
          },
        ]
      : [],
  );

  const groups = new Map<string, EdgeId[]>();
  for (const edge of snapshot.edges) {
    const key = endpointPair(edge.source, edge.target);
    const group = groups.get(key);
    if (group) group.push(edge.id);
    else groups.set(key, [edge.id]);
  }
  const lanes = new Map<EdgeId, { index: number; count: number }>();
  for (const group of groups.values()) {
    group.forEach((id, index) => lanes.set(id, { index, count: group.length }));
  }

  const result = new Map<EdgeId, EdgeGeometry>();
  for (const edge of snapshot.edges) {
    const source = resolveEdgeEndpointPoint(nodes, ports, edge.source, 'source', edge.id, true);
    const target = resolveEdgeEndpointPoint(nodes, ports, edge.target, 'target', edge.id, true);
    const lane = lanes.get(edge.id)!;
    const presentation = presentations.get(edge.id);
    if (!presentation) throw new Error('Accepted Edge presentation is missing.');
    const sourceNode = nodes.get(edge.source.nodeId)!;
    const targetNode = nodes.get(edge.target.nodeId)!;
    const sourceBounds = toBounds(sourceNode);
    const targetBounds = toBounds(targetNode);
    const isSelfLoop = edge.source.nodeId === edge.target.nodeId;
    const obstacles =
      presentation.path === 'orthogonal-avoid'
        ? allObstacles.filter((obstacle) => obstacle.id !== sourceNode.id && obstacle.id !== targetNode.id)
        : undefined;
    result.set(
      edge.id,
      createEdgeGeometry(source, target, presentation, {
        sourceBounds,
        targetBounds,
        waypoints: edge.waypoints,
        obstacles,
        laneIndex: lane.index,
        laneCount: lane.count,
        isSelfLoop,
        errorCode,
      }),
    );
  }
  return result;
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

function endpointPair(source: EdgeEndpoint, target: EdgeEndpoint): string {
  const identity = (endpoint: EdgeEndpoint) => JSON.stringify([endpoint.nodeId, endpoint.portId ?? null]);
  const a = identity(source),
    b = identity(target);
  return JSON.stringify(a < b ? [a, b] : [b, a]);
}

export function createEdgeGeometry(
  source: Point,
  target: Point,
  presentation: Readonly<SvgEdgePresentation>,
  options: CreateEdgeGeometryOptions = {},
): EdgeGeometry {
  let route: EdgeRouteResult;
  try {
    route = routeEdge({
      strategy: presentation.path,
      source,
      target,
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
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
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
): EdgeRouteResult {
  const isSelfLoop = edge.source.nodeId === edge.target.nodeId;
  const source = resolveEdgeEndpointPoint(nodesById, ports, edge.source, 'source', edge.id, isSelfLoop);
  const target = resolveEdgeEndpointPoint(nodesById, ports, edge.target, 'target', edge.id, isSelfLoop);
  const sourceNode = nodesById.get(edge.source.nodeId);
  const targetNode = nodesById.get(edge.target.nodeId);
  try {
    return routeEdge({
      strategy: isSelfLoop && (edge.waypoints === undefined || edge.waypoints.length === 0) ? 'orthogonal' : 'straight',
      source,
      target,
      sourceNormal: { x: 1, y: 0 },
      targetNormal: { x: -1, y: 0 },
      sourceBounds: sourceNode ? toBounds(sourceNode) : undefined,
      targetBounds: targetNode ? toBounds(targetNode) : undefined,
      waypoints: edge.waypoints,
      isSelfLoop,
      arrowLength: 0,
      arrowHalfWidth: 0,
    });
  } catch (error) {
    if (error instanceof EdgeRoutingError) {
      throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Edge Geometry must be finite.', {
        issue: 'NON_FINITE_EDGE_GEOMETRY',
      });
    }
    throw error;
  }
}

export function resolveEdgeEndpointHandles(
  edge: CanvasEdge,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  edgeGeometries?: EdgeGeometries,
): Readonly<{ source: Point; target: Point }> {
  if (edgeGeometries) {
    const geometry = edgeGeometries.get(edge.id);
    if (!geometry) throw new Error('Accepted Edge Geometry is missing.');
    return { source: geometry.sourceHandle, target: geometry.targetHandle };
  }
  const route = createDefaultEdgeRoute(edge, nodesById, ports);
  return { source: route.sourceHandle, target: route.targetHandle };
}

export function distanceToEdge(point: Point, geometry: EdgeGeometry): number {
  return distanceToEdgeRoute(point, geometry.route);
}
