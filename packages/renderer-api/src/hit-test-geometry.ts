import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import type { ScreenPoint, SessionSnapshot } from '@nodebraid/session-api';

import type { HitResult, ResizeHandle } from './contracts';
import { compareNodePaintOrder, getNodeDepth, isContainerNode, type NodeHierarchy } from './node-hierarchy';
import { RendererError } from './renderer-error';

/** @internal */
export interface HitTestWorldBounds {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

/** @internal */
export interface HitTestRouteBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** @internal */
export interface HitTestSpatialQuery<Id extends string> {
  queryPoint(point: Point, tolerance: number): readonly Id[];
  queryRect(bounds: HitTestWorldBounds): readonly Id[];
}

/** @internal */
export interface HitTestPortGeometry {
  readonly nodeId: NodeId;
  readonly portId: string;
  readonly role: 'source' | 'target';
  readonly worldPoint: Point;
}

/** @internal */
export interface HitTestEdgeEndpointHandles {
  readonly source: Point;
  readonly target: Point;
}

/** @internal Backend-neutral geometric hit-test scene shared by SVG and Canvas 2D providers. */
export interface HitTestGeometryScene {
  readonly getNode: (id: NodeId) => CanvasNode | undefined;
  readonly getEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly nodeSpatial: HitTestSpatialQuery<NodeId>;
  readonly edgeSpatial: HitTestSpatialQuery<EdgeId>;
  readonly sessionSnapshot: SessionSnapshot;
  /** Pre-built selection set from the renderer's projection index to avoid O(selected) Set allocations per hitTest. */
  readonly selectedEdgeIdSet?: ReadonlySet<EdgeId>;
  readonly edgeHitTolerance: number;
  readonly connectionAnchorHitTolerance: number;
  readonly includeEdgeEndpoints: boolean;
  readonly includeEdgeWaypoints: boolean;
  readonly includeResizeHandles: boolean;
  readonly hierarchy: NodeHierarchy;
  readonly getNodePorts: (node: CanvasNode) => readonly HitTestPortGeometry[];
  readonly resolveEdgeEndpointHandles: (edge: CanvasEdge) => HitTestEdgeEndpointHandles;
  readonly hasEdgeGeometries: boolean;
  readonly getEdgeGeometryBounds?: (edgeId: EdgeId) => HitTestRouteBounds | undefined;
  readonly distanceToEdgeGeometry?: (edgeId: EdgeId, worldPoint: Point) => number;
  readonly isDefaultRoutedEdge: (edge: CanvasEdge) => boolean;
  readonly distanceToDefaultRoutedEdge: (
    edge: CanvasEdge,
    worldPoint: Point,
    worldTolerance: number,
    canBoundsFilter: boolean,
  ) => number;
  readonly resolveStraightEdgeEndpoints: (edge: CanvasEdge) => Readonly<{ source: Point; target: Point }>;
}

const ALL_WORLD_BOUNDS: HitTestWorldBounds = {
  minX: -Number.MAX_VALUE,
  minY: -Number.MAX_VALUE,
  maxX: Number.MAX_VALUE,
  maxY: Number.MAX_VALUE,
};

/** @internal */
export function showsEdgeEndpoints(interaction: InteractionProjection | null): boolean {
  return interaction === null || interaction.type === 'viewport-pan' || interaction.type === 'node-drag';
}

/** @internal */
export function showsEdgeWaypoints(interaction: InteractionProjection | null): boolean {
  return (
    interaction === null ||
    interaction.type === 'viewport-pan' ||
    interaction.type === 'node-drag' ||
    interaction.type === 'edge-waypoint-drag'
  );
}

/** @internal */
export function showsResizeHandles(interaction: InteractionProjection | null): boolean {
  return interaction === null || interaction.type === 'node-resize';
}

/** @internal Pure geometric hit-test shared across SVG and Canvas 2D renderers. */
export function hitTestGeometryScene(
  capturedPoint: Readonly<{ x: number; y: number }>,
  targetSize: Size,
  scene: HitTestGeometryScene,
): HitResult | null {
  if (
    capturedPoint.x < 0 ||
    capturedPoint.y < 0 ||
    capturedPoint.x >= targetSize.width ||
    capturedPoint.y >= targetSize.height
  ) {
    return null;
  }

  const {
    getNode,
    getEdge,
    nodeSpatial,
    edgeSpatial,
    sessionSnapshot,
    selectedEdgeIdSet,
    edgeHitTolerance,
    connectionAnchorHitTolerance,
    includeEdgeEndpoints,
    includeEdgeWaypoints,
    includeResizeHandles,
    hierarchy,
    getNodePorts,
    resolveEdgeEndpointHandles,
    hasEdgeGeometries,
    getEdgeGeometryBounds,
    distanceToEdgeGeometry,
    isDefaultRoutedEdge,
    distanceToDefaultRoutedEdge,
    resolveStraightEdgeEndpoints,
  } = scene;

  const viewport = sessionSnapshot.viewport;
  const worldPoint = {
    x: screenToWorldAxis(capturedPoint.x, viewport.x, viewport.zoom),
    y: screenToWorldAxis(capturedPoint.y, viewport.y, viewport.zoom),
  };

  let bestHandleHit: HitResult | undefined;
  let bestHandleDistance = Number.POSITIVE_INFINITY;
  const handleWorldTolerance = broadPhaseWorldTolerance(connectionAnchorHitTolerance, viewport.zoom, worldPoint);
  const rawHandleNodeCandidates = queryPointCandidates(nodeSpatial, worldPoint, handleWorldTolerance);
  const handleNodeCandidates =
    hierarchy.hasNesting && rawHandleNodeCandidates.length > 1
      ? [...rawHandleNodeCandidates].sort((left, right) => compareNodePaintOrder(left, right, hierarchy))
      : rawHandleNodeCandidates;

  for (let index = handleNodeCandidates.length - 1; index >= 0; index -= 1) {
    const node = getNode(handleNodeCandidates[index]!);
    if (!node?.size || node.size.width <= 0 || node.size.height <= 0) continue;
    const portGeometries = getNodePorts(node);
    for (let portIndex = portGeometries.length - 1; portIndex >= 0; portIndex -= 1) {
      const geometry = portGeometries[portIndex];
      if (!geometry) continue;
      const portScreenPoint = {
        x: worldToScreenAxis(geometry.worldPoint.x, viewport.zoom, viewport.x),
        y: worldToScreenAxis(geometry.worldPoint.y, viewport.zoom, viewport.y),
      };
      const distance = Math.hypot(capturedPoint.x - portScreenPoint.x, capturedPoint.y - portScreenPoint.y);
      if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
        bestHandleHit = {
          type: 'port',
          nodeId: geometry.nodeId,
          portId: geometry.portId,
          role: geometry.role,
          worldPoint,
        };
        bestHandleDistance = distance;
      }
    }
    if (portGeometries.length > 0) continue;
    for (const role of ['source', 'target'] as const) {
      const anchorWorldPoint = {
        x: role === 'source' ? node.position.x + node.size.width : node.position.x,
        y: node.position.y + node.size.height / 2,
      };
      const anchorScreenPoint = {
        x: worldToScreenAxis(anchorWorldPoint.x, viewport.zoom, viewport.x),
        y: worldToScreenAxis(anchorWorldPoint.y, viewport.zoom, viewport.y),
      };
      const distance = Math.hypot(capturedPoint.x - anchorScreenPoint.x, capturedPoint.y - anchorScreenPoint.y);
      if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
        bestHandleHit = { type: 'connection-anchor', nodeId: node.id, role, worldPoint };
        bestHandleDistance = distance;
      }
    }
  }

  const selectedEdgeIds = sessionSnapshot.selection.edgeIds;
  let selectedHandleCandidateEdgeIds: readonly EdgeId[] | undefined;
  const resolveSelectedHandleCandidateEdgeIds = (): readonly EdgeId[] => {
    if (selectedHandleCandidateEdgeIds !== undefined) return selectedHandleCandidateEdgeIds;
    if (selectedEdgeIds.length <= 16) {
      selectedHandleCandidateEdgeIds = selectedEdgeIds;
      return selectedHandleCandidateEdgeIds;
    }
    const selectedSet = selectedEdgeIdSet ?? new Set<EdgeId>(selectedEdgeIds);
    const spatialCandidates = queryPointCandidates(edgeSpatial, worldPoint, handleWorldTolerance);
    const filtered: EdgeId[] = [];
    for (let index = 0; index < spatialCandidates.length; index += 1) {
      const edgeId = spatialCandidates[index]!;
      if (selectedSet.has(edgeId)) filtered.push(edgeId);
    }
    selectedHandleCandidateEdgeIds = filtered;
    return selectedHandleCandidateEdgeIds;
  };

  if (includeEdgeEndpoints && selectedEdgeIds.length > 0) {
    const candidateEdgeIds = resolveSelectedHandleCandidateEdgeIds();
    for (let index = candidateEdgeIds.length - 1; index >= 0; index -= 1) {
      const edge = getEdge(candidateEdgeIds[index]!);
      if (!edge) continue;
      const handles = resolveEdgeEndpointHandles(edge);
      for (const endpoint of ['target', 'source'] as const) {
        const handlePoint = endpoint === 'source' ? handles.source : handles.target;
        const handleScreenPoint = {
          x: worldToScreenAxis(handlePoint.x, viewport.zoom, viewport.x),
          y: worldToScreenAxis(handlePoint.y, viewport.zoom, viewport.y),
        };
        const distance = Math.hypot(capturedPoint.x - handleScreenPoint.x, capturedPoint.y - handleScreenPoint.y);
        if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
          bestHandleHit = { type: 'edge-endpoint', edgeId: edge.id, endpoint, worldPoint };
          bestHandleDistance = distance;
        }
      }
    }
  }

  if (includeEdgeWaypoints && selectedEdgeIds.length > 0) {
    const candidateEdgeIds = resolveSelectedHandleCandidateEdgeIds();
    for (let index = candidateEdgeIds.length - 1; index >= 0; index -= 1) {
      const edge = getEdge(candidateEdgeIds[index]!);
      if (!edge?.waypoints || edge.waypoints.length === 0) continue;
      for (let wpIndex = edge.waypoints.length - 1; wpIndex >= 0; wpIndex -= 1) {
        const wp = edge.waypoints[wpIndex]!;
        const wpScreenPoint = {
          x: worldToScreenAxis(wp.x, viewport.zoom, viewport.x),
          y: worldToScreenAxis(wp.y, viewport.zoom, viewport.y),
        };
        const distance = Math.hypot(capturedPoint.x - wpScreenPoint.x, capturedPoint.y - wpScreenPoint.y);
        if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
          bestHandleHit = { type: 'edge-waypoint', edgeId: edge.id, index: wpIndex, worldPoint };
          bestHandleDistance = distance;
        }
      }
    }
  }

  if (
    includeResizeHandles &&
    sessionSnapshot.selection.nodeIds.length === 1 &&
    sessionSnapshot.selection.edgeIds.length === 0
  ) {
    const node = getNode(sessionSnapshot.selection.nodeIds[0]!);
    if (node?.size && node.size.width > 0 && node.size.height > 0) {
      const corners: readonly (readonly [ResizeHandle, number, number])[] = [
        ['nw', node.position.x, node.position.y],
        ['ne', node.position.x + node.size.width, node.position.y],
        ['se', node.position.x + node.size.width, node.position.y + node.size.height],
        ['sw', node.position.x, node.position.y + node.size.height],
      ];
      for (const [handle, hx, hy] of corners) {
        const handleScreenPoint = {
          x: worldToScreenAxis(hx, viewport.zoom, viewport.x),
          y: worldToScreenAxis(hy, viewport.zoom, viewport.y),
        };
        const distance = Math.hypot(capturedPoint.x - handleScreenPoint.x, capturedPoint.y - handleScreenPoint.y);
        if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
          bestHandleHit = { type: 'resize-handle', nodeId: node.id, handle, worldPoint };
          bestHandleDistance = distance;
        }
      }
    }
  }

  if (bestHandleHit) return bestHandleHit;

  const nodeCandidates = queryPointCandidates(nodeSpatial, worldPoint, 0);
  let bestLeafId: NodeId | undefined;
  let bestLeafDepth = -1;
  let bestContainerId: NodeId | undefined;
  let bestContainerDepth = -1;
  for (let index = nodeCandidates.length - 1; index >= 0; index -= 1) {
    const node = getNode(nodeCandidates[index]!);
    if (!node?.size) continue;
    if (
      worldPoint.x >= node.position.x &&
      worldPoint.x <= node.position.x + node.size.width &&
      worldPoint.y >= node.position.y &&
      worldPoint.y <= node.position.y + node.size.height
    ) {
      if (!hierarchy.hasNesting) {
        return { type: 'node', nodeId: node.id, worldPoint };
      }
      const depth = getNodeDepth(hierarchy, node.id);
      if (isContainerNode(hierarchy, node.id)) {
        if (bestContainerId === undefined || depth > bestContainerDepth) {
          bestContainerId = node.id;
          bestContainerDepth = depth;
        }
      } else if (bestLeafId === undefined || depth > bestLeafDepth) {
        bestLeafId = node.id;
        bestLeafDepth = depth;
      }
    }
  }
  if (bestLeafId !== undefined) {
    return { type: 'node', nodeId: bestLeafId, worldPoint };
  }

  const edgeWorldTolerance = broadPhaseWorldTolerance(edgeHitTolerance, viewport.zoom, worldPoint);
  const edgeCandidates = queryPointCandidates(edgeSpatial, worldPoint, edgeWorldTolerance);
  const worldTolerance =
    viewport.zoom > 0
      ? Math.max(edgeWorldTolerance, edgeHitTolerance / viewport.zoom + 1e-6)
      : Number.POSITIVE_INFINITY;
  const canBoundsFilter =
    Number.isFinite(worldPoint.x) && Number.isFinite(worldPoint.y) && Number.isFinite(worldTolerance);

  if (hasEdgeGeometries && getEdgeGeometryBounds && distanceToEdgeGeometry) {
    let nearest: HitResult | undefined;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let index = edgeCandidates.length - 1; index >= 0; index -= 1) {
      const edgeId = edgeCandidates[index]!;
      const bounds = getEdgeGeometryBounds(edgeId);
      if (!bounds) throw new Error('Accepted Edge Geometry is missing.');
      if (canBoundsFilter && !pointWithinExpandedBounds(worldPoint, bounds, worldTolerance)) continue;
      const distance = distanceToEdgeGeometry(edgeId, worldPoint) * viewport.zoom;
      if (distance <= edgeHitTolerance && distance < nearestDistance) {
        nearestDistance = distance;
        nearest = { type: 'edge', edgeId, worldPoint };
      }
    }
    if (nearest) return nearest;
    return bestContainerId !== undefined
      ? { type: 'node', nodeId: bestContainerId, worldPoint }
      : { type: 'canvas', worldPoint };
  }

  for (let index = edgeCandidates.length - 1; index >= 0; index -= 1) {
    const edge = getEdge(edgeCandidates[index]!);
    if (!edge) continue;
    if (isDefaultRoutedEdge(edge)) {
      const distance = distanceToDefaultRoutedEdge(edge, worldPoint, worldTolerance, canBoundsFilter);
      if (distance * viewport.zoom <= edgeHitTolerance) {
        return { type: 'edge', edgeId: edge.id, worldPoint };
      }
      continue;
    }
    const { source, target } = resolveStraightEdgeEndpoints(edge);
    if (distanceToProjectedSegment(capturedPoint, source, target, viewport) <= edgeHitTolerance) {
      return { type: 'edge', edgeId: edge.id, worldPoint };
    }
  }

  return bestContainerId !== undefined
    ? { type: 'node', nodeId: bestContainerId, worldPoint }
    : { type: 'canvas', worldPoint };
}

