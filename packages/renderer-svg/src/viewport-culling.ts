import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Size } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { Viewport } from '@nodebraid/session-api';
import type { SpatialEntry, WorldBounds } from '@nodebraid/spatial-index';

import {
  computeRoutedEdgeBounds,
  type EdgeGeometries,
  type EdgeGeometry,
  type EdgeGeometryErrorCode,
} from './edge-geometry';
import { createRoutedEdgeElement, updateRoutedEdgeElement } from './edge-projection';
import type { NodeContentBuilder } from './node-content';
import {
  getNodeDepth,
  getNodeLayer,
  insertNodeElementsInRenderOrder,
  isContainerNode,
  partitionNodeElementsByHierarchy,
  syncContainersLayerMount,
  type NodeHierarchy,
} from './node-hierarchy';
import type { PortsByNode } from './port-geometry';
import {
  clampFiniteCoordinate,
  compareIds,
  computeNodeBounds,
  computeStraightEdgeBounds,
  type CommitDomDelta,
  type SvgProjectionIndex,
} from './projection-index';
import type { CapturedCanvasCommit, ReadonlyEntityLookup } from './renderer-state';
import {
  applyPreparedStraightEdge,
  assertMountedNodesInExpectedLayers,
  createConnectionTargetElements,
  createEdgeElement,
  createNodeElement,
  DomMutationJournal,
  lookupLiveEntityElement,
  prepareStraightEdge,
  ProjectionRollbackError,
  reconcileMountedNodeLayers,
  reconcileNodeConnectionTargets,
  throwBaselineEntityConflict,
  updateDirtyDragConnectionTargets,
  updateNodeElement,
  updateNodePreviewGeometry,
  validateNodeGeometry,
  type PreparedStraightEdge,
  type ResetDomResult,
  type VisibleEdgeIdLookup,
} from './svg-projection';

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

/** @internal */
export function worldBoundsEqual(left: WorldBounds | undefined, right: WorldBounds | undefined): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    Object.is(left.minX, right.minX) &&
    Object.is(left.minY, right.minY) &&
    Object.is(left.maxX, right.maxX) &&
    Object.is(left.maxY, right.maxY)
  );
}

/** @internal */
export function worldBoundsIntersect(left: WorldBounds, right: WorldBounds): boolean {
  return left.maxX >= right.minX && left.minX <= right.maxX && left.maxY >= right.minY && left.minY <= right.maxY;
}

/** @internal */
export function createVisibleEdgeIdLookup(
  existingEdges: ReadonlyMap<EdgeId, SVGElement>,
  addedEdges?: ReadonlyMap<EdgeId, SVGElement>,
  removedEdgeIds?: ReadonlySet<EdgeId>,
): VisibleEdgeIdLookup {
  let removedCount = 0;
  if (removedEdgeIds) {
    for (const id of removedEdgeIds) {
      if (existingEdges.has(id)) removedCount += 1;
    }
  }
  const size = existingEdges.size - removedCount + (addedEdges?.size ?? 0);
  return {
    size,
    has(id: EdgeId): boolean {
      if (removedEdgeIds?.has(id)) return false;
      return Boolean(addedEdges?.has(id) || existingEdges.has(id));
    },
    toSortedIds(): readonly EdgeId[] {
      const ids: EdgeId[] = [];
      for (const id of existingEdges.keys()) {
        if (!removedEdgeIds?.has(id)) ids.push(id);
      }
      if (addedEdges) {
        for (const id of addedEdges.keys()) ids.push(id);
      }
      ids.sort(compareIds);
      return ids;
    },
  };
}

function createVisibleEdgeIdLookupFromSorted(sortedIds: readonly EdgeId[]): VisibleEdgeIdLookup {
  const idSet = new Set<EdgeId>(sortedIds);
  return {
    size: idSet.size,
    has: (id: EdgeId) => idSet.has(id),
    toSortedIds: () => sortedIds,
  };
}

/** @internal */
export function preflightResetSpatialEntries(
  snapshot: CanvasSnapshot,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  edgeGeometries?: EdgeGeometries,
): {
  readonly nodeEntries: readonly SpatialEntry<NodeId>[];
  readonly edgeEntries: readonly SpatialEntry<EdgeId>[];
} {
  const nodeEntries: SpatialEntry<NodeId>[] = [];
  for (const node of snapshot.nodes) {
    validateNodeGeometry(node);
    nodeEntries.push({ id: node.id, bounds: computeNodeBounds(node) });
  }
  const getNode = (id: NodeId): CanvasNode | undefined => nodesById.get(id);
  const edgeEntries: SpatialEntry<EdgeId>[] = [];
  for (const edge of snapshot.edges) {
    const geometry = edgeGeometries?.get(edge.id);
    const bounds = geometry
      ? computeRoutedEdgeBounds(geometry)
      : computeStraightEdgeBounds(edge, getNode, ports, portsByNode, 'INVALID_DOCUMENT_UPDATE');
    edgeEntries.push({ id: edge.id, bounds });
  }
  return { nodeEntries, edgeEntries };
}

