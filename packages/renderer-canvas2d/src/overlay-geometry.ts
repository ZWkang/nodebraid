import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import {
  RendererError,
  type OverlayAnchorTarget,
  type OverlayGeometry,
  type RendererProjectionSnapshot,
  type ScreenRect,
} from '@nodebraid/renderer-api';
import {
  getVisibleWorldRect,
  worldToScreen,
  type ScreenPoint,
  type SessionSnapshot,
  type Viewport,
  type WorldRect,
} from '@nodebraid/session-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import {
  clampFiniteCoordinate,
  createDefaultEdgeRoute,
  isDefaultRoutedEdge,
  type EdgeGeometries,
} from './edge-geometry';
import { getNodePortGeometries, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** @internal */
export function buildProjectionSnapshot(
  baseline: CanvasSnapshot,
  session: SessionSnapshot,
  interaction: InteractionProjection | null,
  targetSize: Size,
): RendererProjectionSnapshot {
  const effectiveViewport = interaction?.type === 'viewport-pan' ? interaction.viewport : session.viewport;
  const viewport: Viewport = Object.freeze({
    x: normalizeZero(effectiveViewport.x),
    y: normalizeZero(effectiveViewport.y),
    zoom: effectiveViewport.zoom,
  });
  const normalizedTargetSize: Size = Object.freeze({
    width: normalizeZero(targetSize.width),
    height: normalizeZero(targetSize.height),
  });
  const visibleWorldRect = computeVisibleWorldRect(viewport, normalizedTargetSize);
  return Object.freeze({
    viewport,
    targetSize: normalizedTargetSize,
    visibleWorldRect,
    documentRevision: baseline.revision,
    interactive: interaction !== null,
  });
}

/** @internal */
export function computeCullingWorldBounds(viewport: Viewport, targetSize: Size, overscan: number): WorldBounds {
  const minX = cullingAxisCoordinate(0, viewport.x, -overscan, viewport.zoom);
  const minY = cullingAxisCoordinate(0, viewport.y, -overscan, viewport.zoom);
  const maxX = Math.max(minX, cullingAxisCoordinate(targetSize.width, viewport.x, overscan, viewport.zoom));
  const maxY = Math.max(minY, cullingAxisCoordinate(targetSize.height, viewport.y, overscan, viewport.zoom));
  return { minX, minY, maxX, maxY };
}

function cullingAxisCoordinate(extent: number, offset: number, signedOverscan: number, zoom: number): number {
  const numerator = extent - offset + signedOverscan;
  if (Number.isFinite(numerator)) {
    return clampFiniteCoordinate(numerator / zoom);
  }
  if (zoom > 1) {
    return clampFiniteCoordinate(extent / zoom - offset / zoom + signedOverscan / zoom);
  }
  return clampFiniteCoordinate(numerator);
}

function computeVisibleWorldRect(viewport: Viewport, targetSize: Size): WorldRect {
  const x = -viewport.x / viewport.zoom;
  const y = -viewport.y / viewport.zoom;
  const width = targetSize.width / viewport.zoom;
  const height = targetSize.height / viewport.zoom;
  if (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0 &&
    Number.isFinite(x + width) &&
    Number.isFinite(y + height)
  ) {
    return getVisibleWorldRect(viewport, targetSize);
  }
  return Object.freeze({
    x: clampFinite(x),
    y: clampFinite(y),
    width: clampPositiveFinite(width),
    height: clampPositiveFinite(height),
  });
}

function clampFinite(value: number): number {
  if (Number.isFinite(value)) return normalizeZero(value);
  return value < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
}

function clampNonNegativeFinite(value: number): number {
  if (Number.isFinite(value)) return value <= 0 ? 0 : value;
  return value > 0 ? Number.MAX_VALUE : 0;
}

function clampPositiveFinite(value: number): number {
  if (Number.isFinite(value) && value > 0) return value;
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  return Number.MIN_VALUE;
}

function projectAxisToScreen(coord: number, zoom: number, offset: number): number {
  const scaled = coord * zoom;
  if (Number.isFinite(scaled)) {
    const direct = scaled + offset;
    if (Number.isFinite(direct)) return normalizeZero(direct);
    return clampFinite((scaled / 2 + offset / 2) * 2);
  }
  const halfScaled = (coord / 2) * zoom;
  if (Number.isFinite(halfScaled)) {
    return clampFinite((halfScaled + offset / 2) * 2);
  }
  return coord < 0 ? -Number.MAX_VALUE : Number.MAX_VALUE;
}

function projectWorldToScreen(point: Point, viewport: Viewport): ScreenPoint {
  const rawX = point.x * viewport.zoom + viewport.x;
  const rawY = point.y * viewport.zoom + viewport.y;
  if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
    return worldToScreen(point, viewport);
  }
  return Object.freeze({
    x: projectAxisToScreen(point.x, viewport.zoom, viewport.x),
    y: projectAxisToScreen(point.y, viewport.zoom, viewport.y),
  });
}