/** @internal */
export function pointWithinExpandedBounds(
  point: Readonly<{ x: number; y: number }>,
  bounds: HitTestRouteBounds,
  padding: number,
): boolean {
  return (
    point.x >= bounds.x - padding &&
    point.x <= bounds.x + bounds.width + padding &&
    point.y >= bounds.y - padding &&
    point.y <= bounds.y + bounds.height + padding
  );
}

/** @internal */
export function captureScreenPoint(point: ScreenPoint, rendererLabel: string): Readonly<{ x: number; y: number }> {
  if (!isRecord(point)) {
    throw new RendererError('INVALID_SCREEN_POINT', `${rendererLabel} Screen Point x must be finite.`, {
      field: 'x',
    });
  }
  const x = point.x;
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw new RendererError('INVALID_SCREEN_POINT', `${rendererLabel} Screen Point x must be finite.`, {
      field: 'x',
    });
  }
  const y = point.y;
  if (typeof y !== 'number' || !Number.isFinite(y)) {
    throw new RendererError('INVALID_SCREEN_POINT', `${rendererLabel} Screen Point y must be finite.`, {
      field: 'y',
    });
  }
  return { x, y };
}

/** @internal */
export function screenToWorldAxis(screen: number, offset: number, zoom: number): number {
  const diff = screen - offset;
  if (Number.isFinite(diff) || !Number.isFinite(screen) || !Number.isFinite(offset)) {
    return diff / zoom;
  }
  return screen / zoom - offset / zoom;
}