/** @internal */
export function renderCulledReset(
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  edgesById: ReadonlyMap<EdgeId, CanvasEdge>,
  spatialEntries: Readonly<{
    readonly nodeEntries: readonly SpatialEntry<NodeId>[];
    readonly edgeEntries: readonly SpatialEntry<EdgeId>[];
  }>,
  cullingBounds: WorldBounds | undefined,
  document: Document,
  projection: SVGGElement,
  containersLayer: SVGGElement,
  edgesLayer: SVGGElement,
  nodesLayer: SVGGElement,
  interactionLayer: SVGGElement,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  hierarchy: NodeHierarchy,
  journal: DomMutationJournal,
  nodeContent?: NodeContentBuilder,
  edgeGeometries?: EdgeGeometries,
): ResetDomResult {
  const nodeElements = new Map<NodeId, SVGElement>();
  const edgeElements = new Map<EdgeId, SVGElement>();
  const connectionTargetElements = new Map<NodeId, SVGCircleElement[]>();
  const edges: SVGElement[] = [];
  const targets: SVGCircleElement[] = [];

  if (cullingBounds !== undefined) {
    for (const entry of spatialEntries.nodeEntries) {
      if (!worldBoundsIntersect(entry.bounds, cullingBounds)) continue;
      const node = nodesById.get(entry.id)!;
      const element = createNodeElement(document, node, getNodeDepth(hierarchy, node.id), nodeContent);
      nodeElements.set(node.id, element);
      const circles = [...createConnectionTargetElements(document, node, ports, portsByNode)];
      if (circles.length > 0) {
        connectionTargetElements.set(node.id, circles);
        for (const circle of circles) targets.push(circle);
      }
    }
    for (const entry of spatialEntries.edgeEntries) {
      if (!worldBoundsIntersect(entry.bounds, cullingBounds)) continue;
      const edge = edgesById.get(entry.id)!;
      const element = buildEdgeElement(edge, nodesById, document, ports, portsByNode, edgeGeometries);
      edgeElements.set(edge.id, element);
      edges.push(element);
    }
  }
  const { containers, leaves: nodes } = partitionNodeElementsByHierarchy(nodeElements, hierarchy);

  journal.captureLayer(containersLayer);
  journal.captureLayer(edgesLayer);
  journal.captureLayer(nodesLayer);
  journal.captureLayer(interactionLayer);
  syncContainersLayerMount(projection, containersLayer, edgesLayer, hierarchy.hasNesting, journal);
  containersLayer.replaceChildren(...containers);
  edgesLayer.replaceChildren(...edges);
  nodesLayer.replaceChildren(...nodes);
  interactionLayer.replaceChildren(...targets);
  return { nodeElements, edgeElements, connectionTargetElements };
}

/** @internal */
export interface ViewportCullingSyncInput {
  readonly cullingBounds: WorldBounds;
  readonly document: Document;
  readonly containersLayer: SVGGElement;
  readonly edgesLayer: SVGGElement;
  readonly nodesLayer: SVGGElement;
  readonly interactionLayer: SVGGElement;
  readonly ports: PortSnapshot;
  readonly portsByNode: PortsByNode;
  readonly projectionIndex: SvgProjectionIndex;
  readonly nodeContent: NodeContentBuilder | undefined;
  readonly edgeGeometries: EdgeGeometries | undefined;
  readonly selectedNodeIds: ReadonlySet<NodeId>;
  readonly selectedEdgeIds: ReadonlySet<EdgeId>;
  readonly reconnectingEdgeId: EdgeId | null;
  readonly trailingConnectionTargetAnchor: Element | null;
  readonly journal: DomMutationJournal;
}

/** @internal */
export function syncViewportCulling(input: ViewportCullingSyncInput): {
  readonly domDelta: CommitDomDelta;
  readonly visibleEdgeIds: VisibleEdgeIdLookup;
} {
  const {
    cullingBounds,
    document,
    containersLayer,
    edgesLayer,
    nodesLayer,
    interactionLayer,
    ports,
    portsByNode,
    projectionIndex,
    nodeContent,
    edgeGeometries,
    selectedNodeIds,
    selectedEdgeIds,
    reconnectingEdgeId,
    trailingConnectionTargetAnchor,
    journal,
  } = input;

  const hierarchy = projectionIndex.hierarchy;
  const visibleNodeIds = projectionIndex.nodeSpatial.queryRect(cullingBounds);
  const visibleEdgeIds = projectionIndex.edgeSpatial.queryRect(cullingBounds);
  const visibleNodeSet = new Set<NodeId>(visibleNodeIds);
  const visibleEdgeSet = new Set<EdgeId>(visibleEdgeIds);

  const removedNodeIds = collectLeavingIds(
    'node',
    projectionIndex.nodeElements,
    (id) => getNodeLayer(hierarchy, id, containersLayer, nodesLayer),
    visibleNodeSet,
  );
  const removedEdgeIds = collectLeavingIds('edge', projectionIndex.edgeElements, () => edgesLayer, visibleEdgeSet);
  const enteringNodeIds = visibleNodeIds.filter((id) => !projectionIndex.nodeElements.has(id));
  const enteringEdgeIds = visibleEdgeIds.filter((id) => !projectionIndex.edgeElements.has(id));

  // Preflight all entering elements before mutating live DOM.
  const addedNodes = prepareEnteringNodes(
    enteringNodeIds,
    projectionIndex.getEffectiveNode,
    document,
    hierarchy,
    nodeContent,
    selectedNodeIds,
  );
  const updatedConnectionTargets = prepareEnteringConnectionTargets(
    enteringNodeIds,
    projectionIndex.getEffectiveNode,
    document,
    ports,
    portsByNode,
  );
  const addedEdges = prepareEnteringEdges(
    enteringEdgeIds,
    projectionIndex.getEffectiveEdge,
    projectionIndex.getEffectiveNode,
    document,
    ports,
    portsByNode,
    edgeGeometries,
    selectedEdgeIds,
    reconnectingEdgeId,
    'INVALID_DOCUMENT_UPDATE',
  );
  const removedConnectionTargetNodeIds = collectRemovedConnectionTargetNodeIds(
    removedNodeIds,
    projectionIndex.connectionTargetElements,
  );

  applyNodeVisibilityChanges(
    containersLayer,
    nodesLayer,
    projectionIndex.nodeElements,
    removedNodeIds,
    addedNodes,
    hierarchy,
    journal,
  );
  applyLayerVisibilityChanges(
    edgesLayer,
    'data-nodebraid-edge-id',
    projectionIndex.edgeElements,
    removedEdgeIds,
    addedEdges,
    journal,
  );
  applyConnectionTargetVisibilityChanges(
    interactionLayer,
    projectionIndex.connectionTargetElements,
    removedConnectionTargetNodeIds,
    updatedConnectionTargets,
    trailingConnectionTargetAnchor,
    journal,
  );

  return {
    domDelta: {
      addedNodes,
      removedNodeIds,
      addedEdges,
      replacedEdges: new Map(),
      removedEdgeIds,
      updatedConnectionTargets,
      removedConnectionTargetNodeIds,
    },
    visibleEdgeIds: createVisibleEdgeIdLookupFromSorted(visibleEdgeIds),
  };
}

