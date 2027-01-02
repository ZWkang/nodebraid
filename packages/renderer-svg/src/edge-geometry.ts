import {
  distanceToEdgeRoute,
  EdgeRoutingError,
  formatEdgeRouteArrowSvgPath,
  formatEdgeRouteSvgPath,
  routeEdge,
  type EdgeRouteArrow,
  type EdgeRouteBounds,
  type EdgeRouteObstacle,
  type EdgeRoutePoint,
  type EdgeRouteResult,
  type EdgeRouteSegment,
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

import type { SvgEdgeArrow, SvgEdgeConfig, SvgEdgeLabelStyle, SvgEdgePath, SvgEdgePresentation } from './contracts';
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
const SUPPORTED_EDGE_ARROWS = new Set<SvgEdgeArrow>(['none', 'end', 'start', 'both']);
const EDGE_PRESENTATION_KEYS = new Set<PropertyKey>(['path', 'label', 'dashed', 'animated', 'arrow', 'labelStyle']);
const EDGE_LABEL_STYLE_KEYS = new Set<PropertyKey>(['pill', 'maxLines', 'className']);
const DEFAULT_START_ARROW_LENGTH = 10;
const DEFAULT_START_ARROW_HALF_WIDTH = 5;

export interface EdgeGeometry {
  readonly path: SvgEdgePath;
  readonly route: EdgeRouteResult;
  readonly pathData: string;
  readonly arrowData: string;
  readonly startArrow?: EdgeRouteArrow;
  readonly startArrowData?: string;
  readonly arrow?: SvgEdgeArrow;
  readonly dashed?: boolean | string;
  readonly animated?: boolean;
  readonly labelStyle?: SvgEdgeLabelStyle;
  readonly sourceHandle: Point;
  readonly targetHandle: Point;
  readonly label?: string;
  readonly labelPoint: Point;
  readonly bounds: EdgeRouteBounds;
  readonly avoidDependency?: AvoidRouteDependency;
}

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
  const dashed: unknown = Reflect.get(value, 'dashed');
  assertActive?.();
  const animated: unknown = Reflect.get(value, 'animated');
  assertActive?.();
  const arrow: unknown = Reflect.get(value, 'arrow');
  assertActive?.();
  const rawLabelStyle: unknown = Reflect.get(value, 'labelStyle');
  assertActive?.();
  const keys = Reflect.ownKeys(value);
  assertActive?.();
  if (
    typeof path !== 'string' ||
    !SUPPORTED_EDGE_PATHS.has(path as SvgEdgePath) ||
    (label !== undefined && typeof label !== 'string') ||
    (dashed !== undefined &&
      typeof dashed !== 'boolean' &&
      (typeof dashed !== 'string' || dashed.trim().length === 0)) ||
    (animated !== undefined && typeof animated !== 'boolean') ||
    (arrow !== undefined && (typeof arrow !== 'string' || !SUPPORTED_EDGE_ARROWS.has(arrow as SvgEdgeArrow))) ||
    keys.some((key) => !EDGE_PRESENTATION_KEYS.has(key))
  ) {
    invalidPresentation(edge.id);
  }
  let labelStyle: SvgEdgeLabelStyle | undefined;
  if (rawLabelStyle !== undefined) {
    if (typeof rawLabelStyle !== 'object' || rawLabelStyle === null || Array.isArray(rawLabelStyle)) {
      invalidPresentation(edge.id);
    }
    const pill: unknown = Reflect.get(rawLabelStyle, 'pill');
    assertActive?.();
    const maxLines: unknown = Reflect.get(rawLabelStyle, 'maxLines');
    assertActive?.();
    const className: unknown = Reflect.get(rawLabelStyle, 'className');
    assertActive?.();
    const styleKeys = Reflect.ownKeys(rawLabelStyle);
    assertActive?.();
    if (
      (pill !== undefined && typeof pill !== 'boolean') ||
      (maxLines !== undefined && (typeof maxLines !== 'number' || !Number.isSafeInteger(maxLines) || maxLines < 1)) ||
      (className !== undefined && (typeof className !== 'string' || className.trim().length === 0)) ||
      styleKeys.some((key) => !EDGE_LABEL_STYLE_KEYS.has(key))
    ) {
      invalidPresentation(edge.id);
    }
    labelStyle = Object.freeze({
      ...(pill === undefined ? {} : { pill }),
      ...(maxLines === undefined ? {} : { maxLines }),
      ...(className === undefined ? {} : { className }),
    });
  }
  return Object.freeze({
    path: path as SvgEdgePath,
    ...(label === undefined ? {} : { label }),
    ...(dashed === undefined ? {} : { dashed }),
    ...(animated === undefined ? {} : { animated }),
    ...(arrow === undefined ? {} : { arrow: arrow as SvgEdgeArrow }),
    ...(labelStyle === undefined ? {} : { labelStyle }),
  });
}

