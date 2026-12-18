import { distanceToEdgeRoute, type EdgeRouteBounds } from '@nodebraid/edge-routing';
import type { CanvasEdge, CanvasNode, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type HitResult, type ScreenPoint } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import type { SpatialIndex, WorldBounds } from '@nodebraid/spatial-index';

import {
  createDefaultEdgeRoute,
  distanceToEdge,
  isDefaultRoutedEdge,
  resolveEdgeEndpointHandles,
  type EdgeGeometries,
} from './edge-geometry';
import { compareNodePaintOrder, getNodeDepth, isContainerNode, type NodeHierarchy } from './node-hierarchy';
import { getNodePortGeometries, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';
import { readTargetMatrix } from './target-mapping';

const ALL_WORLD_BOUNDS: WorldBounds = {
  minX: -Number.MAX_VALUE,
  minY: -Number.MAX_VALUE,
  maxX: Number.MAX_VALUE,
  maxY: Number.MAX_VALUE,
};

export interface HitTestScene {
  readonly getNode: (id: NodeId) => CanvasNode | undefined;
  readonly getEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly nodeSpatial: SpatialIndex<NodeId>;
  readonly edgeSpatial: SpatialIndex<EdgeId>;
  readonly portSnapshot: PortSnapshot;
  readonly portsByNode: PortsByNode;
  readonly sessionSnapshot: SessionSnapshot;
  readonly edgeHitTolerance: number;
  readonly connectionAnchorHitTolerance: number;
  readonly edgeGeometries?: EdgeGeometries;
  readonly includeEdgeEndpoints: boolean;
  readonly hierarchy: NodeHierarchy;
}

/** @internal */
export function hitTestProjection(point: ScreenPoint, target: SVGSVGElement, scene: HitTestScene): HitResult | null {
  const capturedPoint = captureScreenPoint(point);
  readTargetMatrix(target, 'TARGET_UNAVAILABLE');
  const bounds = target.getBoundingClientRect();
  if (capturedPoint.x < 0 || capturedPoint.y < 0 || capturedPoint.x >= bounds.width || capturedPoint.y >= bounds.height)
    return null;
  const {
    getNode,
    getEdge,
    nodeSpatial,
    edgeSpatial,
    portSnapshot,
    portsByNode,
    sessionSnapshot,
    edgeHitTolerance,
    connectionAnchorHitTolerance,
    edgeGeometries,
    includeEdgeEndpoints,
    hierarchy,
  } = scene;
  const viewport = sessionSnapshot.viewport;
  const worldPoint = {
    x: (capturedPoint.x - viewport.x) / viewport.zoom,
    y: (capturedPoint.y - viewport.y) / viewport.zoom,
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
    const portGeometries = getNodePortGeometries(node, portSnapshot, portsByNode);
    for (let portIndex = portGeometries.length - 1; portIndex >= 0; portIndex -= 1) {
      const geometry = portGeometries[portIndex];
      if (!geometry) continue;
      const portScreenPoint = {
        x: geometry.worldPoint.x * viewport.zoom + viewport.x,
        y: geometry.worldPoint.y * viewport.zoom + viewport.y,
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
        x: anchorWorldPoint.x * viewport.zoom + viewport.x,
        y: anchorWorldPoint.y * viewport.zoom + viewport.y,
      };
      const distance = Math.hypot(capturedPoint.x - anchorScreenPoint.x, capturedPoint.y - anchorScreenPoint.y);
      if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
        bestHandleHit = { type: 'connection-anchor', nodeId: node.id, role, worldPoint };
        bestHandleDistance = distance;
      }
    }
  }

  if (includeEdgeEndpoints && sessionSnapshot.selection.edgeIds.length > 0) {
    const selectedEdgeIds = sessionSnapshot.selection.edgeIds;
    let candidateEdgeIds: readonly EdgeId[];
    if (selectedEdgeIds.length <= 16) {
      candidateEdgeIds = selectedEdgeIds;
    } else {
      const selectedSet = new Set<EdgeId>(selectedEdgeIds);
      candidateEdgeIds = queryPointCandidates(edgeSpatial, worldPoint, handleWorldTolerance).filter((edgeId) =>
        selectedSet.has(edgeId),
      );
    }
    for (let index = candidateEdgeIds.length - 1; index >= 0; index -= 1) {
      const edge = getEdge(candidateEdgeIds[index]!);
      if (!edge) continue;
      const handles = resolveEdgeEndpointHandles(edge, getNode, portSnapshot, edgeGeometries, portsByNode);
      for (const endpoint of ['target', 'source'] as const) {
        const handlePoint = endpoint === 'source' ? handles.source : handles.target;
        const handleScreenPoint = {
          x: handlePoint.x * viewport.zoom + viewport.x,
          y: handlePoint.y * viewport.zoom + viewport.y,
        };
        const distance = Math.hypot(capturedPoint.x - handleScreenPoint.x, capturedPoint.y - handleScreenPoint.y);
        if (distance <= connectionAnchorHitTolerance && distance < bestHandleDistance) {
          bestHandleHit = { type: 'edge-endpoint', edgeId: edge.id, endpoint, worldPoint };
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

  if (edgeGeometries) {
    let nearest: HitResult | undefined;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let index = edgeCandidates.length - 1; index >= 0; index -= 1) {
      const edgeId = edgeCandidates[index]!;
      const geometry = edgeGeometries.get(edgeId);
      if (!geometry) throw new Error('Accepted Edge Geometry is missing.');
      if (canBoundsFilter && !pointWithinExpandedBounds(worldPoint, geometry.bounds, worldTolerance)) continue;
      const distance = distanceToEdge(worldPoint, geometry) * viewport.zoom;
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
      const route = createDefaultEdgeRoute(edge, getNode, portSnapshot, portsByNode);
      if (canBoundsFilter && !pointWithinExpandedBounds(worldPoint, route.bounds, worldTolerance)) continue;
      if (distanceToEdgeRoute(worldPoint, route) * viewport.zoom <= edgeHitTolerance) {
        return { type: 'edge', edgeId: edge.id, worldPoint };
      }
      continue;
    }
    const source = resolveEdgeEndpointPoint(getNode, portSnapshot, edge.source, 'source', edge.id, false, portsByNode);
    const destination = resolveEdgeEndpointPoint(
      getNode,
      portSnapshot,
      edge.target,
      'target',
      edge.id,
      false,
      portsByNode,
    );
    const sourceScreen = {
      x: source.x * viewport.zoom + viewport.x,
      y: source.y * viewport.zoom + viewport.y,
    };
    const destinationScreen = {
      x: destination.x * viewport.zoom + viewport.x,
      y: destination.y * viewport.zoom + viewport.y,
    };
    if (distanceToSegment(capturedPoint, sourceScreen, destinationScreen) <= edgeHitTolerance) {
      return { type: 'edge', edgeId: edge.id, worldPoint };
    }
  }
  return bestContainerId !== undefined
    ? { type: 'node', nodeId: bestContainerId, worldPoint }
    : { type: 'canvas', worldPoint };
}

function queryPointCandidates<Id extends string>(
  spatial: SpatialIndex<Id>,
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

function pointWithinExpandedBounds(
  point: Readonly<{ x: number; y: number }>,
  bounds: EdgeRouteBounds,
  padding: number,
): boolean {
  return (
    point.x >= bounds.x - padding &&
    point.x <= bounds.x + bounds.width + padding &&
    point.y >= bounds.y - padding &&
    point.y <= bounds.y + bounds.height + padding
  );
}

function captureScreenPoint(point: ScreenPoint): Readonly<{ x: number; y: number }> {
  if (!isRecord(point)) {
    throw new RendererError('INVALID_SCREEN_POINT', 'SVG Renderer Screen Point x must be finite.', { field: 'x' });
  }
  const x = point.x;
  if (typeof x !== 'number' || !Number.isFinite(x)) {
    throw new RendererError('INVALID_SCREEN_POINT', 'SVG Renderer Screen Point x must be finite.', { field: 'x' });
  }
  const y = point.y;
  if (typeof y !== 'number' || !Number.isFinite(y)) {
    throw new RendererError('INVALID_SCREEN_POINT', 'SVG Renderer Screen Point y must be finite.', { field: 'y' });
  }
  return { x, y };
}

function distanceToSegment(
  point: Readonly<{ x: number; y: number }>,
  start: Readonly<{ x: number; y: number }>,
  end: Readonly<{ x: number; y: number }>,
): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const squaredLength = dx * dx + dy * dy;
  if (squaredLength === 0) return Math.hypot(point.x - start.x, point.y - start.y);
  const projection = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squaredLength));
  return Math.hypot(point.x - (start.x + projection * dx), point.y - (start.y + projection * dy));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