/** @internal */
export interface CulledCommitProjectionInput {
  readonly commit: CapturedCanvasCommit;
  readonly afterNodesById: ReadonlyEntityLookup<NodeId, CanvasNode>;
  readonly afterEdgesById: ReadonlyEntityLookup<EdgeId, CanvasEdge>;
  readonly cullingBounds: WorldBounds | undefined;
  readonly document: Document;
  readonly projection: SVGGElement;
  readonly containersLayer: SVGGElement;
  readonly edgesLayer: SVGGElement;
  readonly nodesLayer: SVGGElement;
  readonly interactionLayer: SVGGElement;
  readonly ports: PortSnapshot;
  readonly portsByNode: PortsByNode;
  readonly projectionIndex: SvgProjectionIndex;
  readonly nextHierarchy: NodeHierarchy;
  readonly hierarchyChanged: boolean;
  readonly nodeContent: NodeContentBuilder | undefined;
  readonly geometriesOverlay: EdgeGeometries | undefined;
  readonly changedNodeIds: ReadonlySet<NodeId>;
  readonly changedEdgeIds: ReadonlySet<EdgeId>;
  readonly dirtyEdgeIds: ReadonlySet<EdgeId>;
  readonly dirtyTargetNodeIds: ReadonlySet<NodeId>;
  readonly restoredDragNodeIds: ReadonlySet<NodeId>;
  readonly effectiveAfterNode: (id: NodeId) => CanvasNode | undefined;
  readonly effectiveAfterEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly selectedNodeIds: ReadonlySet<NodeId>;
  readonly selectedEdgeIds: ReadonlySet<EdgeId>;
  readonly nextReconnectingEdgeId: EdgeId | null;
  readonly resizingNodeId?: NodeId;
  readonly completeProjection?: (
    journal: DomMutationJournal,
    delta: CommitDomDelta,
    visibleEdgeIds: VisibleEdgeIdLookup,
  ) => void;
}

