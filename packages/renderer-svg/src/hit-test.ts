import { distanceToEdgeRoute, type EdgeRouteBounds } from '@nodebraid/edge-routing';
import type { CanvasSnapshot } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError, type HitResult, type ScreenPoint } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { readTargetMatrix } from './target-mapping';
import { getNodePortGeometries, resolveEdgeEndpointPoint } from './port-geometry';
import {
  createDefaultEdgeRoute,
  distanceToEdge,
  isDefaultRoutedEdge,
  resolveEdgeEndpointHandles,
  type EdgeGeometries,
} from './edge-geometry';

/** @internal */
export function hitTestProjection(
  point: ScreenPoint,
  target: SVGSVGElement,
  documentSnapshot: CanvasSnapshot,
  portSnapshot: PortSnapshot,
  sessionSnapshot: SessionSnapshot,
  edgeHitTolerance: number,
  connectionAnchorHitTolerance: number,
  edgeGeometries?: EdgeGeometries,
  includeEdgeEndpoints = true,
): HitResult | null {
  const capturedPoint = captureScreenPoint(point);
  readTargetMatrix(target, 'TARGET_UNAVAILABLE');
  const bounds = target.getBoundingClientRect();
  if (capturedPoint.x < 0 || capturedPoint.y < 0 || capturedPoint.x >= bounds.width || capturedPoint.y >= bounds.height)
    return null;
  const viewport = sessionSnapshot.viewport;
  const worldPoint = {
    x: (capturedPoint.x - viewport.x) / viewport.zoom,
    y: (capturedPoint.y - viewport.y) / viewport.zoom,
  };
  let bestHandleHit: HitResult | undefined;
  let bestHandleDistance = Number.POSITIVE_INFINITY;
  for (let index = documentSnapshot.nodes.length - 1; index >= 0; index -= 1) {
    const node = documentSnapshot.nodes[index];
    if (!node?.size || node.size.width <= 0 || node.size.height <= 0) continue;
    const portGeometries = getNodePortGeometries(node, portSnapshot);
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
    const selectedEdges = new Set<string>(sessionSnapshot.selection.edgeIds);
    const nodesById = edgeGeometries ? undefined : new Map(documentSnapshot.nodes.map((node) => [node.id, node]));
    for (let index = documentSnapshot.edges.length - 1; index >= 0; index -= 1) {
      const edge = documentSnapshot.edges[index];
      if (!edge || !selectedEdges.has(edge.id)) continue;
      const handles = resolveEdgeEndpointHandles(edge, nodesById ?? new Map(), portSnapshot, edgeGeometries);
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
  for (let index = documentSnapshot.nodes.length - 1; index >= 0; index -= 1) {
    const node = documentSnapshot.nodes[index];
    if (!node?.size) continue;
    if (
      worldPoint.x >= node.position.x &&
      worldPoint.x <= node.position.x + node.size.width &&
      worldPoint.y >= node.position.y &&
      worldPoint.y <= node.position.y + node.size.height
    ) {
      return { type: 'node', nodeId: node.id, worldPoint };
    }
  }
  const worldTolerance = viewport.zoom > 0 ? edgeHitTolerance / viewport.zoom + 1e-6 : Number.POSITIVE_INFINITY;
  if (edgeGeometries) {
    let nearest: HitResult | undefined;
    let nearestDistance = Number.POSITIVE_INFINITY;
    for (let index = documentSnapshot.edges.length - 1; index >= 0; index -= 1) {
      const edge = documentSnapshot.edges[index]!;
      const geometry = edgeGeometries.get(edge.id);
      if (!geometry) throw new Error('Accepted Edge Geometry is missing.');
      if (!pointWithinExpandedBounds(worldPoint, geometry.bounds, worldTolerance)) continue;
      const distance = distanceToEdge(worldPoint, geometry) * viewport.zoom;
      if (distance <= edgeHitTolerance && distance < nearestDistance) {
        nearestDistance = distance;
        nearest = { type: 'edge', edgeId: edge.id, worldPoint };
      }
    }
    return nearest ?? { type: 'canvas', worldPoint };
  }
  const nodesById = new Map(documentSnapshot.nodes.map((node) => [node.id, node]));
  for (let index = documentSnapshot.edges.length - 1; index >= 0; index -= 1) {
    const edge = documentSnapshot.edges[index];
    if (!edge) continue;
    if (isDefaultRoutedEdge(edge)) {
      const route = createDefaultEdgeRoute(edge, nodesById, portSnapshot);
      if (!pointWithinExpandedBounds(worldPoint, route.bounds, worldTolerance)) continue;
      if (distanceToEdgeRoute(worldPoint, route) * viewport.zoom <= edgeHitTolerance) {
        return { type: 'edge', edgeId: edge.id, worldPoint };
      }
      continue;
    }
    const source = resolveEdgeEndpointPoint(nodesById, portSnapshot, edge.source, 'source', edge.id);
    const destination = resolveEdgeEndpointPoint(nodesById, portSnapshot, edge.target, 'target', edge.id);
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
  return { type: 'canvas', worldPoint };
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