/** @internal */
export function projectionSnapshotsEqual(
  left: RendererProjectionSnapshot | undefined,
  right: RendererProjectionSnapshot,
): boolean {
  return (
    left !== undefined &&
    Object.is(left.viewport.x, right.viewport.x) &&
    Object.is(left.viewport.y, right.viewport.y) &&
    Object.is(left.viewport.zoom, right.viewport.zoom) &&
    Object.is(left.targetSize.width, right.targetSize.width) &&
    Object.is(left.targetSize.height, right.targetSize.height) &&
    Object.is(left.visibleWorldRect.x, right.visibleWorldRect.x) &&
    Object.is(left.visibleWorldRect.y, right.visibleWorldRect.y) &&
    Object.is(left.visibleWorldRect.width, right.visibleWorldRect.width) &&
    Object.is(left.visibleWorldRect.height, right.visibleWorldRect.height) &&
    left.documentRevision === right.documentRevision &&
    left.interactive === right.interactive
  );
}

/** @internal */
export function sessionSnapshotsEqual(left: SessionSnapshot | undefined, right: SessionSnapshot): boolean {
  if (!left) return false;
  return (
    Object.is(normalizeZero(left.viewport.x), normalizeZero(right.viewport.x)) &&
    Object.is(normalizeZero(left.viewport.y), normalizeZero(right.viewport.y)) &&
    Object.is(left.viewport.zoom, right.viewport.zoom) &&
    left.selection.nodeIds.length === right.selection.nodeIds.length &&
    left.selection.edgeIds.length === right.selection.edgeIds.length &&
    left.selection.nodeIds.every((id, index) => id === right.selection.nodeIds[index]) &&
    left.selection.edgeIds.every((id, index) => id === right.selection.edgeIds[index])
  );
}