/** @internal */
export function applyCulledCommit(input: CulledCommitProjectionInput): {
  readonly domDelta: CommitDomDelta;
  readonly nextNodeBounds: ReadonlyMap<NodeId, WorldBounds>;
  readonly nextEdgeBounds: ReadonlyMap<EdgeId, WorldBounds>;
} {
  const {
    commit,
    afterNodesById,
    afterEdgesById,
    cullingBounds,
    document,
    projection,
    containersLayer,
    edgesLayer,
    nodesLayer,
    interactionLayer,
    ports,
    portsByNode,
    projectionIndex,
    nextHierarchy,
    hierarchyChanged,
    nodeContent,
    geometriesOverlay,
    changedNodeIds,
    changedEdgeIds,
    dirtyEdgeIds,
    dirtyTargetNodeIds,
    restoredDragNodeIds,
    effectiveAfterNode,
    effectiveAfterEdge,
    selectedNodeIds,
    selectedEdgeIds,
    nextReconnectingEdgeId,
    resizingNodeId,
    completeProjection,
  } = input;

  const previousHierarchy = projectionIndex.hierarchy;

  // Phase 1: Always preflight-validate geometry and compute updated bounds for all changed/dirty entities.
  const nextNodeBounds = new Map<NodeId, WorldBounds>();
  for (const change of commit.changeSet.changes) {
    if (change.entity !== 'node' || change.after === null) continue;
    const effective = effectiveAfterNode(change.id) ?? change.after;
    validateNodeGeometry(effective);
    nextNodeBounds.set(change.id, computeNodeBounds(effective));
  }
  for (const id of restoredDragNodeIds) {
    if (nextNodeBounds.has(id)) continue;
    const effective = effectiveAfterNode(id);
    if (!effective) continue;
    validateNodeGeometry(effective);
    nextNodeBounds.set(id, computeNodeBounds(effective));
  }
  const nextEdgeBounds = computeDirtyEdgeBounds(
    dirtyEdgeIds,
    effectiveAfterEdge,
    effectiveAfterNode,
    ports,
    portsByNode,
    geometriesOverlay,
    'INVALID_DOCUMENT_UPDATE',
  );

  if (cullingBounds === undefined) {
    if (hierarchyChanged && previousHierarchy.hasNesting !== nextHierarchy.hasNesting) {
      const journal = new DomMutationJournal();
      try {
        syncContainersLayerMount(projection, containersLayer, edgesLayer, nextHierarchy.hasNesting, journal);
      } catch (error) {
        const rollbackErrors = journal.rollback();
        if (rollbackErrors.length > 0) throw new ProjectionRollbackError([error, ...rollbackErrors]);
        throw error;
      }
    }
    return { domDelta: createEmptyDomDelta(), nextNodeBounds, nextEdgeBounds };
  }

  // Phase 2: Partition visibility transitions and pre-construct entering/updated SVG elements.
  const cullingBoundsChanged = !worldBoundsEqual(projectionIndex.lastCullingBounds, cullingBounds);
  const queriedVisibleNodes = cullingBoundsChanged
    ? new Set<NodeId>(projectionIndex.nodeSpatial.queryRect(cullingBounds))
    : undefined;
  const queriedVisibleEdges = cullingBoundsChanged
    ? new Set<EdgeId>(projectionIndex.edgeSpatial.queryRect(cullingBounds))
    : undefined;

  const nodePartition = partitionEntityVisibility({
    entity: 'node',
    candidateIds: collectCandidateIds(
      projectionIndex.nodeElements,
      queriedVisibleNodes,
      changedNodeIds,
      restoredDragNodeIds,
    ),
    existingElements: projectionIndex.nodeElements,
    expectedLayer: (id) => getNodeLayer(previousHierarchy, id, containersLayer, nodesLayer),
    existsAfter: (id) => afterNodesById.has(id),
    nextBounds: nextNodeBounds,
    queriedVisible: queriedVisibleNodes,
    cullingBounds,
    isSurvivingDirty: (id) => changedNodeIds.has(id) || restoredDragNodeIds.has(id),
  });
  const edgePartition = partitionEntityVisibility({
    entity: 'edge',
    candidateIds: collectCandidateIds(projectionIndex.edgeElements, queriedVisibleEdges, changedEdgeIds, dirtyEdgeIds),
    existingElements: projectionIndex.edgeElements,
    expectedLayer: () => edgesLayer,
    existsAfter: (id) => afterEdgesById.has(id),
    nextBounds: nextEdgeBounds,
    queriedVisible: queriedVisibleEdges,
    cullingBounds,
    isSurvivingDirty: (id) => dirtyEdgeIds.has(id),
  });

  if (hierarchyChanged) {
    assertMountedNodesInExpectedLayers(
      projectionIndex.nodeElements,
      nodePartition.removedIds,
      previousHierarchy,
      containersLayer,
      nodesLayer,
    );
  }

  const replacedNodeIds: NodeId[] = [];
  const survivingRestoredNodeIds: NodeId[] = [];
  for (const id of nodePartition.survivingDirtyIds) {
    if (changedNodeIds.has(id)) replacedNodeIds.push(id);
    else survivingRestoredNodeIds.push(id);
  }
  replacedNodeIds.sort(compareIds);

  const getNodeElementModel = (id: NodeId): CanvasNode | undefined =>
    nodeContent !== undefined && resizingNodeId === id ? afterNodesById.get(id) : effectiveAfterNode(id);

  const addedNodes = prepareEnteringNodes(
    nodePartition.enteringIds,
    getNodeElementModel,
    document,
    nextHierarchy,
    nodeContent,
    selectedNodeIds,
  );
  const replacedNodeChanges = replacedNodeIds.map((id) => {
    const renderNode = getNodeElementModel(id)!;
    return {
      id,
      after: renderNode,
      validated: createNodeElement(
        document,
        renderNode,
        getNodeDepth(nextHierarchy, id),
        nodeContent,
        projectionIndex.baselineNodes.get(id),
      ),
    };
  });
  const addedEdges = prepareEnteringEdges(
    edgePartition.enteringIds,
    effectiveAfterEdge,
    effectiveAfterNode,
    document,
    ports,
    portsByNode,
    geometriesOverlay,
    selectedEdgeIds,
    nextReconnectingEdgeId,
    'INVALID_DOCUMENT_UPDATE',
  );
  const preparedDirtyEdges = prepareSurvivingDirtyEdges(
    edgePartition.survivingDirtyIds,
    effectiveAfterEdge,
    effectiveAfterNode,
    ports,
    portsByNode,
    geometriesOverlay,
    'INVALID_DOCUMENT_UPDATE',
  );

  // Phase 3: Mutate live DOM atomically via DomMutationJournal.
  const replacedEdges = new Map<EdgeId, SVGElement>();
  const journal = new DomMutationJournal();
  try {
    for (const entry of replacedNodeChanges) {
      const existing = projectionIndex.nodeElements.get(entry.id)!;
      updateNodeElement(existing, entry.after, getNodeDepth(nextHierarchy, entry.id), journal);
      if (existing.localName === 'g' && entry.validated.firstChild) {
        journal.replaceChildren(existing, [...entry.validated.childNodes]);
      }
    }
    for (const id of survivingRestoredNodeIds) {
      updateNodePreviewGeometry(projectionIndex.nodeElements.get(id)!, effectiveAfterNode(id)!, false, journal);
    }
    if (hierarchyChanged) {
      reconcileMountedNodeLayers({
        projection,
        containersLayer,
        edgesLayer,
        nodesLayer,
        existingElements: projectionIndex.nodeElements,
        removedNodeIds: nodePartition.removedIds,
        addedNodes,
        getAfterNode: effectiveAfterNode,
        nextHierarchy,
        journal,
      });
    } else {
      applyNodeVisibilityChanges(
        containersLayer,
        nodesLayer,
        projectionIndex.nodeElements,
        nodePartition.removedIds,
        addedNodes,
        nextHierarchy,
        journal,
      );
    }

    if (addedEdges.size > 0 || edgePartition.removedIds.size > 0) journal.captureLayer(edgesLayer);
    for (const id of edgePartition.removedIds) projectionIndex.edgeElements.get(id)!.remove();
    for (const entry of preparedDirtyEdges.routed) {
      updateRoutedEdgeElement(
        projectionIndex.edgeElements.get(entry.edgeId)!,
        entry.geometry,
        document,
        journal,
        entry.edgeType,
      );
    }
    for (const entry of preparedDirtyEdges.straight) {
      const existing = projectionIndex.edgeElements.get(entry.edgeId)!;
      const nextElement = applyPreparedStraightEdge(entry.prepared, existing, edgesLayer, document, journal);
      if (nextElement !== existing) replacedEdges.set(entry.edgeId, nextElement);
    }
    insertElementsInCanonicalOrder(edgesLayer, 'data-nodebraid-edge-id', addedEdges);

    const survivingDirtyTargetNodeIds = new Set<NodeId>();
    for (const id of dirtyTargetNodeIds) {
      if (nodePartition.removedIds.has(id) || addedNodes.has(id)) continue;
      if (projectionIndex.nodeElements.has(id)) survivingDirtyTargetNodeIds.add(id);
    }
    const targetDelta = syncCulledConnectionTargets(
      nodePartition.removedIds,
      nodePartition.enteringIds,
      survivingDirtyTargetNodeIds,
      effectiveAfterNode,
      document,
      interactionLayer,
      ports,
      portsByNode,
      projectionIndex.connectionTargetElements,
      projectionIndex.firstTransientInteractionElement(interactionLayer),
      journal,
    );

    const domDelta: CommitDomDelta = {
      addedNodes,
      removedNodeIds: nodePartition.removedIds,
      addedEdges,
      replacedEdges,
      removedEdgeIds: edgePartition.removedIds,
      updatedConnectionTargets: targetDelta.updated,
      removedConnectionTargetNodeIds: targetDelta.removed,
    };
    const visibleEdgeIds = createVisibleEdgeIdLookup(
      projectionIndex.edgeElements,
      addedEdges,
      edgePartition.removedIds,
    );
    completeProjection?.(journal, domDelta, visibleEdgeIds);
    return { domDelta, nextNodeBounds, nextEdgeBounds };
  } catch (error) {
    const rollbackErrors = journal.rollback();
    if (rollbackErrors.length > 0) {
      throw new ProjectionRollbackError([error, ...rollbackErrors]);
    }
    throw error;
  }
}