/** @internal */
export function worldToScreenAxis(world: number, zoom: number, offset: number): number {
  const product = world * zoom;
  if (Number.isFinite(product) || !Number.isFinite(world) || !Number.isFinite(zoom) || !Number.isFinite(offset)) {
    return product + offset;
  }
  const halfProduct = Math.abs(world) >= zoom ? (world / 2) * zoom : world * (zoom / 2);
  return (halfProduct + offset / 2) * 2;
}

function queryPointCandidates<Id extends string>(
  spatial: HitTestSpatialQuery<Id>,
  worldPoint: Point,
  tolerance: number,
): readonly Id[] {
  if (!Number.isFinite(worldPoint.x) || !Number.isFinite(worldPoint.y) || !Number.isFinite(tolerance)) {
    return spatial.queryRect(ALL_WORLD_BOUNDS);
  }
  return spatial.queryPoint(worldPoint, tolerance);
}

function broadPhaseWorldTolerance(screenTolerance: number, zoom: number, worldPoint: Point): number {
  const base = screenTolerance / zoom;
  const scale = Math.max(1, Math.abs(worldPoint.x), Math.abs(worldPoint.y), base);
  return base + scale * 1e-9;
}

interface Dyadic {
  readonly mantissa: bigint;
  readonly exp: number;
}

