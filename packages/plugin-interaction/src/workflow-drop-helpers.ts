import type { ConnectionAnchorIdentity, ConnectionAnchorRole, NodeDragDropTarget } from '@nodebraid/interaction-api';
import type {
  CanvasEdge,
  CanvasNode,
  CanvasSnapshot,
  CanvasView,
  EdgeEndpoint,
  EdgeId,
  NodeId,
  Point,
} from '@nodebraid/kernel';
import { isTrustedKernelView } from '@nodebraid/kernel/internal';
import { isTrustedPortSnapshot } from '@nodebraid/plugin-port/internal';
import type { NodePortSnapshot, PortDefinition, PortSide, PortSnapshot } from '@nodebraid/port-api';
import type { Viewport } from '@nodebraid/plugin-session';
import { createSpatialIndex, type SpatialEntry, type SpatialIndex } from '@nodebraid/spatial-index';

const EDGE_DROP_HIT_SCREEN_RADIUS = 16;
const EDGE_SPATIAL_INDEX_THRESHOLD = 32;

interface PortIndexCache {
  readonly byNode: ReadonlyMap<NodeId, NodePortSnapshot>;
  readonly outOfBoundsNodeIds: readonly NodeId[];
}

interface EdgeDropSpatialCache {
  readonly index: SpatialIndex<EdgeId>;
  readonly unindexedEdgeIds: readonly EdgeId[];
}

const portIndexCache = new WeakMap<PortSnapshot, PortIndexCache>();
const edgeDropSpatialCache = new WeakMap<CanvasSnapshot, WeakMap<PortSnapshot, EdgeDropSpatialCache>>();

interface MagneticCandidate {
  readonly anchor: ConnectionAnchorIdentity;
  readonly distance: number;
}

/** @internal */
export interface FindMagneticAnchorInput {
  readonly view: CanvasView;
  readonly ports: PortSnapshot;
  readonly viewport: Viewport;
  readonly pointerScreenPoint: Point;
  readonly radius: number;
  readonly requiredRole: ConnectionAnchorRole;
  readonly excludedNodeId: NodeId;
  readonly isAllowed?: (anchor: ConnectionAnchorIdentity) => boolean;
}

/**
 * Finds the nearest compatible connection anchor within `radius` screen pixels.
 * Candidates are sorted by distance (with canonical ID tie-breaking) and filtered
 * by `requiredRole`, non-self-loop, and optional `isAllowed` so closer incompatible
 * ports never shadow a valid port within radius.
 *
 * @internal
 */
export function findMagneticConnectionAnchor(input: FindMagneticAnchorInput): ConnectionAnchorIdentity | undefined {
  const { view, ports, viewport, pointerScreenPoint, radius, requiredRole, excludedNodeId, isAllowed } = input;
  if (radius <= 0 || !Number.isFinite(radius)) return undefined;

  const { byNode: portsByNode, outOfBoundsNodeIds } = getPortIndexCache(ports);
  const candidates: MagneticCandidate[] = [];

  const candidateNodes = collectMagneticCandidateNodes(view, viewport, pointerScreenPoint, radius, outOfBoundsNodeIds);
  for (const node of candidateNodes) {
    if (node.id === excludedNodeId) continue;
    if (!node.size || node.size.width <= 0 || node.size.height <= 0) continue;

    const nodePorts = portsByNode.get(node.id);
    if (nodePorts && nodePorts.ports.length > 0) {
      const geometries = computeNodePortPoints(node, nodePorts.ports);
      for (const geometry of geometries) {
        if (geometry.role !== requiredRole) continue;
        const screenX = geometry.worldPoint.x * viewport.zoom + viewport.x;
        const screenY = geometry.worldPoint.y * viewport.zoom + viewport.y;
        const distance = Math.hypot(screenX - pointerScreenPoint.x, screenY - pointerScreenPoint.y);
        if (distance <= radius) {
          candidates.push({
            anchor: Object.freeze({ nodeId: node.id, portId: geometry.portId, role: requiredRole }),
            distance,
          });
        }
      }
    } else {
      const worldX = requiredRole === 'source' ? node.position.x + node.size.width : node.position.x;
      const worldY = node.position.y + node.size.height / 2;
      const screenX = worldX * viewport.zoom + viewport.x;
      const screenY = worldY * viewport.zoom + viewport.y;
      const distance = Math.hypot(screenX - pointerScreenPoint.x, screenY - pointerScreenPoint.y);
      if (distance <= radius) {
        candidates.push({
          anchor: Object.freeze({ nodeId: node.id, role: requiredRole }),
          distance,
        });
      }
    }
  }

  if (candidates.length === 0) return undefined;

  candidates.sort((left, right) => {
    if (left.distance !== right.distance) return left.distance - right.distance;
    if (left.anchor.nodeId !== right.anchor.nodeId) return left.anchor.nodeId < right.anchor.nodeId ? -1 : 1;
    const leftPort = left.anchor.portId ?? '';
    const rightPort = right.anchor.portId ?? '';
    return leftPort < rightPort ? -1 : leftPort > rightPort ? 1 : 0;
  });

  for (const candidate of candidates) {
    if (!isAllowed || isAllowed(candidate.anchor)) {
      return candidate.anchor;
    }
  }
  return undefined;
}