/** @internal */
export interface CulledDragProjectionInput {
  readonly cullingBounds: WorldBounds;
  readonly dirtyNodeIds: ReadonlySet<NodeId>;
  readonly dirtyEdgeIds: ReadonlySet<EdgeId>;
  readonly nextEffectiveNode: (id: NodeId) => CanvasNode | undefined;
  readonly nextEffectiveEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly document: Document;
  readonly containersLayer: SVGGElement;
  readonly edgesLayer: SVGGElement;
  readonly nodesLayer: SVGGElement;
  readonly interactionLayer: SVGGElement;
  readonly ports: PortSnapshot;
  readonly portsByNode: PortsByNode;
  readonly projectionIndex: SvgProjectionIndex;
  readonly nodeContent: NodeContentBuilder | undefined;
  readonly geometriesOverlay: EdgeGeometries | undefined;
  readonly selectedNodeIds: ReadonlySet<NodeId>;
  readonly selectedEdgeIds: ReadonlySet<EdgeId>;
  readonly nextReconnectingEdgeId: EdgeId | null;
  readonly trailingConnectionTargetAnchor: Element | null;
  readonly journal: DomMutationJournal;
  readonly errorCode: EdgeGeometryErrorCode;
  readonly isResize?: boolean;
  readonly resizingNodeId?: NodeId;
}

/** @internal */
export function applyCulledDragProjection(input: CulledDragProjectionInput): {
  readonly domDelta: CommitDomDelta;
  readonly nextNodeBounds: ReadonlyMap<NodeId, WorldBounds>;
  readonly nextEdgeBounds: ReadonlyMap<EdgeId, WorldBounds>;
  readonly visibleEdgeIds: VisibleEdgeIdLookup;
} {
  const {
    cullingBounds,
    dirtyNodeIds,
    dirtyEdgeIds,
    nextEffectiveNode,
    nextEffectiveEdge,
    document,
    containersLayer,
    edgesLayer,
    nodesLayer,
    interactionLayer,
    ports,
    portsByNode,
    projectionIndex,
    nodeContent,
    geometriesOverlay,
    selectedNodeIds,
    selectedEdgeIds,
    nextReconnectingEdgeId,
    trailingConnectionTargetAnchor,
    journal,
    errorCode,
    isResize = false,
    resizingNodeId,
  } = input;

  const hierarchy = projectionIndex.hierarchy;
  const nextNodeBounds = new Map<NodeId, WorldBounds>();
  for (const id of dirtyNodeIds) {
    const node = nextEffectiveNode(id);
    if (node?.size) nextNodeBounds.set(id, computeNodeBounds(node));
  }
  const nextEdgeBounds = computeDirtyEdgeBounds(
    dirtyEdgeIds,
    nextEffectiveEdge,
    nextEffectiveNode,
    ports,
    portsByNode,
    geometriesOverlay,
    errorCode,
  );

  const cullingBoundsChanged = !worldBoundsEqual(projectionIndex.lastCullingBounds, cullingBounds);
  const queriedVisibleNodes = cullingBoundsChanged
    ? new Set<NodeId>(projectionIndex.nodeSpatial.queryRect(cullingBounds))
    : undefined;
  const queriedVisibleEdges = cullingBoundsChanged
    ? new Set<EdgeId>(projectionIndex.edgeSpatial.queryRect(cullingBounds))
    : undefined;

  const nodePartition = partitionEntityVisibility({
    entity: 'node',
    candidateIds: collectCandidateIds(projectionIndex.nodeElements, queriedVisibleNodes, dirtyNodeIds),
    existingElements: projectionIndex.nodeElements,
    expectedLayer: (id) => getNodeLayer(hierarchy, id, containersLayer, nodesLayer),
    existsAfter: () => true,
    nextBounds: nextNodeBounds,
    queriedVisible: queriedVisibleNodes,
    cullingBounds,
    isSurvivingDirty: (id) => dirtyNodeIds.has(id),
  });
  const edgePartition = partitionEntityVisibility({
    entity: 'edge',
    candidateIds: collectCandidateIds(projectionIndex.edgeElements, queriedVisibleEdges, dirtyEdgeIds),
    existingElements: projectionIndex.edgeElements,
    expectedLayer: () => edgesLayer,
    existsAfter: () => true,
    nextBounds: nextEdgeBounds,
    queriedVisible: queriedVisibleEdges,
    cullingBounds,
    isSurvivingDirty: (id) => dirtyEdgeIds.has(id),
  });

  // Preflight all SVG element constructions before mutating live DOM.
  const getEnteringNodeModel = (id: NodeId): CanvasNode | undefined =>
    nodeContent !== undefined && resizingNodeId === id ? projectionIndex.baselineNodes.get(id) : nextEffectiveNode(id);
  const addedNodes = prepareEnteringNodes(
    nodePartition.enteringIds,
    getEnteringNodeModel,
    document,
    hierarchy,
    nodeContent,
    selectedNodeIds,
  );
  const updatedConnectionTargets = prepareEnteringConnectionTargets(
    nodePartition.enteringIds,
    nextEffectiveNode,
    document,
    ports,
    portsByNode,
  );
  const addedEdges = prepareEnteringEdges(
    edgePartition.enteringIds,
    nextEffectiveEdge,
    nextEffectiveNode,
    document,
    ports,
    portsByNode,
    geometriesOverlay,
    selectedEdgeIds,
    nextReconnectingEdgeId,
    errorCode,
  );
  const preparedDirtyEdges = prepareSurvivingDirtyEdges(
    edgePartition.survivingDirtyIds,
    nextEffectiveEdge,
    nextEffectiveNode,
    ports,
    portsByNode,
    geometriesOverlay,
    errorCode,
  );
  const removedConnectionTargetNodeIds = collectRemovedConnectionTargetNodeIds(
    nodePartition.removedIds,
    projectionIndex.connectionTargetElements,
  );

  // Apply DOM mutations via caller's journal.
  applyNodeVisibilityChanges(
    containersLayer,
    nodesLayer,
    projectionIndex.nodeElements,
    nodePartition.removedIds,
    addedNodes,
    hierarchy,
    journal,
  );
  for (const id of nodePartition.survivingDirtyIds) {
    updateNodePreviewGeometry(projectionIndex.nodeElements.get(id)!, nextEffectiveNode(id)!, isResize, journal);
  }

  const replacedEdges = new Map<EdgeId, SVGElement>();
  if (edgePartition.removedIds.size > 0 || addedEdges.size > 0) journal.captureLayer(edgesLayer);
  for (const id of edgePartition.removedIds) projectionIndex.edgeElements.get(id)!.remove();
  for (const entry of preparedDirtyEdges.routed) {
    updateRoutedEdgeElement(
      projectionIndex.edgeElements.get(entry.edgeId)!,
      entry.geometry,
      document,
      journal,
      entry.edgeType,
    );
  }
  for (const entry of preparedDirtyEdges.straight) {
    const existing = projectionIndex.edgeElements.get(entry.edgeId)!;
    const nextElement = applyPreparedStraightEdge(entry.prepared, existing, edgesLayer, document, journal);
    if (nextElement !== existing) replacedEdges.set(entry.edgeId, nextElement);
  }
  insertElementsInCanonicalOrder(edgesLayer, 'data-nodebraid-edge-id', addedEdges);

  applyConnectionTargetVisibilityChanges(
    interactionLayer,
    projectionIndex.connectionTargetElements,
    removedConnectionTargetNodeIds,
    updatedConnectionTargets,
    trailingConnectionTargetAnchor,
    journal,
  );
  if (nodePartition.survivingDirtyIds.length > 0) {
    updateDirtyDragConnectionTargets(
      new Set<NodeId>(nodePartition.survivingDirtyIds),
      nextEffectiveNode,
      ports,
      portsByNode,
      projectionIndex.connectionTargetElements,
      journal,
    );
  }

  const domDelta: CommitDomDelta = {
    addedNodes,
    removedNodeIds: nodePartition.removedIds,
    addedEdges,
    replacedEdges,
    removedEdgeIds: edgePartition.removedIds,
    updatedConnectionTargets,
    removedConnectionTargetNodeIds,
  };
  const visibleEdgeIds = createVisibleEdgeIdLookup(projectionIndex.edgeElements, addedEdges, edgePartition.removedIds);
  return { domDelta, nextNodeBounds, nextEdgeBounds, visibleEdgeIds };
}