function invalidPresentation(edgeId: EdgeId): never {
  throw new SvgRendererError(
    'INVALID_EDGE_PRESENTATION',
    'Edge presentation must contain a supported path and valid optional label, arrow, dashed, animated, or labelStyle.',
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

export function createEdgeGeometryForEdge(
  edge: CanvasEdge,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode | undefined,
  presentation: Readonly<SvgEdgePresentation>,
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
  const arrowMode = presentation.arrow ?? 'end';
  const suppressEndArrow = arrowMode === 'none' || arrowMode === 'start';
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
        ...(suppressEndArrow ? { arrowLength: 0, arrowHalfWidth: 0 } : {}),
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
        ...(suppressEndArrow ? { arrowLength: 0, arrowHalfWidth: 0 } : {}),
      });
    }
  } catch (error) {
    if (error instanceof EdgeRoutingError) {
      throw new RendererError(options.errorCode ?? 'INVALID_DOCUMENT_UPDATE', 'SVG Edge Geometry must be finite.', {
        issue: 'NON_FINITE_EDGE_GEOMETRY',
      });
    }
    throw error;
  }

  let startArrow: EdgeRouteArrow | undefined;
  let startArrowData: string | undefined;
  let bounds = route.bounds;
  if (arrowMode === 'start' || arrowMode === 'both') {
    const computedStartArrow = computeStartArrow(
      route.segments,
      sourceEndpoint.point,
      sideNormal(sourceEndpoint.side),
      DEFAULT_START_ARROW_LENGTH,
      DEFAULT_START_ARROW_HALF_WIDTH,
    );
    if (!computedStartArrow) {
      throw new RendererError(options.errorCode ?? 'INVALID_DOCUMENT_UPDATE', 'SVG Edge Geometry must be finite.', {
        issue: 'NON_FINITE_EDGE_GEOMETRY',
      });
    }
    startArrow = computedStartArrow;
    startArrowData = formatEdgeRouteArrowSvgPath(computedStartArrow);
    bounds = includeArrowInBounds(bounds, computedStartArrow);
  }

  return {
    path: presentation.path,
    route,
    pathData: formatEdgeRouteSvgPath(route.segments),
    arrowData: formatEdgeRouteArrowSvgPath(route.arrow),
    ...(startArrow === undefined ? {} : { startArrow }),
    ...(startArrowData === undefined ? {} : { startArrowData }),
    ...(presentation.arrow === undefined ? {} : { arrow: presentation.arrow }),
    ...(presentation.dashed === undefined ? {} : { dashed: presentation.dashed }),
    ...(presentation.animated === undefined ? {} : { animated: presentation.animated }),
    ...(presentation.labelStyle === undefined ? {} : { labelStyle: presentation.labelStyle }),
    sourceHandle: route.sourceHandle,
    targetHandle: route.targetHandle,
    ...(presentation.label === undefined ? {} : { label: presentation.label }),
    labelPoint: route.labelPoint,
    bounds,
    ...(avoidDependency === undefined ? {} : { avoidDependency }),
  };
}

/** @internal Computes an arrow polygon whose tip sits at `source` pointing backwards along the first segment. */
export function computeStartArrow(
  segments: readonly EdgeRouteSegment[],
  source: EdgeRoutePoint,
  sourceNormal: EdgeRoutePoint,
  arrowLength: number,
  arrowHalfWidth: number,
): EdgeRouteArrow | null {
  let ux = 0;
  let uy = 0;
  let hasDirection = false;

  const tryVector = (dx: number, dy: number): boolean => {
    const scale = Math.max(Math.abs(dx), Math.abs(dy));
    if (!Number.isFinite(scale) || scale === 0) return false;
    const nx = dx / scale;
    const ny = dy / scale;
    const length = Math.hypot(nx, ny);
    if (!Number.isFinite(length) || length === 0) return false;
    ux = nx / length;
    uy = ny / length;
    hasDirection = true;
    return true;
  };

  const tryDirection = (from: EdgeRoutePoint, to: EdgeRoutePoint): boolean => {
    let dx = from.x - to.x;
    let dy = from.y - to.y;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
      dx = from.x / 2 - to.x / 2;
      dy = from.y / 2 - to.y / 2;
    }
    return tryVector(dx, dy);
  };

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!;
    if (segment.kind === 'line') {
      if (tryDirection(segment.start, segment.end)) break;
    } else {
      if (
        tryDirection(segment.start, segment.control1) ||
        tryDirection(segment.start, segment.control2) ||
        tryDirection(segment.start, segment.end)
      ) {
        break;
      }
    }
  }

  if (!hasDirection && !tryVector(-sourceNormal.x, -sourceNormal.y)) {
    ux = -1;
    uy = 0;
  }

  const baseX = source.x - ux * arrowLength;
  const baseY = source.y - uy * arrowLength;
  const leftX = baseX + uy * arrowHalfWidth;
  const leftY = baseY - ux * arrowHalfWidth;
  const rightX = baseX - uy * arrowHalfWidth;
  const rightY = baseY + ux * arrowHalfWidth;
  if (
    !Number.isFinite(source.x) ||
    !Number.isFinite(source.y) ||
    !Number.isFinite(leftX) ||
    !Number.isFinite(leftY) ||
    !Number.isFinite(rightX) ||
    !Number.isFinite(rightY)
  ) {
    return null;
  }
  return Object.freeze({
    tip: Object.freeze({ x: source.x === 0 ? 0 : source.x, y: source.y === 0 ? 0 : source.y }),
    left: Object.freeze({ x: leftX === 0 ? 0 : leftX, y: leftY === 0 ? 0 : leftY }),
    right: Object.freeze({ x: rightX === 0 ? 0 : rightX, y: rightY === 0 ? 0 : rightY }),
  });
}

function includeArrowInBounds(bounds: EdgeRouteBounds, arrow: EdgeRouteArrow): EdgeRouteBounds {
  const minX = Math.min(bounds.x, arrow.tip.x, arrow.left.x, arrow.right.x);
  const minY = Math.min(bounds.y, arrow.tip.y, arrow.left.y, arrow.right.y);
  const maxX = Math.max(bounds.x + bounds.width, arrow.tip.x, arrow.left.x, arrow.right.x);
  const maxY = Math.max(bounds.y + bounds.height, arrow.tip.y, arrow.left.y, arrow.right.y);
  return Object.freeze({
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  });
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
  const routeDistance = distanceToEdgeRoute(point, geometry.route);
  if (geometry.startArrow === undefined) return routeDistance;
  return Math.min(routeDistance, distanceToEdgeRoute(point, { segments: [], arrow: geometry.startArrow }));
}