/** @internal */
export interface ResolveNodeDropInput {
  readonly view: CanvasView;
  readonly ports: PortSnapshot;
  readonly viewport: Viewport;
  readonly worldPoint: Point;
  readonly draggedNodeIds: ReadonlySet<NodeId>;
  readonly draggedTopLevelNodes: readonly Readonly<{ nodeId: NodeId; baseParentId: NodeId | undefined }>[];
  readonly reparentEnabled: boolean;
  readonly isGroupNode?: (node: Readonly<CanvasNode>) => boolean;
  readonly edgeDropEnabled: boolean;
  readonly singleDraggedNodeId?: NodeId;
  readonly onPredicateFault?: (error: unknown) => void;
}

/** @internal */
export interface ResolvedNodeDrop {
  readonly dropTarget?: NodeDragDropTarget;
  readonly containingGroupId?: NodeId;
}

/** @internal */
export function resolveNodeDragDropTarget(input: ResolveNodeDropInput): ResolvedNodeDrop {
  const {
    view,
    ports,
    viewport,
    worldPoint,
    draggedNodeIds,
    draggedTopLevelNodes,
    reparentEnabled,
    isGroupNode,
    edgeDropEnabled,
    singleDraggedNodeId,
    onPredicateFault,
  } = input;

  let containingGroupId: NodeId | undefined;
  if (reparentEnabled) {
    containingGroupId = findDeepestContainingGroup(view, worldPoint, draggedNodeIds, isGroupNode, onPredicateFault);
  }

  let edgeTargetId: EdgeId | undefined;
  if (edgeDropEnabled && singleDraggedNodeId !== undefined) {
    edgeTargetId = findNearestDropEdge(view, ports, viewport, worldPoint, singleDraggedNodeId);
  }

  if (edgeTargetId !== undefined) {
    return {
      dropTarget: Object.freeze({ type: 'edge', edgeId: edgeTargetId }),
      containingGroupId,
    };
  }

  if (containingGroupId !== undefined && draggedTopLevelNodes.some((node) => node.baseParentId !== containingGroupId)) {
    return {
      dropTarget: Object.freeze({ type: 'group', nodeId: containingGroupId }),
      containingGroupId,
    };
  }

  return { containingGroupId };
}

function findDeepestContainingGroup(
  view: CanvasView,
  worldPoint: Point,
  excludedNodeIds: ReadonlySet<NodeId>,
  isGroupNode: ((node: Readonly<CanvasNode>) => boolean) | undefined,
  onPredicateFault: ((error: unknown) => void) | undefined,
): NodeId | undefined {
  let bestId: NodeId | undefined;
  let bestDepth = -1;
  let bestArea = Number.POSITIVE_INFINITY;

  const candidateNodes =
    isTrustedKernelView(view) && Number.isFinite(worldPoint.x) && Number.isFinite(worldPoint.y)
      ? view.query.queryNodesInRect({
          minX: worldPoint.x,
          minY: worldPoint.y,
          maxX: worldPoint.x,
          maxY: worldPoint.y,
        })
      : view.snapshot.nodes;

  for (const node of candidateNodes) {
    if (excludedNodeIds.has(node.id)) continue;
    if (!node.size || node.size.width <= 0 || node.size.height <= 0) continue;
    if (
      worldPoint.x < node.position.x ||
      worldPoint.x > node.position.x + node.size.width ||
      worldPoint.y < node.position.y ||
      worldPoint.y > node.position.y + node.size.height
    ) {
      continue;
    }

    let isGroup: boolean;
    if (isGroupNode) {
      try {
        isGroup = Boolean(isGroupNode(node));
      } catch (error) {
        onPredicateFault?.(error);
        isGroup = false;
      }
    } else {
      isGroup = node.type === 'group' || view.query.getChildren(node.id).length > 0;
    }
    if (!isGroup) continue;

    const depth = computeNodeDepth(view, node);
    const area = node.size.width * node.size.height;
    if (
      depth > bestDepth ||
      (depth === bestDepth && area < bestArea) ||
      (depth === bestDepth && area === bestArea && (bestId === undefined || node.id < bestId))
    ) {
      bestId = node.id;
      bestDepth = depth;
      bestArea = area;
    }
  }

  return bestId;
}