function syncCulledConnectionTargets(
  removedNodeIds: ReadonlySet<NodeId>,
  enteringNodeIds: readonly NodeId[],
  survivingDirtyNodeIds: ReadonlySet<NodeId>,
  getEffectiveNode: (id: NodeId) => CanvasNode | undefined,
  document: Document,
  interactionLayer: SVGGElement,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  existingTargetsByNode: ReadonlyMap<NodeId, SVGCircleElement[]>,
  trailingAnchor: Element | null,
  journal: DomMutationJournal,
): {
  readonly updated: Map<NodeId, SVGCircleElement[]>;
  readonly removed: Set<NodeId>;
} {
  const updated = prepareEnteringConnectionTargets(enteringNodeIds, getEffectiveNode, document, ports, portsByNode);
  const removed = collectRemovedConnectionTargetNodeIds(removedNodeIds, existingTargetsByNode);
  const structuralTargets = new Map<NodeId, SVGCircleElement[]>(updated);

  if (removed.size > 0) {
    journal.captureLayer(interactionLayer);
    for (const nodeId of removed) {
      for (const circle of existingTargetsByNode.get(nodeId)!) circle.remove();
    }
  }

  for (const nodeId of survivingDirtyNodeIds) {
    const result = reconcileNodeConnectionTargets(
      getEffectiveNode(nodeId),
      existingTargetsByNode.get(nodeId) ?? [],
      document,
      interactionLayer,
      ports,
      portsByNode,
      journal,
    );
    if (result.kind === 'removed') {
      removed.add(nodeId);
    } else if (result.kind === 'structural') {
      updated.set(nodeId, result.circles);
      structuralTargets.set(nodeId, result.circles);
    }
  }

  if (structuralTargets.size > 0) {
    journal.captureLayer(interactionLayer);
    insertConnectionTargetsInCanonicalOrder(interactionLayer, structuralTargets, trailingAnchor);
  }

  return { updated, removed };
}

function computeDirtyEdgeBounds(
  dirtyEdgeIds: ReadonlySet<EdgeId>,
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  geometries: EdgeGeometries | undefined,
  errorCode: EdgeGeometryErrorCode,
): Map<EdgeId, WorldBounds> {
  const result = new Map<EdgeId, WorldBounds>();
  for (const id of dirtyEdgeIds) {
    const edge = getEdge(id);
    if (!edge) continue;
    const bounds = geometries
      ? computeRoutedEdgeBounds(requireEdgeGeometry(geometries, id))
      : computeStraightEdgeBounds(edge, getNode, ports, portsByNode, errorCode);
    result.set(id, bounds);
  }
  return result;
}

function collectCandidateIds<Id extends string>(
  existingElements: ReadonlyMap<Id, SVGElement>,
  queriedVisible: ReadonlySet<Id> | undefined,
  ...extraSets: readonly Iterable<Id>[]
): Set<Id> {
  const candidateIds = new Set<Id>();
  if (queriedVisible) {
    for (const id of existingElements.keys()) candidateIds.add(id);
    for (const id of queriedVisible) candidateIds.add(id);
  }
  for (const extra of extraSets) {
    for (const id of extra) candidateIds.add(id);
  }
  return candidateIds;
}

function collectLeavingIds<Id extends string>(
  entity: 'node' | 'edge',
  existingElements: ReadonlyMap<Id, SVGElement>,
  expectedLayer: (id: Id) => SVGGElement,
  visibleSet: ReadonlySet<Id>,
): Set<Id> {
  const removed = new Set<Id>();
  for (const [id, existing] of existingElements) {
    if (visibleSet.has(id)) continue;
    if (existing.parentNode !== expectedLayer(id)) throwBaselineEntityConflict(entity, id, 'present', 'missing');
    removed.add(id);
  }
  return removed;
}