interface NormalizedDyadic {
  readonly mant: number;
  readonly msbExp: number;
}

const f64Scratch = new Float64Array(1);
const u64Scratch = new BigUint64Array(f64Scratch.buffer);

function numberToDyadic(value: number): Dyadic {
  if (value === 0) return { mantissa: 0n, exp: 0 };
  f64Scratch[0] = value;
  const bits = u64Scratch[0]!;
  const negative = bits >> 63n !== 0n;
  const rawExp = Number((bits >> 52n) & 0x7ffn);
  const rawFrac = bits & 0xfffffffffffffn;
  const magnitude = rawExp === 0 ? rawFrac : rawFrac | (1n << 52n);
  const exp = rawExp === 0 ? -1074 : rawExp - 1075;
  return { mantissa: negative ? -magnitude : magnitude, exp };
}

function subDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (right.mantissa === 0n) return left;
  if (left.mantissa === 0n) return { mantissa: -right.mantissa, exp: right.exp };
  if (left.exp >= right.exp) {
    return { mantissa: (left.mantissa << BigInt(left.exp - right.exp)) - right.mantissa, exp: right.exp };
  }
  return { mantissa: left.mantissa - (right.mantissa << BigInt(right.exp - left.exp)), exp: left.exp };
}

function addDyadic(left: Dyadic, right: Dyadic): Dyadic {
  return subDyadic(left, { mantissa: -right.mantissa, exp: right.exp });
}