function computeNodeDepth(view: CanvasView, node: CanvasNode): number {
  let depth = 0;
  let cursor = node.parentId;
  const visited = new Set<NodeId>([node.id]);
  while (cursor !== undefined && !visited.has(cursor)) {
    visited.add(cursor);
    depth += 1;
    cursor = view.query.getNode(cursor)?.parentId;
  }
  return depth;
}

function findNearestDropEdge(
  view: CanvasView,
  ports: PortSnapshot,
  viewport: Viewport,
  worldPoint: Point,
  draggedNodeId: NodeId,
): EdgeId | undefined {
  const maxWorldDistance = EDGE_DROP_HIT_SCREEN_RADIUS / viewport.zoom;
  if (!Number.isFinite(maxWorldDistance) || maxWorldDistance <= 0) return undefined;

  const { byNode: portsByNode } = getPortIndexCache(ports);
  let bestEdgeId: EdgeId | undefined;
  let bestDistance = maxWorldDistance;

  const evaluateEdge = (edge: CanvasEdge): void => {
    if (edge.source.nodeId === draggedNodeId || edge.target.nodeId === draggedNodeId) return;
    const distance = distanceToEdge(edge, view, portsByNode, worldPoint);
    if (distance <= bestDistance && (distance < bestDistance || bestEdgeId === undefined || edge.id < bestEdgeId)) {
      bestDistance = distance;
      bestEdgeId = edge.id;
    }
  };

  if (
    isTrustedKernelView(view) &&
    isTrustedPortSnapshot(ports) &&
    view.snapshot.edges.length > EDGE_SPATIAL_INDEX_THRESHOLD &&
    Number.isFinite(worldPoint.x) &&
    Number.isFinite(worldPoint.y)
  ) {
    const searchRadius = maxWorldDistance * (1 + 1e-9) + 1e-6;
    const minX = worldPoint.x - searchRadius;
    const maxX = worldPoint.x + searchRadius;
    const minY = worldPoint.y - searchRadius;
    const maxY = worldPoint.y + searchRadius;
    if (
      Number.isFinite(minX) &&
      Number.isFinite(maxX) &&
      Number.isFinite(minY) &&
      Number.isFinite(maxY) &&
      minX <= maxX &&
      minY <= maxY
    ) {
      const cache = getEdgeDropSpatialCache(view, ports, portsByNode);
      const candidateIds = cache.index.queryRect({ minX, minY, maxX, maxY });
      for (const edgeId of candidateIds) {
        const edge = view.query.getEdge(edgeId);
        if (edge !== undefined) evaluateEdge(edge);
      }
      for (const edgeId of cache.unindexedEdgeIds) {
        const edge = view.query.getEdge(edgeId);
        if (edge !== undefined) evaluateEdge(edge);
      }
      return bestEdgeId;
    }
  }

  for (const edge of view.snapshot.edges) {
    evaluateEdge(edge);
  }

  return bestEdgeId;
}

function distanceToEdge(
  edge: CanvasEdge,
  view: CanvasView,
  portsByNode: ReadonlyMap<NodeId, NodePortSnapshot>,
  worldPoint: Point,
): number {
  const sourcePoint = resolveEdgeEndpointWorldPoint(
    view.query.getNode(edge.source.nodeId),
    edge.source,
    'source',
    portsByNode,
  );
  const targetPoint = resolveEdgeEndpointWorldPoint(
    view.query.getNode(edge.target.nodeId),
    edge.target,
    'target',
    portsByNode,
  );
  const vertices: Point[] =
    edge.waypoints && edge.waypoints.length > 0
      ? [sourcePoint, ...edge.waypoints, targetPoint]
      : [sourcePoint, targetPoint];
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < vertices.length - 1; index += 1) {
    const distance = distanceToSegment(worldPoint, vertices[index]!, vertices[index + 1]!);
    if (distance < best) best = distance;
  }
  return best;
}