function partitionEntityVisibility<Id extends string>(input: {
  readonly entity: 'node' | 'edge';
  readonly candidateIds: ReadonlySet<Id>;
  readonly existingElements: ReadonlyMap<Id, SVGElement>;
  readonly expectedLayer: (id: Id) => SVGGElement;
  readonly existsAfter: (id: Id) => boolean;
  readonly nextBounds: ReadonlyMap<Id, WorldBounds>;
  readonly queriedVisible: ReadonlySet<Id> | undefined;
  readonly cullingBounds: WorldBounds;
  readonly isSurvivingDirty: (id: Id) => boolean;
}): {
  readonly removedIds: Set<Id>;
  readonly enteringIds: Id[];
  readonly survivingDirtyIds: Id[];
} {
  const {
    entity,
    candidateIds,
    existingElements,
    expectedLayer,
    existsAfter,
    nextBounds,
    queriedVisible,
    cullingBounds,
    isSurvivingDirty,
  } = input;
  const removedIds = new Set<Id>();
  const enteringIds: Id[] = [];
  const survivingDirtyIds: Id[] = [];
  for (const id of candidateIds) {
    const wasMounted = existingElements.has(id);
    if (wasMounted && !lookupLiveEntityElement(existingElements, expectedLayer(id), id)) {
      throwBaselineEntityConflict(entity, id, 'present', 'missing');
    }
    const bounds = nextBounds.get(id);
    const shouldMount =
      existsAfter(id) &&
      (bounds !== undefined
        ? worldBoundsIntersect(bounds, cullingBounds)
        : queriedVisible !== undefined
          ? queriedVisible.has(id)
          : wasMounted);
    if (wasMounted && !shouldMount) {
      removedIds.add(id);
    } else if (!wasMounted && shouldMount) {
      enteringIds.push(id);
    } else if (wasMounted && shouldMount && isSurvivingDirty(id)) {
      survivingDirtyIds.push(id);
    }
  }
  enteringIds.sort(compareIds);
  return { removedIds, enteringIds, survivingDirtyIds };
}

function prepareEnteringNodes(
  enteringNodeIds: readonly NodeId[],
  getNode: (id: NodeId) => CanvasNode | undefined,
  document: Document,
  hierarchy: NodeHierarchy,
  nodeContent: NodeContentBuilder | undefined,
  selectedNodeIds: ReadonlySet<NodeId>,
): Map<NodeId, SVGElement> {
  const addedNodes = new Map<NodeId, SVGElement>();
  for (const id of enteringNodeIds) {
    const node = getNode(id);
    if (!node) continue;
    const element = createNodeElement(document, node, getNodeDepth(hierarchy, id), nodeContent);
    if (selectedNodeIds.has(id)) element.setAttribute('data-nodebraid-selected', 'true');
    addedNodes.set(id, element);
  }
  return addedNodes;
}

function prepareEnteringConnectionTargets(
  enteringNodeIds: readonly NodeId[],
  getNode: (id: NodeId) => CanvasNode | undefined,
  document: Document,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
): Map<NodeId, SVGCircleElement[]> {
  const updatedTargets = new Map<NodeId, SVGCircleElement[]>();
  for (const id of enteringNodeIds) {
    const node = getNode(id);
    if (!node) continue;
    const circles = [...createConnectionTargetElements(document, node, ports, portsByNode)];
    if (circles.length > 0) updatedTargets.set(id, circles);
  }
  return updatedTargets;
}

function prepareEnteringEdges(
  enteringEdgeIds: readonly EdgeId[],
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  getNode: (id: NodeId) => CanvasNode | undefined,
  document: Document,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  geometries: EdgeGeometries | undefined,
  selectedEdgeIds: ReadonlySet<EdgeId>,
  reconnectingEdgeId: EdgeId | null,
  errorCode: EdgeGeometryErrorCode,
): Map<EdgeId, SVGElement> {
  const addedEdges = new Map<EdgeId, SVGElement>();
  for (const id of enteringEdgeIds) {
    const edge = getEdge(id);
    if (!edge) continue;
    const element = buildEdgeElement(edge, getNode, document, ports, portsByNode, geometries, errorCode);
    if (selectedEdgeIds.has(id)) element.setAttribute('data-nodebraid-selected', 'true');
    if (reconnectingEdgeId === id) element.setAttribute('data-nodebraid-reconnecting', 'true');
    addedEdges.set(id, element);
  }
  return addedEdges;
}

function prepareSurvivingDirtyEdges(
  survivingDirtyEdgeIds: readonly EdgeId[],
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  getNode: (id: NodeId) => CanvasNode | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  geometries: EdgeGeometries | undefined,
  errorCode: EdgeGeometryErrorCode,
): {
  readonly routed: Array<{ readonly edgeId: EdgeId; readonly edgeType: string; readonly geometry: EdgeGeometry }>;
  readonly straight: Array<{ readonly edgeId: EdgeId; readonly prepared: PreparedStraightEdge }>;
} {
  const routed: Array<{ readonly edgeId: EdgeId; readonly edgeType: string; readonly geometry: EdgeGeometry }> = [];
  const straight: Array<{ readonly edgeId: EdgeId; readonly prepared: PreparedStraightEdge }> = [];
  for (const id of survivingDirtyEdgeIds) {
    const edge = getEdge(id);
    if (!edge) continue;
    if (geometries) {
      routed.push({ edgeId: id, edgeType: edge.type, geometry: requireEdgeGeometry(geometries, id) });
    } else {
      straight.push({ edgeId: id, prepared: prepareStraightEdge(edge, getNode, ports, portsByNode, errorCode) });
    }
  }
  return { routed, straight };
}

function buildEdgeElement(
  edge: CanvasEdge,
  nodesLookup: ReadonlyEntityLookup<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  document: Document,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  geometries: EdgeGeometries | undefined,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): SVGElement {
  return geometries
    ? createRoutedEdgeElement(document, edge.id, edge.type, requireEdgeGeometry(geometries, edge.id))
    : createEdgeElement(document, edge, nodesLookup, ports, portsByNode, errorCode);
}