function mulDyadic(left: Dyadic, right: Dyadic): Dyadic {
  if (left.mantissa === 0n || right.mantissa === 0n) return { mantissa: 0n, exp: 0 };
  return { mantissa: left.mantissa * right.mantissa, exp: left.exp + right.exp };
}

function dyadicMagnitude(value: Dyadic): NormalizedDyadic | null {
  if (value.mantissa === 0n) return null;
  const abs = value.mantissa < 0n ? -value.mantissa : value.mantissa;
  const bitLen = abs.toString(2).length;
  const shift = bitLen - 53;
  if (shift <= 0) {
    return { mant: Number(abs) / 2 ** (bitLen - 1), msbExp: value.exp + bitLen - 1 };
  }
  const rounded = (abs >> BigInt(shift)) + ((abs >> BigInt(shift - 1)) & 1n);
  if (rounded === 1n << 53n) {
    return { mant: 1, msbExp: value.exp + bitLen };
  }
  return { mant: Number(rounded) / 2 ** 52, msbExp: value.exp + bitLen - 1 };
}

function dyadicNorm(x: Dyadic, y: Dyadic): NormalizedDyadic | null {
  const nx = dyadicMagnitude(x);
  const ny = dyadicMagnitude(y);
  if (nx === null) return ny;
  if (ny === null) return nx;
  const [hi, lo] = nx.msbExp >= ny.msbExp ? [nx, ny] : [ny, nx];
  const diff = hi.msbExp - lo.msbExp;
  const scaledLo = diff > 60 ? 0 : lo.mant * 2 ** -diff;
  return { mant: Math.hypot(hi.mant, scaledLo), msbExp: hi.msbExp };
}