function resolveEdgeEndpointWorldPoint(
  node: CanvasNode | undefined,
  endpoint: EdgeEndpoint,
  role: ConnectionAnchorRole,
  portsByNode: ReadonlyMap<NodeId, NodePortSnapshot>,
): Point {
  if (!node) return { x: 0, y: 0 };
  if (!node.size) return node.position;
  if (endpoint.portId !== undefined) {
    const nodePorts = portsByNode.get(node.id);
    if (nodePorts) {
      const geometry = computeNodePortPoints(node, nodePorts.ports).find((item) => item.portId === endpoint.portId);
      if (geometry) return geometry.worldPoint;
    }
  }
  return {
    x: role === 'source' ? node.position.x + node.size.width : node.position.x,
    y: node.position.y + node.size.height / 2,
  };
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq <= 0 || !Number.isFinite(lengthSq)) {
    return Math.hypot(point.x - start.x, point.y - start.y);
  }
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSq));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function collectMagneticCandidateNodes(
  view: CanvasView,
  viewport: Viewport,
  pointerScreenPoint: Point,
  radius: number,
  outOfBoundsNodeIds: readonly NodeId[],
): readonly CanvasNode[] {
  if (
    isTrustedKernelView(view) &&
    viewport.zoom > 0 &&
    Number.isFinite(viewport.zoom) &&
    Number.isFinite(viewport.x) &&
    Number.isFinite(viewport.y) &&
    Number.isFinite(pointerScreenPoint.x) &&
    Number.isFinite(pointerScreenPoint.y)
  ) {
    const worldRadius = radius / viewport.zoom;
    const pointerWorldX = (pointerScreenPoint.x - viewport.x) / viewport.zoom;
    const pointerWorldY = (pointerScreenPoint.y - viewport.y) / viewport.zoom;
    if (Number.isFinite(worldRadius) && Number.isFinite(pointerWorldX) && Number.isFinite(pointerWorldY)) {
      const searchMargin = worldRadius * (1 + 1e-9) + 1e-6;
      const minX = pointerWorldX - searchMargin;
      const maxX = pointerWorldX + searchMargin;
      const minY = pointerWorldY - searchMargin;
      const maxY = pointerWorldY + searchMargin;
      if (
        Number.isFinite(minX) &&
        Number.isFinite(maxX) &&
        Number.isFinite(minY) &&
        Number.isFinite(maxY) &&
        minX <= maxX &&
        minY <= maxY
      ) {
        const spatialNodes = view.query.queryNodesInRect({ minX, minY, maxX, maxY });
        if (outOfBoundsNodeIds.length === 0) return spatialNodes;
        const seen = new Set<NodeId>();
        const combined: CanvasNode[] = [];
        for (const node of spatialNodes) {
          seen.add(node.id);
          combined.push(node);
        }
        for (const id of outOfBoundsNodeIds) {
          if (seen.has(id)) continue;
          const node = view.query.getNode(id);
          if (node !== undefined) {
            seen.add(id);
            combined.push(node);
          }
        }
        return combined;
      }
    }
  }
  return view.snapshot.nodes;
}

function getPortIndexCache(ports: PortSnapshot): PortIndexCache {
  // Cache only PortSnapshots minted by PortRuntime (deeply frozen and immutable).
  // Untrusted or shallow-frozen external objects may mutate inner nodes/ports after call.
  const canCache = isTrustedPortSnapshot(ports);
  if (canCache) {
    const cached = portIndexCache.get(ports);
    if (cached !== undefined) return cached;
  }
  const byNode = new Map<NodeId, NodePortSnapshot>();
  const outOfBoundsNodeIds: NodeId[] = [];
  for (const entry of ports.nodes) {
    byNode.set(entry.nodeId, entry);
    for (const port of entry.ports) {
      if (port.offset !== undefined && (!Number.isFinite(port.offset) || port.offset < 0 || port.offset > 1)) {
        outOfBoundsNodeIds.push(entry.nodeId);
        break;
      }
    }
  }
  const built: PortIndexCache = { byNode, outOfBoundsNodeIds };
  if (canCache) portIndexCache.set(ports, built);
  return built;
}