function collectRemovedConnectionTargetNodeIds(
  removedNodeIds: ReadonlySet<NodeId>,
  existingTargets: ReadonlyMap<NodeId, SVGCircleElement[]>,
): Set<NodeId> {
  const removed = new Set<NodeId>();
  for (const id of removedNodeIds) {
    const circles = existingTargets.get(id);
    if (circles && circles.length > 0) removed.add(id);
  }
  return removed;
}

function applyNodeVisibilityChanges(
  containersLayer: SVGGElement,
  nodesLayer: SVGGElement,
  existingElements: ReadonlyMap<NodeId, SVGElement>,
  removedIds: ReadonlySet<NodeId>,
  addedElements: ReadonlyMap<NodeId, SVGElement>,
  hierarchy: NodeHierarchy,
  journal: DomMutationJournal,
): void {
  if (removedIds.size === 0 && addedElements.size === 0) return;
  if (!hierarchy.hasNesting) {
    journal.captureLayer(nodesLayer);
    for (const id of removedIds) existingElements.get(id)!.remove();
    insertElementsInCanonicalOrder(nodesLayer, 'data-nodebraid-node-id', addedElements);
    return;
  }
  const removedContainers: NodeId[] = [];
  const removedLeaves: NodeId[] = [];
  for (const id of removedIds) {
    if (isContainerNode(hierarchy, id)) removedContainers.push(id);
    else removedLeaves.push(id);
  }
  const addedContainers = new Map<NodeId, SVGElement>();
  const addedLeaves = new Map<NodeId, SVGElement>();
  for (const [id, element] of addedElements) {
    if (isContainerNode(hierarchy, id)) addedContainers.set(id, element);
    else addedLeaves.set(id, element);
  }
  if (removedContainers.length > 0 || addedContainers.size > 0) {
    journal.captureLayer(containersLayer);
    for (const id of removedContainers) existingElements.get(id)!.remove();
    insertNodeElementsInRenderOrder(containersLayer, addedContainers, hierarchy);
  }
  if (removedLeaves.length > 0 || addedLeaves.size > 0) {
    journal.captureLayer(nodesLayer);
    for (const id of removedLeaves) existingElements.get(id)!.remove();
    insertNodeElementsInRenderOrder(nodesLayer, addedLeaves, hierarchy);
  }
}

function applyLayerVisibilityChanges<Id extends string>(
  layer: SVGGElement,
  idAttribute: 'data-nodebraid-node-id' | 'data-nodebraid-edge-id',
  existingElements: ReadonlyMap<Id, SVGElement>,
  removedIds: ReadonlySet<Id>,
  addedElements: ReadonlyMap<Id, SVGElement>,
  journal: DomMutationJournal,
): void {
  if (removedIds.size === 0 && addedElements.size === 0) return;
  journal.captureLayer(layer);
  for (const id of removedIds) existingElements.get(id)!.remove();
  insertElementsInCanonicalOrder(layer, idAttribute, addedElements);
}

function applyConnectionTargetVisibilityChanges(
  interactionLayer: SVGGElement,
  existingTargets: ReadonlyMap<NodeId, SVGCircleElement[]>,
  removedNodeIds: ReadonlySet<NodeId>,
  enteringTargets: ReadonlyMap<NodeId, SVGCircleElement[]>,
  trailingAnchor: Element | null,
  journal: DomMutationJournal,
): void {
  if (removedNodeIds.size === 0 && enteringTargets.size === 0) return;
  journal.captureLayer(interactionLayer);
  for (const id of removedNodeIds) {
    for (const circle of existingTargets.get(id)!) circle.remove();
  }
  insertConnectionTargetsInCanonicalOrder(interactionLayer, enteringTargets, trailingAnchor);
}

/** @internal */
export function insertElementsInCanonicalOrder<Id extends string>(
  layer: SVGGElement,
  idAttribute: 'data-nodebraid-node-id' | 'data-nodebraid-edge-id',
  enteringElements: ReadonlyMap<Id, SVGElement>,
): void {
  if (enteringElements.size === 0) return;
  const sorted = Array.from(enteringElements.entries()).sort(([left], [right]) => compareIds(left, right));
  let cursor: Element | null = layer.firstElementChild;
  for (const [id, element] of sorted) {
    while (cursor !== null) {
      const cursorId = cursor.getAttribute(idAttribute);
      if (cursorId !== null && cursorId < id) {
        cursor = cursor.nextElementSibling;
      } else {
        break;
      }
    }
    layer.insertBefore(element, cursor);
  }
}

/** @internal */
export function insertConnectionTargetsInCanonicalOrder(
  interactionLayer: SVGGElement,
  enteringTargets: ReadonlyMap<NodeId, SVGCircleElement[]>,
  trailingAnchor: Element | null,
): void {
  if (enteringTargets.size === 0) return;
  const sorted = Array.from(enteringTargets.entries()).sort(([left], [right]) => compareIds(left, right));
  let cursor: Element | null = interactionLayer.firstElementChild;
  for (const [nodeId, circles] of sorted) {
    while (cursor !== null && cursor !== trailingAnchor) {
      const cursorNodeId = getConnectionTargetNodeId(cursor);
      if (cursorNodeId === null) break;
      if (cursorNodeId <= nodeId) {
        cursor = cursor.nextElementSibling;
      } else {
        break;
      }
    }
    for (const circle of circles) {
      interactionLayer.insertBefore(circle, cursor);
    }
  }
}

function getConnectionTargetNodeId(element: Element): string | null {
  return (
    element.getAttribute('data-nodebraid-port-node-id') ??
    element.getAttribute('data-nodebraid-connection-anchor-node-id')
  );
}

function createEmptyDomDelta(): CommitDomDelta {
  return {
    addedNodes: new Map(),
    removedNodeIds: new Set(),
    addedEdges: new Map(),
    replacedEdges: new Map(),
    removedEdgeIds: new Set(),
    updatedConnectionTargets: new Map(),
    removedConnectionTargetNodeIds: new Set(),
  };
}

function requireEdgeGeometry(geometries: EdgeGeometries, id: EdgeId): EdgeGeometry {
  const geometry = geometries.get(id);
  if (!geometry) throw new Error('Validated SVG Edge Geometry is missing.');
  return geometry;
}