function scaleByPowerOfTwo(value: number, exp: number): number {
  let result = value;
  let remaining = exp;
  while (remaining > 512) {
    result *= 2 ** 512;
    if (!Number.isFinite(result)) return result;
    remaining -= 512;
  }
  while (remaining < -512) {
    result *= 2 ** -512;
    if (result === 0) return 0;
    remaining += 512;
  }
  return result * 2 ** remaining;
}

function exactProjectedDistanceToSegment(
  point: Readonly<{ x: number; y: number }>,
  start: Readonly<{ x: number; y: number }>,
  end: Readonly<{ x: number; y: number }>,
  viewport: Readonly<{ x: number; y: number; zoom: number }>,
): number {
  const z = numberToDyadic(viewport.zoom);
  const vx0 = numberToDyadic(viewport.x);
  const vy0 = numberToDyadic(viewport.y);
  const sx = numberToDyadic(start.x);
  const sy = numberToDyadic(start.y);
  const ex = numberToDyadic(end.x);
  const ey = numberToDyadic(end.y);

  const ax = addDyadic(mulDyadic(sx, z), vx0);
  const ay = addDyadic(mulDyadic(sy, z), vy0);
  const bx = addDyadic(mulDyadic(ex, z), vx0);
  const by = addDyadic(mulDyadic(ey, z), vy0);
  const px0 = numberToDyadic(point.x);
  const py0 = numberToDyadic(point.y);

  const ux = mulDyadic(subDyadic(ex, sx), z);
  const uy = mulDyadic(subDyadic(ey, sy), z);
  const vx = subDyadic(px0, ax);
  const vy = subDyadic(py0, ay);

  const uNorm = dyadicNorm(ux, uy);
  if (uNorm === null) {
    const vNorm = dyadicNorm(vx, vy);
    return vNorm === null ? 0 : scaleByPowerOfTwo(vNorm.mant, vNorm.msbExp);
  }
  const dotStart = addDyadic(mulDyadic(vx, ux), mulDyadic(vy, uy));
  if (dotStart.mantissa <= 0n) {
    const vNorm = dyadicNorm(vx, vy);
    return vNorm === null ? 0 : scaleByPowerOfTwo(vNorm.mant, vNorm.msbExp);
  }
  const wx = subDyadic(px0, bx);
  const wy = subDyadic(py0, by);
  const dotEnd = addDyadic(mulDyadic(wx, ux), mulDyadic(wy, uy));
  if (dotEnd.mantissa >= 0n) {
    const wNorm = dyadicNorm(wx, wy);
    return wNorm === null ? 0 : scaleByPowerOfTwo(wNorm.mant, wNorm.msbExp);
  }
  const det = subDyadic(mulDyadic(ux, vy), mulDyadic(uy, vx));
  const detNorm = dyadicMagnitude(det);
  if (detNorm === null) return 0;
  return scaleByPowerOfTwo(detNorm.mant / uNorm.mant, detNorm.msbExp - uNorm.msbExp);
}