/** @internal */
export function captureOverlayAnchorTarget(value: unknown): OverlayAnchorTarget {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RendererError('INVALID_OVERLAY_TARGET', 'Canvas 2D Renderer Overlay Anchor Target must be an object.');
  }
  const record = value as Record<string, unknown>;
  const type = record.type;
  if (type === 'node') {
    const nodeId = record.nodeId;
    if (typeof nodeId !== 'string' || nodeId.length === 0) {
      throw new RendererError('INVALID_OVERLAY_TARGET', 'Node Overlay Anchor Target requires a non-empty nodeId.', {
        targetType: 'node',
        field: 'nodeId',
      });
    }
    return { type: 'node', nodeId: nodeId as NodeId };
  }
  if (type === 'edge-label') {
    const edgeId = record.edgeId;
    if (typeof edgeId !== 'string' || edgeId.length === 0) {
      throw new RendererError(
        'INVALID_OVERLAY_TARGET',
        'Edge label Overlay Anchor Target requires a non-empty edgeId.',
        { targetType: 'edge-label', field: 'edgeId' },
      );
    }
    return { type: 'edge-label', edgeId: edgeId as EdgeId };
  }
  if (type === 'port') {
    const nodeId = record.nodeId;
    const portId = record.portId;
    if (typeof nodeId !== 'string' || nodeId.length === 0) {
      throw new RendererError('INVALID_OVERLAY_TARGET', 'Port Overlay Anchor Target requires a non-empty nodeId.', {
        targetType: 'port',
        field: 'nodeId',
      });
    }
    if (typeof portId !== 'string' || portId.length === 0) {
      throw new RendererError('INVALID_OVERLAY_TARGET', 'Port Overlay Anchor Target requires a non-empty portId.', {
        targetType: 'port',
        field: 'portId',
      });
    }
    return { type: 'port', nodeId: nodeId as NodeId, portId };
  }
  throw new RendererError('INVALID_OVERLAY_TARGET', 'Canvas 2D Renderer Overlay Anchor Target type is invalid.', {
    receivedType: typeof type === 'string' ? type : type === null ? 'null' : typeof type,
  });
}

/** @internal */
export interface OverlayGeometryLookup {
  readonly getNode: (id: NodeId) => CanvasNode | undefined;
  readonly getEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly portsByNode?: PortsByNode;
}

/** @internal */
export function resolveOverlayGeometryValue(
  target: OverlayAnchorTarget,
  lookup: OverlayGeometryLookup,
  ports: PortSnapshot,
  projection: RendererProjectionSnapshot,
  edgeGeometries: EdgeGeometries | undefined,
): OverlayGeometry | null {
  if (target.type === 'node') {
    const node = lookup.getNode(target.nodeId);
    if (!node) return null;
    const x = normalizeZero(node.position.x);
    const y = normalizeZero(node.position.y);
    const width = normalizeZero(node.size?.width ?? 0);
    const height = normalizeZero(node.size?.height ?? 0);
    const worldRect: WorldRect = Object.freeze({ x, y, width, height });
    const worldPoint: Point = Object.freeze({
      x: clampFinite(x + width / 2),
      y: clampFinite(y + height / 2),
    });
    const topLeft = projectWorldToScreen({ x, y }, projection.viewport);
    const screenRect: ScreenRect = Object.freeze({
      x: topLeft.x,
      y: topLeft.y,
      width: clampNonNegativeFinite(width * projection.viewport.zoom),
      height: clampNonNegativeFinite(height * projection.viewport.zoom),
    });
    const screenPoint = projectWorldToScreen(worldPoint, projection.viewport);
    return Object.freeze({
      worldRect,
      screenRect,
      worldPoint,
      screenPoint,
      visible: isWorldRectVisible(worldRect, projection.viewport, projection.targetSize),
    });
  }

  if (target.type === 'edge-label') {
    const edge = lookup.getEdge(target.edgeId);
    if (!edge) return null;
    let labelPoint: Point;
    if (edgeGeometries) {
      const geometry = edgeGeometries.get(edge.id);
      if (!geometry) return null;
      labelPoint = geometry.labelPoint;
    } else if (isDefaultRoutedEdge(edge)) {
      if (!lookup.getNode(edge.source.nodeId) || !lookup.getNode(edge.target.nodeId)) return null;
      labelPoint = createDefaultEdgeRoute(edge, lookup.getNode, ports, lookup.portsByNode).labelPoint;
    } else {
      const sourceNode = lookup.getNode(edge.source.nodeId);
      const targetNode = lookup.getNode(edge.target.nodeId);
      if (!sourceNode || !targetNode) return null;
      const source = resolveEdgeEndpointPoint(
        lookup.getNode,
        ports,
        edge.source,
        'source',
        edge.id,
        false,
        lookup.portsByNode,
      );
      const destination = resolveEdgeEndpointPoint(
        lookup.getNode,
        ports,
        edge.target,
        'target',
        edge.id,
        false,
        lookup.portsByNode,
      );
      labelPoint = {
        x: clampFinite(source.x) / 2 + clampFinite(destination.x) / 2,
        y: clampFinite(source.y) / 2 + clampFinite(destination.y) / 2,
      };
    }
    return createPointOverlayGeometry(labelPoint, projection);
  }

  const node = lookup.getNode(target.nodeId);
  if (!node) return null;
  const portGeometry = getNodePortGeometries(node, ports, lookup.portsByNode).find(
    (candidate) => candidate.portId === target.portId,
  );
  if (!portGeometry) return null;
  return createPointOverlayGeometry(portGeometry.worldPoint, projection);
}

