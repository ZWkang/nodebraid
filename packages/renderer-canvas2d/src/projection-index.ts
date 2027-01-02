import type {
  EdgeWaypointDragInteractionProjection,
  NodeDragInteractionProjection,
  NodeResizeInteractionProjection,
} from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, GraphChange, NodeId, Point } from '@nodebraid/kernel';
import type { NodePortSnapshot, PortSnapshot } from '@nodebraid/port-api';
import {
  commitChangesHierarchy,
  computeNodeHierarchy,
  FLAT_NODE_HIERARCHY,
  type NodeHierarchy,
} from '@nodebraid/renderer-api/internal';
import { createSpatialIndex, type SpatialEntry, type SpatialIndex, type WorldBounds } from '@nodebraid/spatial-index';

import {
  buildEdgeLaneMap,
  clampFiniteCoordinate,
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
import { buildPortsByNode, resolveEdgeEndpointPoint, type PortsByNode } from './port-geometry';
import { translateEdgeForDrag, validateNodeGeometry } from './renderer-state';

/** @internal */
export interface CommitLanePlan {
  readonly updatedGroups: ReadonlyMap<string, EdgeId[]>;
  readonly updatedLanes: ReadonlyMap<EdgeId, EdgeLaneInfo>;
  readonly removedEdgeIds: ReadonlySet<EdgeId>;
  readonly affectedEdgeIds: ReadonlySet<EdgeId>;
}

/** @internal */
export interface PortSnapshotDelta {
  readonly updated: ReadonlyMap<NodeId, NodePortSnapshot>;
  readonly removed: ReadonlySet<NodeId>;
  readonly changedNodeIds: ReadonlySet<NodeId>;
}

/** @internal */
export interface ResetSpatialEntries {
  readonly nodeEntries: readonly SpatialEntry<NodeId>[];
  readonly edgeEntries: readonly SpatialEntry<EdgeId>[];
}

/** Authoritative graph maps, adjacency, routing lanes, selection sets, and AABB spatial indexes for one Canvas 2D Renderer. */
/** @internal */
export class Canvas2dProjectionIndex {
  selectedNodeIds = new Set<NodeId>();
  selectedEdgeIds = new Set<EdgeId>();
  reconnectingEdgeId: EdgeId | null = null;

  baselineNodes = new Map<NodeId, CanvasNode>();
  baselineEdges = new Map<EdgeId, CanvasEdge>();
  incidentEdges = new Map<NodeId, Set<EdgeId>>();
  portsByNode = new Map<NodeId, NodePortSnapshot>();
  laneGroups = new Map<string, EdgeId[]>();
  laneInfo = new Map<EdgeId, EdgeLaneInfo>();
  orthogonalAvoidEdgeIds = new Set<EdgeId>();
  dragNodes = new Map<NodeId, CanvasNode>();
  dragEdges = new Map<EdgeId, CanvasEdge>();
  hierarchy: NodeHierarchy = FLAT_NODE_HIERARCHY;

  readonly nodeSpatial: SpatialIndex<NodeId> = createSpatialIndex<NodeId>();
  readonly edgeSpatial: SpatialIndex<EdgeId> = createSpatialIndex<EdgeId>();

  private canonicalNodeIds: readonly NodeId[] = Object.freeze([]);
  private canonicalEdgeIds: readonly EdgeId[] = Object.freeze([]);
  private baselineNodeEnvelope: WorldBounds | null | undefined = null;
  private baselineEdgeEnvelope: WorldBounds | null | undefined = null;
  private effectiveNodeEnvelope: WorldBounds | null | undefined = null;
  private effectiveEdgeEnvelope: WorldBounds | null | undefined = null;

  readonly queryVisibleNodes = (bounds: WorldBounds): readonly NodeId[] => {
    if (this.canonicalNodeIds.length === 0) return this.canonicalNodeIds;
    if (this.effectiveNodeEnvelope && boundsContains(bounds, this.effectiveNodeEnvelope)) {
      return this.canonicalNodeIds;
    }
    return this.nodeSpatial.queryRect(bounds);
  };

  readonly queryVisibleEdges = (bounds: WorldBounds): readonly EdgeId[] => {
    if (this.canonicalEdgeIds.length === 0) return this.canonicalEdgeIds;
    if (this.effectiveEdgeEnvelope && boundsContains(bounds, this.effectiveEdgeEnvelope)) {
      return this.canonicalEdgeIds;
    }
    return this.edgeSpatial.queryRect(bounds);
  };

  readonly getEffectiveNode = (id: NodeId): CanvasNode | undefined => {
    return this.dragNodes.get(id) ?? this.baselineNodes.get(id);
  };

  readonly getEffectiveEdge = (id: EdgeId): CanvasEdge | undefined => {
    return this.dragEdges.get(id) ?? this.baselineEdges.get(id);
  };

  readonly getAllEffectiveNodes = (): Iterable<CanvasNode> => {
    if (this.dragNodes.size === 0) return this.baselineNodes.values();
    const nodes: CanvasNode[] = [];
    for (const [id, node] of this.baselineNodes) {
      nodes.push(this.dragNodes.get(id) ?? node);
    }
    return nodes;
  };

  reset(
    snapshot: CanvasSnapshot,
    ports: PortSnapshot,
    spatialEntries: ResetSpatialEntries,
    presentations?: EdgePresentations,
    selectedNodeIds?: readonly NodeId[],
    selectedEdgeIds?: readonly EdgeId[],
  ): void {
    this.selectedNodeIds = new Set(selectedNodeIds ?? []);
    this.selectedEdgeIds = new Set(selectedEdgeIds ?? []);
    this.reconnectingEdgeId = null;
    this.dragNodes.clear();
    this.dragEdges.clear();

    this.baselineNodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
    this.baselineEdges = new Map(snapshot.edges.map((edge) => [edge.id, edge]));
    this.hierarchy = computeNodeHierarchy(snapshot.nodes, this.baselineNodes);
    this.incidentEdges = buildIncidentEdges(snapshot.edges);
    this.portsByNode = buildPortsByNode(ports);
    const { groups, lanes } = buildEdgeLaneMap(snapshot.edges);
    this.laneGroups = groups;
    this.laneInfo = lanes;
    this.orthogonalAvoidEdgeIds.clear();
    if (presentations) {
      for (const [edgeId, presentation] of presentations) {
        if (presentation.path === 'orthogonal-avoid') this.orthogonalAvoidEdgeIds.add(edgeId);
      }
    }

    this.nodeSpatial.clear();
    this.edgeSpatial.clear();
    this.nodeSpatial.bulkLoad(spatialEntries.nodeEntries);
    this.edgeSpatial.bulkLoad(spatialEntries.edgeEntries);
    this.canonicalNodeIds = Object.freeze(spatialEntries.nodeEntries.map((entry) => entry.id).sort(compareIds));
    this.canonicalEdgeIds = Object.freeze(spatialEntries.edgeEntries.map((entry) => entry.id).sort(compareIds));
    this.baselineNodeEnvelope = computeEnvelopeFromEntries(spatialEntries.nodeEntries);
    this.baselineEdgeEnvelope = computeEnvelopeFromEntries(spatialEntries.edgeEntries);
    this.effectiveNodeEnvelope = this.baselineNodeEnvelope;
    this.effectiveEdgeEnvelope = this.baselineEdgeEnvelope;
  }

  applyDragDelta(
    nextDrag:
      NodeDragInteractionProjection | NodeResizeInteractionProjection | EdgeWaypointDragInteractionProjection | null,
    dirtyNodeIds: ReadonlySet<NodeId>,
    dirtyEdgeIds: ReadonlySet<EdgeId>,
    nodeBounds: ReadonlyMap<NodeId, WorldBounds>,
    edgeBounds: ReadonlyMap<EdgeId, WorldBounds>,
  ): void {
    this.syncDragOverlay(nextDrag);
    for (const nodeId of dirtyNodeIds) {
      const bounds = nodeBounds.get(nodeId);
      if (bounds) this.nodeSpatial.update({ id: nodeId, bounds });
      else this.nodeSpatial.remove(nodeId);
    }
    for (const edgeId of dirtyEdgeIds) {
      const bounds = edgeBounds.get(edgeId);
      if (bounds) this.edgeSpatial.update({ id: edgeId, bounds });
      else this.edgeSpatial.remove(edgeId);
    }
    if (!nextDrag) {
      this.effectiveNodeEnvelope = this.baselineNodeEnvelope;
      this.effectiveEdgeEnvelope = this.baselineEdgeEnvelope;
    } else {
      if (this.effectiveNodeEnvelope !== undefined) {
        this.effectiveNodeEnvelope = expandEnvelope(this.effectiveNodeEnvelope, nodeBounds.values());
      }
      if (this.effectiveEdgeEnvelope !== undefined) {
        this.effectiveEdgeEnvelope = expandEnvelope(this.effectiveEdgeEnvelope, edgeBounds.values());
      }
    }
  }

  applyCommitDelta(
    changes: readonly GraphChange[],
    lanePlan: CommitLanePlan,
    portDelta: PortSnapshotDelta,
    nextDrag:
      NodeDragInteractionProjection | NodeResizeInteractionProjection | EdgeWaypointDragInteractionProjection | null,
    dirtyNodeIds: ReadonlySet<NodeId>,
    dirtyEdgeIds: ReadonlySet<EdgeId>,
    nodeBounds: ReadonlyMap<NodeId, WorldBounds>,
    edgeBounds: ReadonlyMap<EdgeId, WorldBounds>,
    edgePresentations?: EdgePresentations,
  ): void {
    let nodeMembershipChanged = false;
    let edgeMembershipChanged = false;
    for (const change of changes) {
      if (change.entity === 'node') {
        if (change.before === null || change.after === null) nodeMembershipChanged = true;
        if (change.after === null) {
          this.baselineNodes.delete(change.id);
          this.nodeSpatial.remove(change.id);
        } else {
          this.baselineNodes.set(change.id, change.after);
        }
      } else {
        if (change.before === null || change.after === null) edgeMembershipChanged = true;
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
      const bounds = nodeBounds.get(nodeId);
      if (bounds) this.nodeSpatial.update({ id: nodeId, bounds });
      else this.nodeSpatial.remove(nodeId);
    }
    for (const edgeId of dirtyEdgeIds) {
      const bounds = edgeBounds.get(edgeId);
      if (bounds) this.edgeSpatial.update({ id: edgeId, bounds });
      else this.edgeSpatial.remove(edgeId);
    }

    if (nodeMembershipChanged) {
      this.canonicalNodeIds = Object.freeze([...this.baselineNodes.keys()].sort(compareIds));
    }
    if (commitChangesHierarchy(changes)) {
      this.hierarchy = computeNodeHierarchy(Array.from(this.baselineNodes.values()), this.baselineNodes);
    }
    if (edgeMembershipChanged) {
      this.canonicalEdgeIds = Object.freeze([...this.baselineEdges.keys()].sort(compareIds));
    }
    if (nextDrag !== null) {
      this.baselineNodeEnvelope = undefined;
      this.baselineEdgeEnvelope = undefined;
      this.effectiveNodeEnvelope = undefined;
      this.effectiveEdgeEnvelope = undefined;
    } else {
      if (this.baselineNodes.size === 0) {
        this.baselineNodeEnvelope = null;
      } else if (this.baselineNodeEnvelope !== undefined) {
        this.baselineNodeEnvelope = expandEnvelope(this.baselineNodeEnvelope, nodeBounds.values());
      }
      if (this.baselineEdges.size === 0) {
        this.baselineEdgeEnvelope = null;
      } else if (this.baselineEdgeEnvelope !== undefined) {
        this.baselineEdgeEnvelope = expandEnvelope(this.baselineEdgeEnvelope, edgeBounds.values());
      }
      this.effectiveNodeEnvelope = this.baselineNodeEnvelope;
      this.effectiveEdgeEnvelope = this.baselineEdgeEnvelope;
    }
  }

  syncDragOverlay(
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
}

/** Preflights every Node size and Edge geometry/bounds for a full Document reset before mutating state. */
/** @internal */
export function preflightResetSpatialEntries(
  snapshot: CanvasSnapshot,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  edgeGeometries?: EdgeGeometries,
): ResetSpatialEntries {
  const nodeEntries: SpatialEntry<NodeId>[] = [];
  for (const node of snapshot.nodes) {
    validateNodeGeometry(node);
    nodeEntries.push({ id: node.id, bounds: computeNodeBounds(node) });
  }
  const getNode = (id: NodeId): CanvasNode | undefined => nodesById.get(id);
  const edgeEntries: SpatialEntry<EdgeId>[] = [];
  for (const edge of snapshot.edges) {
    const geometry = edgeGeometries?.get(edge.id);
    edgeEntries.push({
      id: edge.id,
      bounds: geometry
        ? computeRoutedEdgeBounds(geometry)
        : computeStraightEdgeBounds(edge, getNode, ports, portsByNode, 'INVALID_DOCUMENT_UPDATE'),
    });
  }
  return { nodeEntries, edgeEntries };
}

/** @internal */
export function planCommitLaneChanges(index: Canvas2dProjectionIndex, changes: readonly GraphChange[]): CommitLanePlan {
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

/** @internal */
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

/** @internal */
export function collectPortChangedNodeIds(
  previous: ReadonlyMap<NodeId, NodePortSnapshot>,
  next: ReadonlyMap<NodeId, NodePortSnapshot>,
): Set<NodeId> {
  const changed = new Set<NodeId>();
  for (const [nodeId, prevSnapshot] of previous) {
    const nextSnapshot = next.get(nodeId);
    if (!nodePortSnapshotsEqual(prevSnapshot, nextSnapshot)) changed.add(nodeId);
  }
  for (const nodeId of next.keys()) {
    if (!previous.has(nodeId)) changed.add(nodeId);
  }
  return changed;
}

/** @internal */
export function computeNodeBounds(node: CanvasNode): WorldBounds {
  const minX = clampFiniteCoordinate(node.position.x);
  const minY = clampFiniteCoordinate(node.position.y);
  const maxX = Math.max(minX, clampFiniteCoordinate(node.position.x + node.size!.width));
  const maxY = Math.max(minY, clampFiniteCoordinate(node.position.y + node.size!.height));
  return { minX, minY, maxX, maxY };
}

/** @internal */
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
export function boundsIntersect(left: WorldBounds, right: WorldBounds): boolean {
  return left.maxX >= right.minX && left.minX <= right.maxX && left.maxY >= right.minY && left.minY <= right.maxY;
}

function boundsContains(outer: WorldBounds, inner: WorldBounds): boolean {
  return outer.minX <= inner.minX && outer.minY <= inner.minY && outer.maxX >= inner.maxX && outer.maxY >= inner.maxY;
}

function computeEnvelopeFromEntries<Id extends string>(entries: readonly SpatialEntry<Id>[]): WorldBounds | null {
  if (entries.length === 0) return null;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const entry of entries) {
    const b = entry.bounds;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return { minX, minY, maxX, maxY };
}

function expandEnvelope(current: WorldBounds | null, additions: Iterable<WorldBounds>): WorldBounds | null {
  let minX = current ? current.minX : Number.POSITIVE_INFINITY;
  let minY = current ? current.minY : Number.POSITIVE_INFINITY;
  let maxX = current ? current.maxX : Number.NEGATIVE_INFINITY;
  let maxY = current ? current.maxY : Number.NEGATIVE_INFINITY;
  let hasAny = current !== null;
  for (const b of additions) {
    hasAny = true;
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }
  return hasAny ? { minX, minY, maxX, maxY } : null;
}

/** @internal */
export function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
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

/** @internal */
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