/** @internal */
export function distanceToProjectedSegment(
  point: Readonly<{ x: number; y: number }>,
  start: Readonly<{ x: number; y: number }>,
  end: Readonly<{ x: number; y: number }>,
  viewport: Readonly<{ x: number; y: number; zoom: number }>,
): number {
  if (
    !Number.isFinite(point.x) ||
    !Number.isFinite(point.y) ||
    !Number.isFinite(start.x) ||
    !Number.isFinite(start.y) ||
    !Number.isFinite(end.x) ||
    !Number.isFinite(end.y) ||
    !Number.isFinite(viewport.x) ||
    !Number.isFinite(viewport.y) ||
    !Number.isFinite(viewport.zoom) ||
    viewport.zoom <= 0
  ) {
    return Number.POSITIVE_INFINITY;
  }
  if (
    Math.max(
      Math.abs(point.x),
      Math.abs(point.y),
      Math.abs(start.x),
      Math.abs(start.y),
      Math.abs(end.x),
      Math.abs(end.y),
      Math.abs(viewport.x),
      Math.abs(viewport.y),
    ) <= 1e5 &&
    viewport.zoom >= 1e-2 &&
    viewport.zoom <= 1e2
  ) {
    const ax = start.x * viewport.zoom + viewport.x;
    const ay = start.y * viewport.zoom + viewport.y;
    const bx = end.x * viewport.zoom + viewport.x;
    const by = end.y * viewport.zoom + viewport.y;
    const dx = bx - ax;
    const dy = by - ay;
    const squaredLength = dx * dx + dy * dy;
    if (start.x === end.x && start.y === end.y) {
      return Math.hypot(point.x - ax, point.y - ay);
    }
    if (squaredLength >= 1e-12) {
      const projection = Math.max(0, Math.min(1, ((point.x - ax) * dx + (point.y - ay) * dy) / squaredLength));
      return Math.hypot(point.x - (ax + projection * dx), point.y - (ay + projection * dy));
    }
  }
  return exactProjectedDistanceToSegment(point, start, end, viewport);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
