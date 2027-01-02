import { distanceToEdgeRoute } from '@nodebraid/edge-routing';
import type { CanvasEdge, CanvasNode, EdgeId, NodeId, Size } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { HitResult, ScreenPoint } from '@nodebraid/renderer-api';
import {
  captureScreenPoint as captureSharedScreenPoint,
  FLAT_NODE_HIERARCHY,
  hitTestGeometryScene,
  pointWithinExpandedBounds,
  screenToWorldAxis,
  type NodeHierarchy,
} from '@nodebraid/renderer-api/internal';
import type { SessionSnapshot } from '@nodebraid/session-api';
import type { SpatialIndex } from '@nodebraid/spatial-index';

import {
  createDefaultEdgeRoute,
  distanceToEdge,
  isDefaultRoutedEdge,
  resolveEdgeEndpointHandles,
  type EdgeGeometries,
} from './edge-geometry';
import { getNodePortGeometries, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';

export { screenToWorldAxis };

/** @internal */
export interface HitTestScene {
  readonly getNode: (id: NodeId) => CanvasNode | undefined;
  readonly getEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly nodeSpatial: SpatialIndex<NodeId>;
  readonly edgeSpatial: SpatialIndex<EdgeId>;
  readonly portSnapshot: PortSnapshot;
  readonly portsByNode: PortsByNode;
  readonly sessionSnapshot: SessionSnapshot;
  readonly selectedEdgeIdSet?: ReadonlySet<EdgeId>;
  readonly edgeHitTolerance: number;
  readonly connectionAnchorHitTolerance: number;
  readonly edgeGeometries?: EdgeGeometries;
  readonly includeEdgeEndpoints: boolean;
  readonly includeEdgeWaypoints?: boolean;
  readonly includeResizeHandles?: boolean;
  readonly hierarchy?: NodeHierarchy;
}

/** @internal */
export function captureScreenPoint(point: ScreenPoint): Readonly<{ x: number; y: number }> {
  return captureSharedScreenPoint(point, 'Canvas 2D Renderer');
}

/** @internal */
export function hitTestProjection(point: ScreenPoint, targetSize: Size, scene: HitTestScene): HitResult | null {
  const capturedPoint = captureScreenPoint(point);
  const { getNode, portSnapshot, portsByNode, edgeGeometries } = scene;

  return hitTestGeometryScene(capturedPoint, targetSize, {
    getNode,
    getEdge: scene.getEdge,
    nodeSpatial: scene.nodeSpatial,
    edgeSpatial: scene.edgeSpatial,
    sessionSnapshot: scene.sessionSnapshot,
    selectedEdgeIdSet: scene.selectedEdgeIdSet,
    edgeHitTolerance: scene.edgeHitTolerance,
    connectionAnchorHitTolerance: scene.connectionAnchorHitTolerance,
    includeEdgeEndpoints: scene.includeEdgeEndpoints,
    includeEdgeWaypoints: scene.includeEdgeWaypoints ?? false,
    includeResizeHandles: scene.includeResizeHandles ?? false,
    hierarchy: scene.hierarchy ?? FLAT_NODE_HIERARCHY,
    getNodePorts: (node) => getNodePortGeometries(node, portSnapshot, portsByNode),
    resolveEdgeEndpointHandles: (edge) =>
      resolveEdgeEndpointHandles(edge, getNode, portSnapshot, edgeGeometries, portsByNode),
    hasEdgeGeometries: edgeGeometries !== undefined,
    getEdgeGeometryBounds: edgeGeometries ? (edgeId) => edgeGeometries.get(edgeId)?.bounds : undefined,
    distanceToEdgeGeometry: edgeGeometries
      ? (edgeId, worldPoint) => {
          const geometry = edgeGeometries.get(edgeId);
          if (!geometry) throw new Error('Accepted Edge Geometry is missing.');
          return distanceToEdge(worldPoint, geometry);
        }
      : undefined,
    isDefaultRoutedEdge,
    distanceToDefaultRoutedEdge: (edge, worldPoint, worldTolerance, canBoundsFilter) => {
      const route = createDefaultEdgeRoute(edge, getNode, portSnapshot, portsByNode);
      if (canBoundsFilter && !pointWithinExpandedBounds(worldPoint, route.bounds, worldTolerance)) {
        return Number.POSITIVE_INFINITY;
      }
      return distanceToEdgeRoute(worldPoint, route);
    },
    resolveStraightEdgeEndpoints: (edge) => ({
      source: resolveEdgeEndpointPoint(getNode, portSnapshot, edge.source, 'source', edge.id, false, portsByNode),
      target: resolveEdgeEndpointPoint(getNode, portSnapshot, edge.target, 'target', edge.id, false, portsByNode),
    }),
  });
}