function createPointOverlayGeometry(point: Point, projection: RendererProjectionSnapshot): OverlayGeometry {
  const worldPoint: Point = Object.freeze({
    x: clampFinite(point.x),
    y: clampFinite(point.y),
  });
  const worldRect: WorldRect = Object.freeze({ x: worldPoint.x, y: worldPoint.y, width: 0, height: 0 });
  const screenPoint = projectWorldToScreen(worldPoint, projection.viewport);
  const screenRect: ScreenRect = Object.freeze({ x: screenPoint.x, y: screenPoint.y, width: 0, height: 0 });
  return Object.freeze({
    worldRect,
    screenRect,
    worldPoint,
    screenPoint,
    visible: isWorldRectVisible(worldRect, projection.viewport, projection.targetSize),
  });
}

function compareNumbers(left: number, right: number): -1 | 0 | 1 {
  return left < right ? -1 : left > right ? 1 : 0;
}

function compareSumToTarget(left: number, right: number, target: number): -1 | 0 | 1 {
  const sum = left + right;
  if (!Number.isFinite(sum)) return compareNumbers(left / 2 + right / 2, target / 2);
  if (sum !== target) return compareNumbers(sum, target);
  const residual = Math.abs(left) >= Math.abs(right) ? right - (sum - left) : left - (sum - right);
  return compareNumbers(residual, 0);
}

function compareProjectedPoint(coord: number, zoom: number, offset: number, target: number): -1 | 0 | 1 {
  if (offset === target) return compareNumbers(coord, 0);
  const scaled = coord * zoom;
  if (Number.isFinite(scaled)) {
    return compareSumToTarget(scaled, offset, target);
  }
  const halfScaled = Math.abs(coord) >= zoom ? (coord / 2) * zoom : coord * (zoom / 2);
  if (!Number.isFinite(halfScaled)) {
    return coord < 0 ? -1 : 1;
  }
  const halfTarget = target / 2;
  const cmp = compareSumToTarget(halfScaled, offset / 2, halfTarget);
  if (cmp === 0 && halfTarget === 0 && target > 0) return -1;
  return cmp;
}

function isIntervalVisibleOnAxis(
  worldStart: number,
  worldExtent: number,
  zoom: number,
  offset: number,
  screenExtent: number,
): boolean {
  if (compareProjectedPoint(worldStart, zoom, offset, screenExtent) > 0) return false;
  const worldEnd = worldStart + worldExtent;
  if (Number.isFinite(worldEnd)) {
    return compareProjectedPoint(worldEnd, zoom, offset, 0) >= 0;
  }
  const halfEnd = worldStart / 2 + worldExtent / 2;
  const halfScaled = halfEnd * zoom;
  if (!Number.isFinite(halfScaled) || offset >= 0) return true;
  return halfScaled + offset / 2 >= 0;
}

function isWorldRectVisible(worldRect: WorldRect, viewport: Viewport, targetSize: Size): boolean {
  return (
    isIntervalVisibleOnAxis(worldRect.x, worldRect.width, viewport.zoom, viewport.x, targetSize.width) &&
    isIntervalVisibleOnAxis(worldRect.y, worldRect.height, viewport.zoom, viewport.y, targetSize.height)
  );
}
