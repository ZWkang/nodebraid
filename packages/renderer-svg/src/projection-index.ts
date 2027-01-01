import type {
  EdgeWaypointDragInteractionProjection,
  NodeDragInteractionProjection,
  NodeResizeInteractionProjection,
} from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, GraphChange, NodeId, Point } from '@nodebraid/kernel';
import type { NodePortSnapshot, PortSnapshot } from '@nodebraid/port-api';
import { createSpatialIndex, type SpatialEntry, type SpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';

import {
  buildEdgeLaneMap,
  computeRoutedEdgeBounds,
  createDefaultEdgeRoute,
  endpointPairKey,
  isDefaultRoutedEdge,
  routeBoundsToWorldBounds,
  type EdgeGeometries,
  type EdgeGeometryErrorCode,
  type EdgeLaneInfo,
  type EdgePresentations,
} from './edge-geometry';
import { FLAT_NODE_HIERARCHY, type NodeHierarchy } from './node-hierarchy';
import { buildPortsByNode, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';
import { translateEdgeForDrag } from './svg-projection';

export interface CommitDomDelta {
  readonly addedNodes: ReadonlyMap<NodeId, SVGElement>;
  readonly removedNodeIds: ReadonlySet<NodeId>;
  readonly addedEdges: ReadonlyMap<EdgeId, SVGElement>;
  readonly replacedEdges: ReadonlyMap<EdgeId, SVGElement>;
  readonly removedEdgeIds: ReadonlySet<EdgeId>;
  readonly updatedConnectionTargets: ReadonlyMap<NodeId, SVGCircleElement[]>;
  readonly removedConnectionTargetNodeIds: ReadonlySet<NodeId>;
}

export interface CommitLanePlan {
  readonly updatedGroups: ReadonlyMap<string, EdgeId[]>;
  readonly updatedLanes: ReadonlyMap<EdgeId, EdgeLaneInfo>;
  readonly removedEdgeIds: ReadonlySet<EdgeId>;
  readonly affectedEdgeIds: ReadonlySet<EdgeId>;
}

export interface PortSnapshotDelta {
  readonly updated: ReadonlyMap<NodeId, NodePortSnapshot>;
  readonly removed: ReadonlySet<NodeId>;
  readonly changedNodeIds: ReadonlySet<NodeId>;
}

/** Authoritative DOM element maps, graph adjacency, routing lanes, and AABB spatial indexes for one SVG Renderer. */
export class SvgProjectionIndex {
  nodeElements = new Map<NodeId, SVGElement>();
  edgeElements = new Map<EdgeId, SVGElement>();
  connectionTargetElements = new Map<NodeId, SVGCircleElement[]>();
  edgeEndpointElements = new Map<string, SVGCircleElement>();
  edgeWaypointElements = new Map<string, SVGCircleElement>();
  resizeHandleElements = new Map<string, SVGRectElement>();
  connectionPreviewElement: SVGElement | null = null;
  boxSelectionElement: SVGRectElement | null = null;
  transientOverlayElement: SVGGElement | null = null;
  alignmentGuidesElement: SVGGElement | null = null;
  dropTargetElement: SVGElement | null = null;
  resizePreviewElement: SVGRectElement | null = null;
  selectedNodeIds = new Set<NodeId>();
  selectedEdgeIds = new Set<EdgeId>();
  reconnectingEdgeId: EdgeId | null = null;
  lastCullingBounds: WorldBounds | undefined = undefined;
  hierarchy: NodeHierarchy = FLAT_NODE_HIERARCHY;

  baselineNodes = new Map<NodeId, CanvasNode>();
  baselineEdges = new Map<EdgeId, CanvasEdge>();
  incidentEdges = new Map<NodeId, Set<EdgeId>>();
  portsByNode = new Map<NodeId, NodePortSnapshot>();
  laneGroups = new Map<string, EdgeId[]>();
  laneInfo = new Map<EdgeId, EdgeLaneInfo>();
  orthogonalAvoidEdgeIds = new Set<EdgeId>();
  dragNodes = new Map<NodeId, CanvasNode>();
  dragEdges = new Map<EdgeId, CanvasEdge>();

  readonly nodeSpatial: SpatialIndex<NodeId> = createSpatialIndex<NodeId>();
  readonly edgeSpatial: SpatialIndex<EdgeId> = createSpatialIndex<EdgeId>();

  readonly getEffectiveNode = (id: NodeId): CanvasNode | undefined => {
    return this.dragNodes.get(id) ?? this.baselineNodes.get(id);
  };

  readonly getEffectiveEdge = (id: EdgeId): CanvasEdge | undefined => {
    return this.dragEdges.get(id) ?? this.baselineEdges.get(id);
  };

  applyDomDelta(domDelta: CommitDomDelta, cullingBounds?: WorldBounds): void {
    for (const id of domDelta.removedNodeIds) this.nodeElements.delete(id);
    for (const [id, element] of domDelta.addedNodes) this.nodeElements.set(id, element);
    for (const id of domDelta.removedEdgeIds) this.edgeElements.delete(id);
    for (const [id, element] of domDelta.replacedEdges) this.edgeElements.set(id, element);
    for (const [id, element] of domDelta.addedEdges) this.edgeElements.set(id, element);
    for (const id of domDelta.removedConnectionTargetNodeIds) this.connectionTargetElements.delete(id);
    for (const [id, circles] of domDelta.updatedConnectionTargets) this.connectionTargetElements.set(id, circles);
    if (cullingBounds !== undefined) this.lastCullingBounds = cullingBounds;
  }

  reset(
    snapshot: CanvasSnapshot,
    ports: PortSnapshot,
    dom: {
      readonly nodeElements: Map<NodeId, SVGElement>;
      readonly edgeElements: Map<EdgeId, SVGElement>;
      readonly connectionTargetElements: Map<NodeId, SVGCircleElement[]>;
    },
    edgeGeometries?: EdgeGeometries,
    edgePresentations?: EdgePresentations,
    selectedNodeIds?: readonly NodeId[],
    selectedEdgeIds?: readonly EdgeId[],
    edgeEndpointElements?: Map<string, SVGCircleElement>,
    options?: Readonly<{
      readonly cullingBounds?: WorldBounds;
      readonly nodeEntries?: readonly SpatialEntry<NodeId>[];
      readonly edgeEntries?: readonly SpatialEntry<EdgeId>[];
      readonly hierarchy?: NodeHierarchy;
      readonly edgeWaypointElements?: Map<string, SVGCircleElement>;
      readonly resizeHandleElements?: Map<string, SVGRectElement>;
    }>,
  ): void {
    this.nodeElements = dom.nodeElements;
    this.edgeElements = dom.edgeElements;
    this.connectionTargetElements = dom.connectionTargetElements;
    this.edgeEndpointElements = edgeEndpointElements ?? new Map();
    this.edgeWaypointElements = options?.edgeWaypointElements ?? new Map();
    this.resizeHandleElements = options?.resizeHandleElements ?? new Map();
    this.connectionPreviewElement = null;
    this.boxSelectionElement = null;
    this.transientOverlayElement = null;
    this.alignmentGuidesElement = null;
    this.dropTargetElement = null;
    this.resizePreviewElement = null;
    this.selectedNodeIds = new Set(selectedNodeIds ?? []);
    this.selectedEdgeIds = new Set(selectedEdgeIds ?? []);
    this.reconnectingEdgeId = null;
    this.lastCullingBounds = options?.cullingBounds;
    this.hierarchy = options?.hierarchy ?? FLAT_NODE_HIERARCHY;
    this.dragNodes.clear();
    this.dragEdges.clear();

    this.baselineNodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
    this.baselineEdges = new Map(snapshot.edges.map((edge) => [edge.id, edge]));
    this.incidentEdges = buildIncidentEdges(snapshot.edges);
    this.portsByNode = buildPortsByNode(ports);
    const laneMap = buildEdgeLaneMap(snapshot.edges);
    this.laneGroups = laneMap.groups;
    this.laneInfo = laneMap.lanes;
    this.orthogonalAvoidEdgeIds.clear();
    if (edgePresentations) {
      for (const [edgeId, presentation] of edgePresentations) {
        if (presentation.path === 'orthogonal-avoid') this.orthogonalAvoidEdgeIds.add(edgeId);
      }
    }

    this.nodeSpatial.clear();
    if (options?.nodeEntries) {
      this.nodeSpatial.bulkLoad(options.nodeEntries);
    } else {
      const nodeEntries: SpatialEntry<NodeId>[] = [];
      for (const node of snapshot.nodes) {
        if (node.size) nodeEntries.push({ id: node.id, bounds: computeNodeBounds(node) });
      }
      this.nodeSpatial.bulkLoad(nodeEntries);
    }

    this.edgeSpatial.clear();
    if (options?.edgeEntries) {
      this.edgeSpatial.bulkLoad(options.edgeEntries);
    } else {
      const edgeEntries: SpatialEntry<EdgeId>[] = [];
      for (const edge of snapshot.edges) {
        const geometry = edgeGeometries?.get(edge.id);
        edgeEntries.push({
          id: edge.id,
          bounds: geometry
            ? computeRoutedEdgeBounds(geometry)
            : computeStraightEdgeBounds(edge, this.getEffectiveNode, ports, this.portsByNode),
        });
      }
      this.edgeSpatial.bulkLoad(edgeEntries);
    }
  }

  applyDragDelta(
    nextDrag:
      NodeDragInteractionProjection | NodeResizeInteractionProjection | EdgeWaypointDragInteractionProjection | null,
    dirtyNodeIds: ReadonlySet<NodeId>,
    dirtyEdgeIds: ReadonlySet<EdgeId>,
    ports: PortSnapshot,
    edgeGeometries?: EdgeGeometries,
    options?: Readonly<{
      readonly domDelta?: CommitDomDelta;
      readonly cullingBounds?: WorldBounds;
      readonly nodeBounds?: ReadonlyMap<NodeId, WorldBounds>;
      readonly edgeBounds?: ReadonlyMap<EdgeId, WorldBounds>;
    }>,
  ): void {
    if (options?.domDelta) this.applyDomDelta(options.domDelta, options.cullingBounds);
    else if (options?.cullingBounds !== undefined) this.lastCullingBounds = options.cullingBounds;
    this.syncDragOverlay(nextDrag);
    for (const nodeId of dirtyNodeIds) {
      const precomputed = options?.nodeBounds?.get(nodeId);
      if (precomputed) {
        this.nodeSpatial.update({ id: nodeId, bounds: precomputed });
        continue;
      }
      const node = this.getEffectiveNode(nodeId);
      if (node?.size) this.nodeSpatial.update({ id: nodeId, bounds: computeNodeBounds(node) });
      else this.nodeSpatial.remove(nodeId);
    }
    for (const edgeId of dirtyEdgeIds) {
      const precomputed = options?.edgeBounds?.get(edgeId);
      if (precomputed) {
        this.edgeSpatial.update({ id: edgeId, bounds: precomputed });
        continue;
      }
      const edge = this.getEffectiveEdge(edgeId);
      if (!edge) continue;
      const geometry = edgeGeometries?.get(edgeId);
      const bounds = geometry
        ? computeRoutedEdgeBounds(geometry)
        : computeStraightEdgeBounds(edge, this.getEffectiveNode, ports, this.portsByNode);
      this.edgeSpatial.update({ id: edgeId, bounds });
    }
  }

  applyCommitDelta(
    changes: readonly GraphChange[],
    domDelta: CommitDomDelta,
    lanePlan: CommitLanePlan,
    nextPorts: PortSnapshot,
    portDelta: PortSnapshotDelta,
    nextDrag:
      NodeDragInteractionProjection | NodeResizeInteractionProjection | EdgeWaypointDragInteractionProjection | null,
    dirtyNodeIds: ReadonlySet<NodeId>,
    dirtyEdgeIds: ReadonlySet<EdgeId>,
    edgeGeometries?: EdgeGeometries,
    edgePresentations?: EdgePresentations,
    options?: Readonly<{
      readonly cullingBounds?: WorldBounds;
      readonly nodeBounds?: ReadonlyMap<NodeId, WorldBounds>;
      readonly edgeBounds?: ReadonlyMap<EdgeId, WorldBounds>;
      readonly hierarchy?: NodeHierarchy;
    }>,
  ): void {
    this.applyDomDelta(domDelta, options?.cullingBounds);
    if (options?.hierarchy !== undefined) this.hierarchy = options.hierarchy;

    for (const change of changes) {
      if (change.entity === 'node') {
        if (change.after === null) {
          this.baselineNodes.delete(change.id);
          this.nodeSpatial.remove(change.id);
        } else {
          this.baselineNodes.set(change.id, change.after);
        }
      } else {
        if (change.before !== null) unlinkIncidentEdge(this.incidentEdges, change.before);
        if (change.after === null) {
          this.baselineEdges.delete(change.id);
          this.orthogonalAvoidEdgeIds.delete(change.id);
          this.edgeSpatial.remove(change.id);
        } else {
          this.baselineEdges.set(change.id, change.after);
          linkIncidentEdge(this.incidentEdges, change.after);
          if (edgePresentations?.get(change.id)?.path === 'orthogonal-avoid') {
            this.orthogonalAvoidEdgeIds.add(change.id);
          } else {
            this.orthogonalAvoidEdgeIds.delete(change.id);
          }
        }
      }
    }

    for (const id of lanePlan.removedEdgeIds) this.laneInfo.delete(id);
    for (const [key, group] of lanePlan.updatedGroups) {
      if (group.length === 0) this.laneGroups.delete(key);
      else this.laneGroups.set(key, group);
    }
    for (const [id, info] of lanePlan.updatedLanes) this.laneInfo.set(id, info);

    for (const id of portDelta.removed) this.portsByNode.delete(id);
    for (const [id, entry] of portDelta.updated) this.portsByNode.set(id, entry);
    this.syncDragOverlay(nextDrag);

    for (const nodeId of dirtyNodeIds) {
      const precomputed = options?.nodeBounds?.get(nodeId);
      if (precomputed) {
        this.nodeSpatial.update({ id: nodeId, bounds: precomputed });
        continue;
      }
      const node = this.getEffectiveNode(nodeId);
      if (node?.size) this.nodeSpatial.update({ id: nodeId, bounds: computeNodeBounds(node) });
      else this.nodeSpatial.remove(nodeId);
    }
    for (const edgeId of dirtyEdgeIds) {
      const precomputed = options?.edgeBounds?.get(edgeId);
      if (precomputed) {
        this.edgeSpatial.update({ id: edgeId, bounds: precomputed });
        continue;
      }
      const edge = this.getEffectiveEdge(edgeId);
      if (!edge) {
        this.edgeSpatial.remove(edgeId);
        continue;
      }
      const geometry = edgeGeometries?.get(edgeId);
      const bounds = geometry
        ? computeRoutedEdgeBounds(geometry)
        : computeStraightEdgeBounds(edge, this.getEffectiveNode, nextPorts, this.portsByNode);
      this.edgeSpatial.update({ id: edgeId, bounds });
    }
  }

  private syncDragOverlay(
    nextDrag:
      NodeDragInteractionProjection | NodeResizeInteractionProjection | EdgeWaypointDragInteractionProjection | null,
  ): void {
    this.dragNodes.clear();
    this.dragEdges.clear();
    if (!nextDrag) return;
    if (nextDrag.type === 'node-resize') {
      const base = this.baselineNodes.get(nextDrag.nodeId);
      if (base) this.dragNodes.set(nextDrag.nodeId, { ...base, position: nextDrag.position, size: nextDrag.size });
      return;
    }
    if (nextDrag.type === 'edge-waypoint-drag') {
      const base = this.baselineEdges.get(nextDrag.edgeId);
      if (base) {
        this.dragEdges.set(
          nextDrag.edgeId,
          nextDrag.waypoints.length > 0
            ? { ...base, waypoints: nextDrag.waypoints }
            : { id: base.id, type: base.type, source: base.source, target: base.target, data: base.data },
        );
      }
      return;
    }
    const candidates = new Map<NodeId, Readonly<{ basePosition: Point; position: Point }>>();
    for (const candidate of nextDrag.nodes) {
      candidates.set(candidate.nodeId, candidate);
      const base = this.baselineNodes.get(candidate.nodeId);
      if (base) this.dragNodes.set(candidate.nodeId, { ...base, position: candidate.position });
    }
    const candidateEdgeIds = collectIncidentEdgeIds(this.incidentEdges, candidates.keys());
    for (const edgeId of candidateEdgeIds) {
      const baseEdge = this.baselineEdges.get(edgeId);
      if (!baseEdge || baseEdge.waypoints === undefined || baseEdge.waypoints.length === 0) continue;
      const translated = translateEdgeForDrag(baseEdge, candidates);
      if (translated !== baseEdge) this.dragEdges.set(edgeId, translated);
    }
  }

  setSelection(nodeIds: readonly NodeId[] | Set<NodeId>, edgeIds: readonly EdgeId[] | Set<EdgeId>): void {
    this.selectedNodeIds = nodeIds instanceof Set ? nodeIds : new Set(nodeIds);
    this.selectedEdgeIds = edgeIds instanceof Set ? edgeIds : new Set(edgeIds);
  }

  firstTransientInteractionElement(interactionLayer: SVGGElement): Element | null {
    for (const element of this.edgeEndpointElements.values()) {
      if (element.parentNode === interactionLayer) return element;
    }
    for (const element of this.edgeWaypointElements.values()) {
      if (element.parentNode === interactionLayer) return element;
    }
    for (const element of this.resizeHandleElements.values()) {
      if (element.parentNode === interactionLayer) return element;
    }
    return this.firstOverlayElement(interactionLayer);
  }

  firstOverlayElement(interactionLayer: SVGGElement): Element | null {
    if (this.connectionPreviewElement?.parentNode === interactionLayer) return this.connectionPreviewElement;
    if (this.boxSelectionElement?.parentNode === interactionLayer) return this.boxSelectionElement;
    if (this.transientOverlayElement?.parentNode === interactionLayer) return this.transientOverlayElement;
    if (this.alignmentGuidesElement?.parentNode === interactionLayer) return this.alignmentGuidesElement;
    if (this.dropTargetElement?.parentNode === interactionLayer) return this.dropTargetElement;
    if (this.resizePreviewElement?.parentNode === interactionLayer) return this.resizePreviewElement;
    return null;
  }
}

export function planCommitLaneChanges(index: SvgProjectionIndex, changes: readonly GraphChange[]): CommitLanePlan {
  const affectedGroupKeys = new Set<string>();
  const removedEdgeIds = new Set<EdgeId>();
  const removedByGroup = new Map<string, Set<EdgeId>>();
  const addedByGroup = new Map<string, EdgeId[]>();

  for (const change of changes) {
    if (change.entity !== 'edge') continue;
    const beforeKey = change.before ? endpointPairKey(change.before.source, change.before.target) : undefined;
    const afterKey = change.after ? endpointPairKey(change.after.source, change.after.target) : undefined;
    if (change.after === null) removedEdgeIds.add(change.id);
    if (beforeKey === afterKey) continue;
    if (beforeKey !== undefined) {
      affectedGroupKeys.add(beforeKey);
      let removed = removedByGroup.get(beforeKey);
      if (!removed) {
        removed = new Set();
        removedByGroup.set(beforeKey, removed);
      }
      removed.add(change.id);
    }
    if (afterKey !== undefined) {
      affectedGroupKeys.add(afterKey);
      let added = addedByGroup.get(afterKey);
      if (!added) {
        added = [];
        addedByGroup.set(afterKey, added);
      }
      added.push(change.id);
    }
  }

  const updatedGroups = new Map<string, EdgeId[]>();
  const updatedLanes = new Map<EdgeId, EdgeLaneInfo>();
  const affectedEdgeIds = new Set<EdgeId>();

  for (const key of affectedGroupKeys) {
    const removed = removedByGroup.get(key);
    const added = addedByGroup.get(key) ?? [];
    const surviving = (index.laneGroups.get(key) ?? []).filter((id) => !removed?.has(id));
    const nextGroup = [...surviving, ...added].sort(compareIds);
    updatedGroups.set(key, nextGroup);
    nextGroup.forEach((id, laneIndex) => {
      updatedLanes.set(id, { groupKey: key, index: laneIndex, count: nextGroup.length });
      affectedEdgeIds.add(id);
    });
  }

  return { updatedGroups, updatedLanes, removedEdgeIds, affectedEdgeIds };
}

export function collectIncidentEdgeIds(
  incidentEdges: ReadonlyMap<NodeId, ReadonlySet<EdgeId>>,
  nodeIds: Iterable<NodeId>,
): Set<EdgeId> {
  const result = new Set<EdgeId>();
  for (const nodeId of nodeIds) {
    const incident = incidentEdges.get(nodeId);
    if (!incident) continue;
    for (const edgeId of incident) result.add(edgeId);
  }
  return result;
}

export function diffPortSnapshots(previous: PortSnapshot | undefined, next: PortSnapshot): PortSnapshotDelta {
  const updated = new Map<NodeId, NodePortSnapshot>();
  const removed = new Set<NodeId>();
  const changedNodeIds = new Set<NodeId>();
  if (previous !== undefined && previous.nodes === next.nodes) {
    return { updated, removed, changedNodeIds };
  }
  const prevNodes = previous?.nodes ?? [];
  const nextNodes = next.nodes;
  let pi = 0;
  let ni = 0;
  while (pi < prevNodes.length && ni < nextNodes.length) {
    const prevEntry = prevNodes[pi]!;
    const nextEntry = nextNodes[ni]!;
    if (prevEntry.nodeId === nextEntry.nodeId) {
      if (prevEntry !== nextEntry) {
        updated.set(nextEntry.nodeId, nextEntry);
        if (!nodePortSnapshotsEqual(prevEntry, nextEntry)) {
          changedNodeIds.add(nextEntry.nodeId);
        }
      }
      pi += 1;
      ni += 1;
    } else if (prevEntry.nodeId < nextEntry.nodeId) {
      removed.add(prevEntry.nodeId);
      changedNodeIds.add(prevEntry.nodeId);
      pi += 1;
    } else {
      updated.set(nextEntry.nodeId, nextEntry);
      changedNodeIds.add(nextEntry.nodeId);
      ni += 1;
    }
  }
  while (pi < prevNodes.length) {
    const prevEntry = prevNodes[pi]!;
    removed.add(prevEntry.nodeId);
    changedNodeIds.add(prevEntry.nodeId);
    pi += 1;
  }
  while (ni < nextNodes.length) {
    const nextEntry = nextNodes[ni]!;
    updated.set(nextEntry.nodeId, nextEntry);
    changedNodeIds.add(nextEntry.nodeId);
    ni += 1;
  }
  return { updated, removed, changedNodeIds };
}

export function computeNodeBounds(node: CanvasNode): WorldBounds {
  const minX = clampFiniteCoordinate(node.position.x);
  const minY = clampFiniteCoordinate(node.position.y);
  const maxX = Math.max(minX, clampFiniteCoordinate(node.position.x + node.size!.width));
  const maxY = Math.max(minY, clampFiniteCoordinate(node.position.y + node.size!.height));
  return { minX, minY, maxX, maxY };
}

export function computeStraightEdgeBounds(
  edge: CanvasEdge,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): WorldBounds {
  if (isDefaultRoutedEdge(edge)) {
    const route = createDefaultEdgeRoute(edge, getNode, ports, portsByNode, errorCode);
    return routeBoundsToWorldBounds(route.bounds, route.sourceHandle, route.targetHandle);
  }
  const source = resolveEdgeEndpointPoint(getNode, ports, edge.source, 'source', edge.id, false, portsByNode);
  const target = resolveEdgeEndpointPoint(getNode, ports, edge.target, 'target', edge.id, false, portsByNode);
  const sx = clampFiniteCoordinate(source.x);
  const sy = clampFiniteCoordinate(source.y);
  const tx = clampFiniteCoordinate(target.x);
  const ty = clampFiniteCoordinate(target.y);
  return {
    minX: Math.min(sx, tx),
    minY: Math.min(sy, ty),
    maxX: Math.max(sx, tx),
    maxY: Math.max(sy, ty),
  };
}

/** @internal */
export function clampFiniteCoordinate(value: number): number {
  if (Number.isFinite(value)) return value === 0 ? 0 : value;
  if (value === Number.POSITIVE_INFINITY) return Number.MAX_VALUE;
  if (value === Number.NEGATIVE_INFINITY) return -Number.MAX_VALUE;
  return 0;
}

function buildIncidentEdges(edges: readonly CanvasEdge[]): Map<NodeId, Set<EdgeId>> {
  const incident = new Map<NodeId, Set<EdgeId>>();
  for (const edge of edges) linkIncidentEdge(incident, edge);
  return incident;
}

function linkIncidentEdge(incident: Map<NodeId, Set<EdgeId>>, edge: CanvasEdge): void {
  addIncident(incident, edge.source.nodeId, edge.id);
  addIncident(incident, edge.target.nodeId, edge.id);
}

function unlinkIncidentEdge(incident: Map<NodeId, Set<EdgeId>>, edge: CanvasEdge): void {
  removeIncident(incident, edge.source.nodeId, edge.id);
  removeIncident(incident, edge.target.nodeId, edge.id);
}

function addIncident(incident: Map<NodeId, Set<EdgeId>>, nodeId: NodeId, edgeId: EdgeId): void {
  let set = incident.get(nodeId);
  if (!set) {
    set = new Set();
    incident.set(nodeId, set);
  }
  set.add(edgeId);
}

function removeIncident(incident: Map<NodeId, Set<EdgeId>>, nodeId: NodeId, edgeId: EdgeId): void {
  const set = incident.get(nodeId);
  if (!set) return;
  set.delete(edgeId);
  if (set.size === 0) incident.delete(nodeId);
}

function nodePortSnapshotsEqual(left: NodePortSnapshot, right: NodePortSnapshot | undefined): boolean {
  if (!right || left.ports.length !== right.ports.length) return false;
  for (let index = 0; index < left.ports.length; index += 1) {
    const a = left.ports[index]!;
    const b = right.ports[index]!;
    if (
      a.id !== b.id ||
      a.role !== b.role ||
      a.side !== b.side ||
      a.offset !== b.offset ||
      a.order !== b.order ||
      a.label !== b.label
    ) {
      return false;
    }
  }
  return true;
}

/** @internal */
export function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