function getEdgeDropSpatialCache(
  view: CanvasView,
  ports: PortSnapshot,
  portsByNode: ReadonlyMap<NodeId, NodePortSnapshot>,
): EdgeDropSpatialCache {
  // Caller guarantees isTrustedKernelView(view) && isTrustedPortSnapshot(ports),
  // ensuring view.snapshot and view.query are same-origin and ports are deeply immutable.
  const byPort = edgeDropSpatialCache.get(view.snapshot);
  const cached = byPort?.get(ports);
  if (cached !== undefined) return cached;

  const index = createSpatialIndex<EdgeId>();
  const entries: SpatialEntry<EdgeId>[] = [];
  const unindexedEdgeIds: EdgeId[] = [];

  for (const edge of view.snapshot.edges) {
    const sourcePoint = resolveEdgeEndpointWorldPoint(
      view.query.getNode(edge.source.nodeId),
      edge.source,
      'source',
      portsByNode,
    );
    const targetPoint = resolveEdgeEndpointWorldPoint(
      view.query.getNode(edge.target.nodeId),
      edge.target,
      'target',
      portsByNode,
    );
    let minX = Math.min(sourcePoint.x, targetPoint.x);
    let maxX = Math.max(sourcePoint.x, targetPoint.x);
    let minY = Math.min(sourcePoint.y, targetPoint.y);
    let maxY = Math.max(sourcePoint.y, targetPoint.y);
    let allFinite =
      Number.isFinite(sourcePoint.x) &&
      Number.isFinite(sourcePoint.y) &&
      Number.isFinite(targetPoint.x) &&
      Number.isFinite(targetPoint.y);

    if (allFinite && edge.waypoints !== undefined) {
      for (const wp of edge.waypoints) {
        if (!Number.isFinite(wp.x) || !Number.isFinite(wp.y)) {
          allFinite = false;
          break;
        }
        if (wp.x < minX) minX = wp.x;
        if (wp.x > maxX) maxX = wp.x;
        if (wp.y < minY) minY = wp.y;
        if (wp.y > maxY) maxY = wp.y;
      }
    }

    if (allFinite) {
      entries.push({ id: edge.id, bounds: { minX, minY, maxX, maxY } });
    } else {
      unindexedEdgeIds.push(edge.id);
    }
  }

  index.bulkLoad(entries);
  const built: EdgeDropSpatialCache = { index, unindexedEdgeIds };
  let targetByPort = edgeDropSpatialCache.get(view.snapshot);
  if (targetByPort === undefined) {
    targetByPort = new WeakMap<PortSnapshot, EdgeDropSpatialCache>();
    edgeDropSpatialCache.set(view.snapshot, targetByPort);
  }
  targetByPort.set(ports, built);
  return built;
}

function resolvePortSide(definition: Pick<PortDefinition, 'role' | 'side'>): PortSide {
  return definition.side ?? (definition.role === 'target' ? 'left' : 'right');
}

function computeNodePortPoints(
  node: CanvasNode,
  definitions: readonly PortDefinition[],
): readonly Readonly<{ portId: string; role: ConnectionAnchorRole; worldPoint: Point }>[] {
  if (!node.size) return [];
  const sideCounts: Record<PortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const definition of definitions) {
    sideCounts[resolvePortSide(definition)] += 1;
  }
  const sideCursor: Record<PortSide, number> = { top: 0, right: 0, bottom: 0, left: 0 };
  const { x, y } = node.position;
  const { width, height } = node.size;
  return definitions.map((definition) => {
    const side = resolvePortSide(definition);
    const index = sideCursor[side];
    sideCursor[side] = index + 1;
    const count = sideCounts[side];
    const along = (extent: number): number => {
      if (definition.offset !== undefined) return extent * definition.offset;
      const scaled = extent * (index + 1);
      return Number.isFinite(scaled) ? scaled / (count + 1) : extent * ((index + 1) / (count + 1));
    };
    let worldPoint: Point;
    switch (side) {
      case 'top':
        worldPoint = { x: x + along(width), y };
        break;
      case 'right':
        worldPoint = { x: x + width, y: y + along(height) };
        break;
      case 'bottom':
        worldPoint = { x: x + along(width), y: y + height };
        break;
      case 'left':
        worldPoint = { x, y: y + along(height) };
        break;
    }
    return { portId: definition.id, role: definition.role, worldPoint };
  });
}
