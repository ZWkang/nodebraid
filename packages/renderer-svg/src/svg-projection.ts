import { formatEdgeRouteSvgPath, type EdgeRouteBounds, type EdgeRouteObstacle } from '@nodebraid/edge-routing';
import type {
  BoxSelectionInteractionProjection,
  ConnectionPreviewInteractionProjection,
  EdgeReconnectionInteractionProjection,
  InteractionProjection,
  TransientPathOverlayProjection,
} from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, GraphChange, NodeId, Point } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import { RendererError } from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import type { SvgEdgePath } from './contracts';
import {
  createDefaultEdgeRoute,
  createEdgeGeometry,
  isDefaultRoutedEdge,
  resolveEdgeEndpointHandles,
  type EdgeGeometries,
  type EdgeGeometry,
  type EdgeGeometryErrorCode,
} from './edge-geometry';
import { appendEdgeVisuals, createRoutedEdgeElement } from './edge-projection';
import type { NodeContentBuilder } from './node-content';
import {
  compareNodeRenderOrder,
  getNodeDepth,
  getNodeLayer,
  insertNodeElementsInRenderOrder,
  isContainerNode,
  partitionNodeElementsByHierarchy,
  syncContainersLayerMount,
  type NodeHierarchy,
} from './node-hierarchy';
import {
  getNodePortGeometries,
  oppositePortSide,
  resolveConnectionAnchorGeometry,
  resolveEdgeEndpointPoint,
  type PortsByNode,
  type ResolvedEndpointGeometry,
} from './port-geometry';
import type { CommitDomDelta, SvgProjectionIndex } from './projection-index';
import { validateSessionSnapshot, type CapturedCanvasCommit } from './renderer-state';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

export interface ResetDomResult {
  readonly nodeElements: Map<NodeId, SVGElement>;
  readonly edgeElements: Map<EdgeId, SVGElement>;
  readonly connectionTargetElements: Map<NodeId, SVGCircleElement[]>;
}

/** @internal */
export function renderReset(
  snapshot: CanvasSnapshot,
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
  const nodesById = new Map<NodeId, CanvasNode>();
  for (const node of snapshot.nodes) {
    nodesById.set(node.id, node);
    const element = createNodeElement(document, node, getNodeDepth(hierarchy, node.id), nodeContent);
    nodeElements.set(node.id, element);
  }
  const { containers, leaves: nodes } = partitionNodeElementsByHierarchy(nodeElements, hierarchy);
  const edges: SVGElement[] = [];
  for (const edge of snapshot.edges) {
    const element = edgeGeometries
      ? createRoutedEdgeElement(document, edge.id, requireMapValue(edgeGeometries, edge.id))
      : createEdgeElement(document, edge, nodesById, ports, portsByNode);
    edgeElements.set(edge.id, element);
    edges.push(element);
  }
  const targets: SVGCircleElement[] = [];
  for (const node of snapshot.nodes) {
    const circles = [...createConnectionTargetElements(document, node, ports, portsByNode)];
    if (circles.length > 0) {
      connectionTargetElements.set(node.id, circles);
      for (const circle of circles) targets.push(circle);
    }
  }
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

export interface CommitProjectionInput {
  readonly commit: CapturedCanvasCommit;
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
  readonly dirtyEdgeGeometries: ReadonlyMap<EdgeId, EdgeGeometry> | undefined;
  readonly dirtyEdgeIds: ReadonlySet<EdgeId>;
  readonly dirtyTargetNodeIds: ReadonlySet<NodeId>;
  readonly restoredDragNodeIds: ReadonlySet<NodeId>;
  readonly effectiveAfterNode: (id: NodeId) => CanvasNode | undefined;
  readonly effectiveAfterEdge: (id: EdgeId) => CanvasEdge | undefined;
  readonly completeProjection?: (journal: DomMutationJournal, delta: CommitDomDelta) => void;
}

/** @internal */
export function validateCommitAgainstBaseline(
  commit: CapturedCanvasCommit,
  baselineSnapshot: CanvasSnapshot | undefined,
  acceptedSession: SessionSnapshot | undefined,
  afterNodesById: ReadonlyMap<NodeId, CanvasNode>,
  afterEdgesById: ReadonlyMap<EdgeId, CanvasEdge>,
): void {
  const baselineRevision = baselineSnapshot?.revision;
  const beforeRevision = commit.before.revision;
  const afterRevision = commit.after.revision;
  if (
    baselineRevision === undefined ||
    beforeRevision !== baselineRevision ||
    afterRevision !== beforeRevision + 1 ||
    commit.changeSet.beforeRevision !== beforeRevision ||
    commit.changeSet.revision !== afterRevision
  ) {
    throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'SVG Renderer Commit is not contiguous with its Baseline.', {
      expectedRevision: baselineRevision ?? null,
      receivedRevision: beforeRevision,
    });
  }
  if (!canvasSnapshotsEqual(baselineSnapshot, commit.before)) {
    throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'SVG Renderer Commit before View differs from its Baseline.', {
      issue: 'BASELINE_CONTENT_MISMATCH',
      expectedRevision: baselineRevision,
      receivedRevision: beforeRevision,
    });
  }
  validateChangeSetConsistency(commit);
  if (acceptedSession) validateSessionSnapshot(acceptedSession, commit.after, afterNodesById, afterEdgesById);
}

/** @internal */
export function applyCommit(input: CommitProjectionInput): CommitDomDelta {
  const {
    commit,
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
    dirtyEdgeGeometries,
    dirtyEdgeIds,
    dirtyTargetNodeIds,
    restoredDragNodeIds,
    effectiveAfterNode,
    effectiveAfterEdge,
    completeProjection,
  } = input;

  const previousHierarchy = projectionIndex.hierarchy;
  const addedNodes = new Map<NodeId, SVGElement>();
  const removedNodeIds = new Set<NodeId>();
  const replacedNodeChanges: Array<{
    readonly id: NodeId;
    readonly after: CanvasNode;
    readonly validated: SVGElement;
  }> = [];
  const addedEdges = new Map<EdgeId, SVGElement>();
  const replacedEdges = new Map<EdgeId, SVGElement>();
  const removedEdgeIds = new Set<EdgeId>();

  // Pre-validate all changed entities and dirty edges before touching live DOM.
  for (const change of commit.changeSet.changes) {
    if (change.entity === 'node') {
      const existingLayer = getNodeLayer(previousHierarchy, change.id, containersLayer, nodesLayer);
      const existing = lookupLiveEntityElement(projectionIndex.nodeElements, existingLayer, change.id);
      if (change.before === null && change.after !== null) {
        if (existing) throwBaselineEntityConflict('node', change.id, 'missing', 'present');
        const effective = effectiveAfterNode(change.id) ?? change.after;
        addedNodes.set(
          change.id,
          createNodeElement(document, effective, getNodeDepth(nextHierarchy, change.id), nodeContent),
        );
      } else if (change.before !== null && change.after === null) {
        if (!existing) throwBaselineEntityConflict('node', change.id, 'present', 'missing');
        removedNodeIds.add(change.id);
      } else {
        if (!existing || change.after === null) throwBaselineEntityConflict('node', change.id, 'present', 'missing');
        const effective = effectiveAfterNode(change.id) ?? change.after;
        const previous = projectionIndex.baselineNodes.get(change.id);
        replacedNodeChanges.push({
          id: change.id,
          after: effective,
          validated: createNodeElement(
            document,
            effective,
            getNodeDepth(nextHierarchy, change.id),
            nodeContent,
            previous,
          ),
        });
      }
    } else {
      const existing = lookupLiveEntityElement(projectionIndex.edgeElements, edgesLayer, change.id);
      if (change.before === null && change.after !== null) {
        if (existing) throwBaselineEntityConflict('edge', change.id, 'missing', 'present');
        const effective = effectiveAfterEdge(change.id) ?? change.after;
        addedEdges.set(
          change.id,
          dirtyEdgeGeometries
            ? createRoutedEdgeElement(document, change.id, requireMapValue(dirtyEdgeGeometries, change.id))
            : createEdgeElement(document, effective, effectiveAfterNode, ports, portsByNode),
        );
      } else if (change.before !== null && change.after === null) {
        if (!existing) throwBaselineEntityConflict('edge', change.id, 'present', 'missing');
        removedEdgeIds.add(change.id);
      } else if (!existing || change.after === null) {
        throwBaselineEntityConflict('edge', change.id, 'present', 'missing');
      }
    }
  }

  const validatedDirtyEdges = new Map<EdgeId, SVGElement>();
  for (const edgeId of dirtyEdgeIds) {
    if (removedEdgeIds.has(edgeId) || addedEdges.has(edgeId)) continue;
    const edge = effectiveAfterEdge(edgeId);
    if (!edge) continue;
    const existing = lookupLiveEntityElement(projectionIndex.edgeElements, edgesLayer, edgeId);
    if (!existing) throwBaselineEntityConflict('edge', edgeId, 'present', 'missing');
    validatedDirtyEdges.set(
      edgeId,
      dirtyEdgeGeometries
        ? createRoutedEdgeElement(document, edgeId, requireMapValue(dirtyEdgeGeometries, edgeId))
        : createEdgeElement(document, edge, effectiveAfterNode, ports, portsByNode),
    );
  }

  if (hierarchyChanged) {
    assertMountedNodesInExpectedLayers(
      projectionIndex.nodeElements,
      removedNodeIds,
      previousHierarchy,
      containersLayer,
      nodesLayer,
    );
  }

  const journal = new DomMutationJournal();
  try {
    for (const entry of replacedNodeChanges) {
      const existing = projectionIndex.nodeElements.get(entry.id)!;
      updateNodeElement(existing, entry.after, getNodeDepth(nextHierarchy, entry.id), journal);
      if (existing.localName === 'g' && entry.validated.firstChild) {
        journal.replaceChildren(existing, [...entry.validated.childNodes]);
      }
    }
    for (const id of restoredDragNodeIds) {
      if (removedNodeIds.has(id) || addedNodes.has(id)) continue;
      const existing = projectionIndex.nodeElements.get(id);
      const effective = effectiveAfterNode(id);
      if (existing && effective) updateNodePosition(existing, effective.position, journal);
    }
    if (hierarchyChanged) {
      reconcileMountedNodeLayers({
        projection,
        containersLayer,
        edgesLayer,
        nodesLayer,
        existingElements: projectionIndex.nodeElements,
        removedNodeIds,
        addedNodes,
        getAfterNode: effectiveAfterNode,
        nextHierarchy,
        journal,
      });
    } else {
      if (addedNodes.size > 0 || removedNodeIds.size > 0) journal.captureLayer(nodesLayer);
      for (const id of removedNodeIds) {
        projectionIndex.nodeElements.get(id)!.remove();
      }
      if (addedNodes.size > 0) {
        if (!nextHierarchy.hasNesting) {
          insertAddedInCanonicalOrder(nodesLayer, commit.after.nodes, addedNodes, projectionIndex.nodeElements);
        } else {
          insertNodeElementsInRenderOrder(nodesLayer, addedNodes, nextHierarchy);
        }
      }
    }

    if (addedEdges.size > 0 || removedEdgeIds.size > 0) journal.captureLayer(edgesLayer);
    for (const id of removedEdgeIds) {
      projectionIndex.edgeElements.get(id)!.remove();
    }
    for (const [edgeId, validated] of validatedDirtyEdges) {
      const existing = projectionIndex.edgeElements.get(edgeId)!;
      const nextElement = copyEdgeProjection(validated, existing, edgesLayer, journal);
      if (nextElement !== existing) replacedEdges.set(edgeId, nextElement);
    }
    if (addedEdges.size > 0) {
      insertAddedInCanonicalOrder(
        edgesLayer,
        commit.after.edges,
        addedEdges,
        projectionIndex.edgeElements,
        replacedEdges,
      );
    }

    const targetDelta = syncDirtyConnectionTargets(
      commit.after.nodes,
      dirtyTargetNodeIds,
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
      removedNodeIds,
      addedEdges,
      replacedEdges,
      removedEdgeIds,
      updatedConnectionTargets: targetDelta.updated,
      removedConnectionTargetNodeIds: targetDelta.removed,
    };
    completeProjection?.(journal, domDelta);
    return domDelta;
  } catch (error) {
    const rollbackErrors = journal.rollback();
    if (rollbackErrors.length > 0) {
      throw new ProjectionRollbackError([error, ...rollbackErrors]);
    }
    throw error;
  }
}

/** Updates only dirty nodes' connection targets without scanning or re-appending untouched nodes. */
export function syncDirtyConnectionTargets(
  orderedNodes: readonly CanvasNode[],
  dirtyNodeIds: ReadonlySet<NodeId>,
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
  const updated = new Map<NodeId, SVGCircleElement[]>();
  const removed = new Set<NodeId>();
  if (dirtyNodeIds.size === 0) return { updated, removed };

  const structuralNodes: Array<{
    readonly index: number;
    readonly nodeId: NodeId;
    readonly circles: SVGCircleElement[];
  }> = [];

  for (const nodeId of dirtyNodeIds) {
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
      const canonicalIndex = findCanonicalIndex(orderedNodes, nodeId);
      if (canonicalIndex >= 0) structuralNodes.push({ index: canonicalIndex, nodeId, circles: result.circles });
    }
  }

  if (structuralNodes.length > 0) {
    structuralNodes.sort((left, right) => right.index - left.index);
    const lookupCircles = (id: NodeId): readonly SVGCircleElement[] | undefined => {
      if (removed.has(id)) return undefined;
      return updated.get(id) ?? existingTargetsByNode.get(id);
    };
    for (const entry of structuralNodes) {
      let anchor: Element | null = trailingAnchor;
      for (let nextIndex = entry.index + 1; nextIndex < orderedNodes.length; nextIndex += 1) {
        const nextCircles = lookupCircles(orderedNodes[nextIndex]!.id);
        if (nextCircles && nextCircles.length > 0 && nextCircles[0]!.parentNode === interactionLayer) {
          anchor = nextCircles[0]!;
          break;
        }
      }
      for (const circle of entry.circles) {
        interactionLayer.insertBefore(circle, anchor);
      }
    }
  }
  return { updated, removed };
}

/** @internal */
export type ConnectionTargetReconcileResult =
  | Readonly<{ readonly kind: 'unchanged' }>
  | Readonly<{ readonly kind: 'removed' }>
  | Readonly<{ readonly kind: 'structural'; readonly circles: SVGCircleElement[] }>;

const CONNECTION_TARGET_GEOMETRY_ATTRS = ['cx', 'cy', 'data-nodebraid-port-side', 'data-nodebraid-port-label'] as const;

/** @internal Reconciles one mounted node's Port/Connection Anchor circles in place or returns structural replacements. */
export function reconcileNodeConnectionTargets(
  node: CanvasNode | undefined,
  existing: readonly SVGCircleElement[],
  document: Document,
  interactionLayer: SVGGElement,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  journal: DomMutationJournal,
): ConnectionTargetReconcileResult {
  if (!node) {
    if (existing.length > 0) {
      journal.captureLayer(interactionLayer);
      for (const circle of existing) circle.remove();
      return { kind: 'removed' };
    }
    return { kind: 'unchanged' };
  }
  const candidates = createConnectionTargetElements(document, node, ports, portsByNode);
  if (existing.length === candidates.length && sameConnectionTargetKeys(existing, candidates)) {
    for (let index = 0; index < existing.length; index += 1) {
      copyGeometryAttributes(candidates[index]!, existing[index]!, CONNECTION_TARGET_GEOMETRY_ATTRS, journal);
    }
    return { kind: 'unchanged' };
  }
  journal.captureLayer(interactionLayer);
  const existingByKey = new Map(existing.map((element) => [connectionTargetKey(element), element]));
  const nextCircles: SVGCircleElement[] = [];
  for (const candidate of candidates) {
    const key = connectionTargetKey(candidate);
    const reused = existingByKey.get(key);
    if (reused) {
      copyGeometryAttributes(candidate, reused, CONNECTION_TARGET_GEOMETRY_ATTRS, journal);
      nextCircles.push(reused);
      existingByKey.delete(key);
    } else {
      nextCircles.push(candidate);
    }
  }
  for (const obsolete of existingByKey.values()) obsolete.remove();
  return nextCircles.length === 0 ? { kind: 'removed' } : { kind: 'structural', circles: nextCircles };
}

/** Updates only dirty nodes' existing connection target circle coordinates during node-drag. */
export function updateDirtyDragConnectionTargets(
  dirtyNodeIds: ReadonlySet<NodeId>,
  getEffectiveNode: (id: NodeId) => CanvasNode | undefined,
  document: Document,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  existingTargetsByNode: ReadonlyMap<NodeId, SVGCircleElement[]>,
  journal: DomMutationJournal,
): void {
  for (const nodeId of dirtyNodeIds) {
    const node = getEffectiveNode(nodeId);
    const existing = existingTargetsByNode.get(nodeId);
    if (!node || !existing || existing.length === 0) continue;
    const candidates = createConnectionTargetElements(document, node, ports, portsByNode);
    for (let index = 0; index < existing.length && index < candidates.length; index += 1) {
      copyGeometryAttributes(candidates[index]!, existing[index]!, ['cx', 'cy'], journal);
    }
  }
}

/** @internal */
export function showsEdgeEndpoints(interaction: InteractionProjection | null): boolean {
  return interaction === null || interaction.type === 'viewport-pan' || interaction.type === 'node-drag';
}

/** @internal */
export interface VisibleEdgeIdLookup {
  readonly size: number;
  has(id: EdgeId): boolean;
  toSortedIds(): readonly EdgeId[];
}

/** @internal */
export interface EdgeEndpointCullingOptions {
  readonly bounds: WorldBounds;
  readonly visibleEdgeIds?: VisibleEdgeIdLookup;
  readonly selectedEdgeIdSet?: ReadonlySet<EdgeId>;
}

/** @internal */
export function syncEdgeEndpoints(
  getEffectiveNode: (id: NodeId) => CanvasNode | undefined,
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  session: SessionSnapshot,
  interaction: InteractionProjection | null,
  document: Document,
  interactionLayer: SVGGElement,
  existingEdgeEndpoints: ReadonlyMap<string, SVGCircleElement>,
  trailingAnchor: Element | null,
  journal: DomMutationJournal,
  edgeGeometries?: EdgeGeometries,
  culling?: EdgeEndpointCullingOptions,
): Map<string, SVGCircleElement> {
  const showHandles = showsEdgeEndpoints(interaction);
  const existing: SVGCircleElement[] = [];
  const existingByKey = new Map<string, SVGCircleElement>();
  for (const [key, element] of existingEdgeEndpoints) {
    if (element.parentNode === interactionLayer) {
      existing.push(element);
      existingByKey.set(key, element);
    }
  }
  if (!showHandles || session.selection.edgeIds.length === 0) {
    if (existing.length > 0) {
      journal.captureLayer(interactionLayer);
      for (const element of existing) element.remove();
    }
    return new Map();
  }
  const candidateEdgeIds = selectEndpointCandidateEdgeIds(
    session.selection.edgeIds,
    culling?.visibleEdgeIds,
    culling?.selectedEdgeIdSet,
  );
  const nextEdgeEndpoints = new Map<string, SVGCircleElement>();
  const ordered: SVGCircleElement[] = [];
  let structuralChange = false;
  for (const edgeId of candidateEdgeIds) {
    const edge = getEdge(edgeId);
    if (!edge) continue;
    const handles = resolveEdgeEndpointHandles(edge, getEffectiveNode, ports, edgeGeometries, portsByNode);
    for (const endpoint of ['source', 'target'] as const) {
      const point = endpoint === 'source' ? handles.source : handles.target;
      if (
        culling &&
        (point.x < culling.bounds.minX ||
          point.x > culling.bounds.maxX ||
          point.y < culling.bounds.minY ||
          point.y > culling.bounds.maxY)
      ) {
        continue;
      }
      const key = JSON.stringify([edge.id, endpoint]);
      const reused = existingByKey.get(key);
      if (reused) {
        setElementAttribute(reused, 'cx', String(point.x), journal);
        setElementAttribute(reused, 'cy', String(point.y), journal);
        ordered.push(reused);
        nextEdgeEndpoints.set(key, reused);
        existingByKey.delete(key);
      } else {
        structuralChange = true;
        const element = createSvgElement(document, 'circle');
        element.setAttribute('class', 'nodebraid-renderer-svg__edge-endpoint');
        element.setAttribute('data-nodebraid-edge-endpoint-edge-id', edge.id);
        element.setAttribute('data-nodebraid-edge-endpoint', endpoint);
        element.setAttribute('cx', String(point.x));
        element.setAttribute('cy', String(point.y));
        ordered.push(element);
        nextEdgeEndpoints.set(key, element);
      }
    }
  }
  if (existingByKey.size > 0) {
    structuralChange = true;
    journal.captureLayer(interactionLayer);
    for (const element of existingByKey.values()) element.remove();
  }
  if (structuralChange || !elementsAlreadyInOrder(existing, ordered)) {
    journal.captureLayer(interactionLayer);
    for (const element of ordered) interactionLayer.insertBefore(element, trailingAnchor);
  }
  return nextEdgeEndpoints;
}

/** @internal */
export function setReconnectingEdge(
  previousEdgeId: EdgeId | null,
  nextEdgeId: EdgeId | null,
  resolveEdgeElement: (id: EdgeId) => SVGElement | undefined,
  journal?: DomMutationJournal,
): void {
  if (previousEdgeId === nextEdgeId) return;
  if (previousEdgeId !== null) {
    const previous = resolveEdgeElement(previousEdgeId);
    if (previous) removeElementAttribute(previous, 'data-nodebraid-reconnecting', journal);
  }
  if (nextEdgeId !== null) {
    const next = resolveEdgeElement(nextEdgeId);
    if (next) setElementAttribute(next, 'data-nodebraid-reconnecting', 'true', journal);
  }
}

function selectEndpointCandidateEdgeIds(
  selectedEdgeIds: readonly EdgeId[],
  visibleEdgeIds: VisibleEdgeIdLookup | undefined,
  selectedEdgeIdSet?: ReadonlySet<EdgeId>,
): readonly EdgeId[] {
  if (!visibleEdgeIds) return selectedEdgeIds;
  if (selectedEdgeIds.length <= visibleEdgeIds.size) {
    return selectedEdgeIds.filter((edgeId) => visibleEdgeIds.has(edgeId));
  }
  const selectedSet = selectedEdgeIdSet ?? new Set<EdgeId>(selectedEdgeIds);
  return visibleEdgeIds.toSortedIds().filter((edgeId) => selectedSet.has(edgeId));
}

/** @internal */
export function createConnectionTargetElements(
  document: Document,
  node: CanvasNode,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
): readonly SVGCircleElement[] {
  const size = node.size;
  if (!size || size.width <= 0 || size.height <= 0) return [];
  const portGeometries = getNodePortGeometries(node, ports, portsByNode);
  if (portGeometries.length > 0) {
    return portGeometries.map((geometry) => {
      const element = createSvgElement(document, 'circle');
      element.setAttribute('class', 'nodebraid-renderer-svg__port');
      element.setAttribute('data-nodebraid-port-node-id', node.id);
      element.setAttribute('data-nodebraid-port-id', geometry.portId);
      element.setAttribute('data-nodebraid-port-role', geometry.role);
      element.setAttribute('data-nodebraid-port-side', geometry.side);
      element.setAttribute('cx', String(geometry.worldPoint.x));
      element.setAttribute('cy', String(geometry.worldPoint.y));
      if (geometry.label !== undefined) {
        element.setAttribute('data-nodebraid-port-label', geometry.label);
      }
      return element;
    });
  }
  return (['target', 'source'] as const).map((role) => {
    const element = createSvgElement(document, 'circle');
    element.setAttribute('class', 'nodebraid-renderer-svg__connection-anchor');
    element.setAttribute('data-nodebraid-connection-anchor-node-id', node.id);
    element.setAttribute('data-nodebraid-connection-anchor-role', role);
    element.setAttribute('cx', String(role === 'source' ? node.position.x + size.width : node.position.x));
    element.setAttribute('cy', String(node.position.y + size.height / 2));
    return element;
  });
}

function connectionTargetKey(element: SVGElement): string {
  const portNodeId = element.getAttribute('data-nodebraid-port-node-id');
  if (portNodeId !== null) {
    return JSON.stringify([
      'port',
      portNodeId,
      element.getAttribute('data-nodebraid-port-id'),
      element.getAttribute('data-nodebraid-port-role'),
    ]);
  }
  return JSON.stringify([
    'anchor',
    element.getAttribute('data-nodebraid-connection-anchor-node-id'),
    element.getAttribute('data-nodebraid-connection-anchor-role'),
  ]);
}

function sameConnectionTargetKeys(
  existing: readonly SVGCircleElement[],
  candidates: readonly SVGCircleElement[],
): boolean {
  for (let index = 0; index < existing.length; index += 1) {
    if (connectionTargetKey(existing[index]!) !== connectionTargetKey(candidates[index]!)) return false;
  }
  return true;
}

/** @internal */
export function applyConnectionPreview(
  preview: ConnectionPreviewInteractionProjection,
  snapshot: CanvasSnapshot,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  interactionLayer: SVGGElement,
  existingPreview: SVGElement | null,
  journal: DomMutationJournal,
  path?: SvgEdgePath,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): SVGElement {
  const source = resolveConnectionAnchorGeometry(snapshot, ports, preview.source, nodesById, portsByNode);
  const previewTarget = preview.target;
  const endpoint: ResolvedEndpointGeometry =
    previewTarget.type === 'none'
      ? { point: preview.pointerWorldPoint, side: oppositePortSide(source.side) }
      : resolveConnectionAnchorGeometry(snapshot, ports, previewTarget.anchor, nodesById, portsByNode);
  const sourceNode = nodesById.get(preview.source.nodeId)!;
  const targetNode = previewTarget.type === 'none' ? undefined : nodesById.get(previewTarget.anchor.nodeId);
  return renderConnectionPreviewElement(
    source,
    endpoint,
    snapshot,
    sourceNode,
    targetNode,
    previewTarget.type,
    interactionLayer,
    existingPreview,
    journal,
    path,
    errorCode,
  );
}

/** @internal */
export function applyEdgeReconnectionPreview(
  preview: EdgeReconnectionInteractionProjection,
  snapshot: CanvasSnapshot,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  interactionLayer: SVGGElement,
  existingPreview: SVGElement | null,
  journal: DomMutationJournal,
  path?: SvgEdgePath,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): SVGElement {
  const fixed = resolveConnectionAnchorGeometry(snapshot, ports, preview.fixedAnchor, nodesById, portsByNode);
  const previewTarget = preview.target;
  const moving: ResolvedEndpointGeometry =
    previewTarget.type === 'none'
      ? { point: preview.pointerWorldPoint, side: oppositePortSide(fixed.side) }
      : resolveConnectionAnchorGeometry(snapshot, ports, previewTarget.anchor, nodesById, portsByNode);
  const source = preview.endpoint === 'target' ? fixed : moving;
  const target = preview.endpoint === 'target' ? moving : fixed;
  const fixedNode = nodesById.get(preview.fixedAnchor.nodeId)!;
  const movingNode = previewTarget.type === 'none' ? undefined : nodesById.get(previewTarget.anchor.nodeId);
  const sourceNode = preview.endpoint === 'target' ? fixedNode : movingNode;
  const targetNode = preview.endpoint === 'target' ? movingNode : fixedNode;
  return renderConnectionPreviewElement(
    source,
    target,
    snapshot,
    sourceNode,
    targetNode,
    previewTarget.type,
    interactionLayer,
    existingPreview,
    journal,
    path,
    errorCode,
  );
}

function renderConnectionPreviewElement(
  source: ResolvedEndpointGeometry,
  endpoint: ResolvedEndpointGeometry,
  snapshot: CanvasSnapshot,
  sourceNode: CanvasNode | undefined,
  targetNode: CanvasNode | undefined,
  targetState: 'none' | 'valid' | 'invalid',
  interactionLayer: SVGGElement,
  existingPreview: SVGElement | null,
  journal: DomMutationJournal,
  path?: SvgEdgePath,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): SVGElement {
  const liveExisting = existingPreview?.parentNode === interactionLayer ? existingPreview : null;
  if (path) {
    const sourceBounds = toNodeBounds(sourceNode);
    const targetBounds = toNodeBounds(targetNode);
    const obstacles: readonly EdgeRouteObstacle[] | undefined =
      path === 'orthogonal-avoid'
        ? snapshot.nodes.flatMap((node) =>
            node.size && node.id !== sourceNode?.id && node.id !== targetNode?.id
              ? [
                  {
                    id: node.id,
                    x: node.position.x,
                    y: node.position.y,
                    width: node.size.width,
                    height: node.size.height,
                  },
                ]
              : [],
          )
        : undefined;
    const geometry = createEdgeGeometry(
      source,
      endpoint,
      { path },
      {
        sourceBounds,
        targetBounds,
        obstacles,
        isSelfLoop: sourceNode !== undefined && targetNode !== undefined && sourceNode.id === targetNode.id,
        errorCode,
      },
    );
    const candidate = createSvgElement(interactionLayer.ownerDocument, 'g');
    appendEdgeVisuals(candidate, geometry);
    let element = liveExisting?.localName === 'g' ? (liveExisting as SVGGElement) : null;
    if (!element) {
      journal.captureLayer(interactionLayer);
      if (liveExisting) liveExisting.remove();
      element = candidate;
      element.setAttribute('class', 'nodebraid-renderer-svg__connection-preview');
      element.setAttribute('data-nodebraid-connection-preview', '');
      interactionLayer.append(element);
    } else {
      journal.replaceChildren(element, [...candidate.childNodes]);
    }
    setElementAttribute(element, 'data-nodebraid-connection-target', targetState, journal);
    return element;
  }
  let element = liveExisting?.localName === 'line' ? (liveExisting as SVGLineElement) : null;
  if (!element) {
    journal.captureLayer(interactionLayer);
    if (liveExisting) liveExisting.remove();
    element = createSvgElement(interactionLayer.ownerDocument, 'line');
    element.setAttribute('class', 'nodebraid-renderer-svg__connection-preview');
    element.setAttribute('data-nodebraid-connection-preview', '');
    interactionLayer.append(element);
  }
  setElementAttribute(element, 'x1', String(source.point.x), journal);
  setElementAttribute(element, 'y1', String(source.point.y), journal);
  setElementAttribute(element, 'x2', String(endpoint.point.x), journal);
  setElementAttribute(element, 'y2', String(endpoint.point.y), journal);
  setElementAttribute(element, 'data-nodebraid-connection-target', targetState, journal);
  return element;
}

/** @internal */
export function clearConnectionPreview(
  existingPreview: SVGElement | null,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
): null {
  if (existingPreview?.parentNode === interactionLayer) {
    journal.captureLayer(interactionLayer);
    existingPreview.remove();
  }
  return null;
}

/** @internal */
export function applyBoxSelection(
  projection: BoxSelectionInteractionProjection,
  interactionLayer: SVGGElement,
  existingBoxSelection: SVGRectElement | null,
  journal: DomMutationJournal,
): SVGRectElement {
  let element = existingBoxSelection?.parentNode === interactionLayer ? existingBoxSelection : null;
  if (!element) {
    journal.captureLayer(interactionLayer);
    element = createSvgElement(interactionLayer.ownerDocument, 'rect');
    element.setAttribute('class', 'nodebraid-renderer-svg__box-selection');
    element.setAttribute('data-nodebraid-box-selection', '');
    interactionLayer.append(element);
  }
  setElementAttribute(element, 'x', String(projection.rect.x), journal);
  setElementAttribute(element, 'y', String(projection.rect.y), journal);
  setElementAttribute(element, 'width', String(projection.rect.width), journal);
  setElementAttribute(element, 'height', String(projection.rect.height), journal);
  return element;
}

/** @internal */
export function clearBoxSelection(
  existingBoxSelection: SVGRectElement | null,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
): null {
  if (existingBoxSelection?.parentNode === interactionLayer) {
    journal.captureLayer(interactionLayer);
    existingBoxSelection.remove();
  }
  return null;
}

/** @internal */
export function applyTransientOverlay(
  projection: TransientPathOverlayProjection,
  interactionLayer: SVGGElement,
  existingOverlay: SVGGElement | null,
  journal: DomMutationJournal,
): SVGGElement {
  const document = interactionLayer.ownerDocument;
  const pathElements = projection.paths.map((path) => {
    const element = createSvgElement(document, 'path');
    element.setAttribute('class', 'nodebraid-renderer-svg__transient-overlay-path');
    element.setAttribute('data-nodebraid-transient-overlay-path', '');
    element.setAttribute('data-nodebraid-transient-overlay-kind', path.kind);
    element.setAttribute('data-nodebraid-transient-overlay-closed', path.closed === true ? 'true' : 'false');
    element.setAttribute('d', formatTransientOverlayPath(path.points, path.closed === true));
    return element;
  });
  let container = existingOverlay?.parentNode === interactionLayer ? existingOverlay : null;
  if (!container) {
    journal.captureLayer(interactionLayer);
    container = createSvgElement(document, 'g');
    container.setAttribute('class', 'nodebraid-renderer-svg__transient-overlay');
    container.setAttribute('data-nodebraid-transient-overlay', '');
    container.setAttribute('pointer-events', 'none');
    container.replaceChildren(...pathElements);
    interactionLayer.append(container);
    return container;
  }
  journal.replaceChildren(container, pathElements);
  return container;
}

/** @internal */
export function clearTransientOverlay(
  existingOverlay: SVGGElement | null,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
): null {
  if (existingOverlay?.parentNode === interactionLayer) {
    journal.captureLayer(interactionLayer);
    existingOverlay.remove();
  }
  return null;
}

function formatTransientOverlayPath(points: readonly Point[], closed: boolean): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  const segments = [`M ${first!.x} ${first!.y}`];
  for (const point of rest) segments.push(`L ${point.x} ${point.y}`);
  if (closed) segments.push('Z');
  return segments.join(' ');
}

/** Updates only dirty dragged nodes and their incident straight edges in O(|dirty|). */
export function applyDirtyNodeDragProjection(
  dirtyNodeIds: ReadonlySet<NodeId>,
  dirtyEdgeIds: ReadonlySet<EdgeId>,
  getEffectiveNode: (id: NodeId) => CanvasNode | undefined,
  getEdge: (id: EdgeId) => CanvasEdge | undefined,
  nodeElements: ReadonlyMap<NodeId, SVGElement>,
  edgeElements: ReadonlyMap<EdgeId, SVGElement>,
  edgesLayer: SVGGElement,
  document: Document,
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  journal: DomMutationJournal,
  skipStraightEdges: boolean,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): Map<EdgeId, SVGElement> {
  const replacedEdges = new Map<EdgeId, SVGElement>();
  for (const nodeId of dirtyNodeIds) {
    const node = getEffectiveNode(nodeId);
    const element = nodeElements.get(nodeId);
    if (!node || !element) throwBaselineEntityConflict('node', nodeId, 'present', 'missing');
    updateNodePosition(element, node.position, journal);
  }
  if (skipStraightEdges) return replacedEdges;
  for (const edgeId of dirtyEdgeIds) {
    const edge = getEdge(edgeId);
    const existing = edgeElements.get(edgeId);
    if (!edge || !existing) throwBaselineEntityConflict('edge', edgeId, 'present', 'missing');
    const validated = createEdgeElement(document, edge, getEffectiveNode, ports, portsByNode, errorCode);
    const nextElement = copyEdgeProjection(validated, existing, edgesLayer, journal);
    if (nextElement !== existing) replacedEdges.set(edgeId, nextElement);
  }
  return replacedEdges;
}

function insertAddedInCanonicalOrder<Id extends string>(
  layer: SVGGElement,
  orderedEntities: readonly Readonly<{ readonly id: Id }>[],
  addedElements: ReadonlyMap<Id, SVGElement>,
  existingElements: ReadonlyMap<Id, SVGElement>,
  replacedElements?: ReadonlyMap<Id, SVGElement>,
): void {
  const placements: Array<{ readonly index: number; readonly element: SVGElement }> = [];
  for (const [id, element] of addedElements) {
    const index = findCanonicalIndex(orderedEntities, id);
    if (index >= 0) placements.push({ index, element });
  }
  placements.sort((left, right) => right.index - left.index);
  for (const placement of placements) {
    const nextEntity = orderedEntities[placement.index + 1];
    const nextElement = nextEntity
      ? (addedElements.get(nextEntity.id) ??
        replacedElements?.get(nextEntity.id) ??
        existingElements.get(nextEntity.id) ??
        null)
      : null;
    layer.insertBefore(placement.element, nextElement);
  }
}

function findCanonicalIndex<Id extends string>(
  orderedEntities: readonly Readonly<{ readonly id: Id }>[],
  id: Id,
): number {
  let low = 0;
  let high = orderedEntities.length - 1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const candidate = orderedEntities[mid]!.id;
    if (candidate === id) return mid;
    if (candidate < id) low = mid + 1;
    else high = mid - 1;
  }
  return -1;
}

function elementsAlreadyInOrder(previous: readonly Element[], next: readonly Element[]): boolean {
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    if (previous[index] !== next[index]) return false;
  }
  return true;
}

/** @internal */
export function lookupLiveEntityElement<Id extends string>(
  elements: ReadonlyMap<Id, SVGElement>,
  layer: SVGGElement,
  id: Id,
): SVGElement | undefined {
  const existing = elements.get(id);
  return existing && existing.parentNode === layer ? existing : undefined;
}

/** @internal */
export function copyEdgeProjection(
  source: SVGElement,
  target: SVGElement,
  edgesLayer: SVGGElement,
  journal: DomMutationJournal,
): SVGElement {
  if (source.localName !== target.localName) {
    journal.captureLayer(edgesLayer);
    for (const attr of ['data-nodebraid-selected', 'data-nodebraid-reconnecting'] as const) {
      const value = target.getAttribute(attr);
      if (value !== null) source.setAttribute(attr, value);
    }
    target.replaceWith(source);
    return source;
  }
  if (source.localName === 'g') journal.replaceChildren(target, [...source.childNodes]);
  else if (source.localName === 'path')
    copyGeometryAttributes(source, target, ['d', 'data-nodebraid-edge-path'], journal);
  else copyGeometryAttributes(source, target, ['x1', 'y1', 'x2', 'y2'], journal);
  return target;
}

/** @internal */
export function validateNodeGeometry(node: CanvasNode): void {
  if (!node.size) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Node projection requires an explicit Size.', {
      issue: 'MISSING_NODE_SIZE',
      nodeId: node.id,
    });
  }
}

/** @internal */
export function createNodeElement(
  document: Document,
  node: CanvasNode,
  depth = 0,
  nodeContent?: NodeContentBuilder,
  previous?: CanvasNode,
): SVGElement {
  validateNodeGeometry(node);
  const element = nodeContent ? createSvgElement(document, 'g') : createSvgElement(document, 'rect');
  element.setAttribute('class', 'nodebraid-renderer-svg__node');
  element.setAttribute('data-nodebraid-node-id', node.id);
  updateNodeElement(element, node, depth);
  if (
    nodeContent &&
    (!previous ||
      previous.type !== node.type ||
      previous.size?.width !== node.size!.width ||
      previous.size.height !== node.size!.height ||
      !Object.is(previous.data, node.data))
  ) {
    element.append(nodeContent(node, node.size!, document));
  }
  return element;
}

/** @internal */
export function updateNodeElement(
  element: SVGElement,
  node: CanvasNode,
  depth: number,
  journal?: DomMutationJournal,
): void {
  validateNodeGeometry(node);
  updateNodePosition(element, node.position, journal);
  if (element.localName === 'rect') {
    setElementAttribute(element, 'width', String(node.size!.width), journal);
    setElementAttribute(element, 'height', String(node.size!.height), journal);
  }
  updateNodeHierarchyAttributes(element, node.parentId, depth, journal);
}

/** @internal */
export function updateNodeHierarchyAttributes(
  element: SVGElement,
  parentId: NodeId | undefined,
  depth: number,
  journal?: DomMutationJournal,
): void {
  setElementAttribute(element, 'data-nodebraid-depth', String(depth), journal);
  if (parentId === undefined) removeElementAttribute(element, 'data-nodebraid-parent-id', journal);
  else setElementAttribute(element, 'data-nodebraid-parent-id', parentId, journal);
}

/** @internal */
export function assertMountedNodesInExpectedLayers(
  nodeElements: ReadonlyMap<NodeId, SVGElement>,
  removedNodeIds: ReadonlySet<NodeId>,
  previousHierarchy: NodeHierarchy,
  containersLayer: SVGGElement,
  nodesLayer: SVGGElement,
): void {
  for (const id of nodeElements.keys()) {
    if (removedNodeIds.has(id)) continue;
    const expectedLayer = getNodeLayer(previousHierarchy, id, containersLayer, nodesLayer);
    if (!lookupLiveEntityElement(nodeElements, expectedLayer, id)) {
      throwBaselineEntityConflict('node', id, 'present', 'missing');
    }
  }
}

/** @internal */
export function reconcileMountedNodeLayers(input: {
  readonly projection: SVGGElement;
  readonly containersLayer: SVGGElement;
  readonly edgesLayer: SVGGElement;
  readonly nodesLayer: SVGGElement;
  readonly existingElements: ReadonlyMap<NodeId, SVGElement>;
  readonly removedNodeIds: ReadonlySet<NodeId>;
  readonly addedNodes: ReadonlyMap<NodeId, SVGElement>;
  readonly getAfterNode: (id: NodeId) => CanvasNode | undefined;
  readonly nextHierarchy: NodeHierarchy;
  readonly journal: DomMutationJournal;
}): void {
  const {
    projection,
    containersLayer,
    edgesLayer,
    nodesLayer,
    existingElements,
    removedNodeIds,
    addedNodes,
    getAfterNode,
    nextHierarchy,
    journal,
  } = input;

  const containerIds: NodeId[] = [];
  const leafIds: NodeId[] = [];
  const mountedById = new Map<NodeId, SVGElement>();

  for (const [id, element] of existingElements) {
    if (removedNodeIds.has(id)) continue;
    const node = getAfterNode(id);
    if (!node) continue;
    updateNodeHierarchyAttributes(element, node.parentId, getNodeDepth(nextHierarchy, id), journal);
    mountedById.set(id, element);
    if (isContainerNode(nextHierarchy, id)) containerIds.push(id);
    else leafIds.push(id);
  }
  for (const [id, element] of addedNodes) {
    mountedById.set(id, element);
    if (isContainerNode(nextHierarchy, id)) containerIds.push(id);
    else leafIds.push(id);
  }

  containerIds.sort((left, right) => compareNodeRenderOrder(left, right, nextHierarchy));
  leafIds.sort((left, right) => compareNodeRenderOrder(left, right, nextHierarchy));
  const nextContainers = containerIds.map((id) => mountedById.get(id)!);
  const nextLeaves = leafIds.map((id) => mountedById.get(id)!);

  const containersNeedUpdate = !elementsAlreadyInOrder(Array.from(containersLayer.children), nextContainers);
  const leavesNeedUpdate = !elementsAlreadyInOrder(Array.from(nodesLayer.children), nextLeaves);
  if (containersNeedUpdate) journal.captureLayer(containersLayer);
  if (leavesNeedUpdate) journal.captureLayer(nodesLayer);
  syncContainersLayerMount(projection, containersLayer, edgesLayer, nextHierarchy.hasNesting, journal);
  if (containersNeedUpdate) containersLayer.replaceChildren(...nextContainers);
  if (leavesNeedUpdate) nodesLayer.replaceChildren(...nextLeaves);
}

/** @internal */
export function updateNodePosition(
  element: SVGElement,
  position: CanvasNode['position'],
  journal?: DomMutationJournal,
): void {
  if (element.localName === 'g') {
    setElementAttribute(element, 'transform', `translate(${position.x} ${position.y})`, journal);
  } else {
    setElementAttribute(element, 'x', String(position.x), journal);
    setElementAttribute(element, 'y', String(position.y), journal);
  }
}

/** @internal */
export function createEdgeElement(
  document: Document,
  edge: CanvasEdge,
  nodesById: ReadonlyMap<NodeId, CanvasNode> | ((id: NodeId) => CanvasNode | undefined),
  ports: PortSnapshot,
  portsByNode: PortsByNode,
  errorCode: EdgeGeometryErrorCode = 'INVALID_DOCUMENT_UPDATE',
): SVGLineElement | SVGPathElement {
  if (isDefaultRoutedEdge(edge)) {
    const route = createDefaultEdgeRoute(edge, nodesById, ports, portsByNode, errorCode);
    const element = createSvgElement(document, 'path');
    element.setAttribute('class', 'nodebraid-renderer-svg__edge');
    element.setAttribute('data-nodebraid-edge-id', edge.id);
    element.setAttribute('data-nodebraid-edge-path', route.strategy);
    element.setAttribute('d', formatEdgeRouteSvgPath(route.segments));
    element.setAttribute('fill', 'none');
    return element;
  }
  const source = resolveEdgeEndpointPoint(nodesById, ports, edge.source, 'source', edge.id, false, portsByNode);
  const target = resolveEdgeEndpointPoint(nodesById, ports, edge.target, 'target', edge.id, false, portsByNode);
  const element = createSvgElement(document, 'line');
  element.setAttribute('class', 'nodebraid-renderer-svg__edge');
  element.setAttribute('data-nodebraid-edge-id', edge.id);
  element.setAttribute('x1', String(source.x));
  element.setAttribute('y1', String(source.y));
  element.setAttribute('x2', String(target.x));
  element.setAttribute('y2', String(target.y));
  return element;
}

function toNodeBounds(node: CanvasNode | undefined): EdgeRouteBounds | undefined {
  if (!node?.size) return undefined;
  return { x: node.position.x, y: node.position.y, width: node.size.width, height: node.size.height };
}

/** @internal */
export function translateEdgeForDrag(
  edge: CanvasEdge,
  candidates: ReadonlyMap<NodeId, Readonly<{ basePosition: Point; position: Point }>>,
): CanvasEdge {
  if (edge.waypoints === undefined || edge.waypoints.length === 0) return edge;
  const sourceMove = candidates.get(edge.source.nodeId);
  const targetMove = candidates.get(edge.target.nodeId);
  if (!sourceMove || !targetMove) return edge;
  const sourceDx = sourceMove.position.x - sourceMove.basePosition.x;
  const sourceDy = sourceMove.position.y - sourceMove.basePosition.y;
  const targetDx = targetMove.position.x - targetMove.basePosition.x;
  const targetDy = targetMove.position.y - targetMove.basePosition.y;
  const dx = sourceDx === targetDx ? sourceDx : sourceDx / 2 + targetDx / 2;
  const dy = sourceDy === targetDy ? sourceDy : sourceDy / 2 + targetDy / 2;
  if (dx === 0 && dy === 0) return edge;
  return {
    ...edge,
    waypoints: edge.waypoints.map((point) => ({ x: point.x + dx, y: point.y + dy })),
  };
}

/** @internal */
export function createSvgElement<Name extends keyof SVGElementTagNameMap>(
  document: Document,
  name: Name,
): SVGElementTagNameMap[Name] {
  return document.createElementNS(SVG_NAMESPACE, name);
}

/** @internal */
export function setSelected(element: SVGElement, selected: boolean, journal?: DomMutationJournal): void {
  if (selected) setElementAttribute(element, 'data-nodebraid-selected', 'true', journal);
  else removeElementAttribute(element, 'data-nodebraid-selected', journal);
}

function requireMapValue<Key, Value>(map: Readonly<{ get(key: Key): Value | undefined }>, key: Key): Value {
  const value = map.get(key);
  if (!value) throw new Error('Validated SVG Projection value is missing.');
  return value;
}

function copyGeometryAttributes(
  source: SVGElement,
  target: SVGElement,
  attributes: readonly string[],
  journal?: DomMutationJournal,
): void {
  for (const attribute of attributes) {
    const value = source.getAttribute(attribute);
    if (value === null) removeElementAttribute(target, attribute, journal);
    else setElementAttribute(target, attribute, value, journal);
  }
}

/** @internal */
export function throwBaselineEntityConflict(
  entity: 'node' | 'edge',
  id: string,
  expectedState: 'missing' | 'present',
  actualState: 'missing' | 'present',
): never {
  throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'SVG Renderer Baseline entity state does not match the Commit.', {
    entity,
    id,
    expectedState,
    actualState,
  });
}

/** @internal */
export class DomMutationJournal {
  readonly #capturedLayers = new Map<SVGGElement, readonly Element[]>();
  readonly #undos: (() => void)[] = [];

  captureLayer(layer: SVGGElement): void {
    if (!this.#capturedLayers.has(layer)) {
      this.#capturedLayers.set(layer, [...layer.children]);
    }
  }

  setAttribute(element: SVGElement, name: string, value: string): void {
    const previous = element.getAttribute(name);
    if (previous === value) return;
    this.#undos.push(() => {
      if (previous === null) element.removeAttribute(name);
      else element.setAttribute(name, previous);
    });
    element.setAttribute(name, value);
  }

  removeAttribute(element: SVGElement, name: string): void {
    const previous = element.getAttribute(name);
    if (previous === null) return;
    this.#undos.push(() => element.setAttribute(name, previous));
    element.removeAttribute(name);
  }

  replaceChildren(element: SVGElement, children: readonly Node[]): void {
    const previous = [...element.childNodes];
    this.#undos.push(() => element.replaceChildren(...previous));
    element.replaceChildren(...children);
  }

  rollback(): readonly unknown[] {
    const errors: unknown[] = [];
    for (const undo of [...this.#undos].reverse()) {
      try {
        undo();
      } catch (error) {
        errors.push(error);
      }
    }
    for (const [layer, children] of this.#capturedLayers) {
      try {
        layer.replaceChildren(...children);
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }
}

/** @internal */
export class ProjectionRollbackError extends AggregateError {
  constructor(errors: readonly unknown[]) {
    super(errors, 'SVG Renderer Projection update and DOM rollback both failed.');
  }
}

/** @internal */
export function setElementAttribute(
  element: SVGElement,
  name: string,
  value: string,
  journal?: DomMutationJournal,
): void {
  if (journal) journal.setAttribute(element, name, value);
  else element.setAttribute(name, value);
}

function removeElementAttribute(element: SVGElement, name: string, journal?: DomMutationJournal): void {
  if (journal) journal.removeAttribute(element, name);
  else element.removeAttribute(name);
}

function canvasSnapshotsEqual(left: CanvasSnapshot | undefined, right: CanvasSnapshot): boolean {
  if (!left || left.revision !== right.revision) return false;
  if (left.nodes.length !== right.nodes.length || left.edges.length !== right.edges.length) return false;
  return (
    left.nodes.every((node, index) => canvasNodesEqual(node, right.nodes[index])) &&
    left.edges.every((edge, index) => canvasEdgesEqual(edge, right.edges[index]))
  );
}

function canvasNodesEqual(left: CanvasNode, right: CanvasNode | undefined): boolean {
  return (
    right !== undefined &&
    left.id === right.id &&
    left.type === right.type &&
    Object.is(left.position.x, right.position.x) &&
    Object.is(left.position.y, right.position.y) &&
    (left.size === undefined) === (right.size === undefined) &&
    (left.size === undefined ||
      (Object.is(left.size.width, right.size!.width) && Object.is(left.size.height, right.size!.height))) &&
    left.parentId === right.parentId &&
    Object.is(left.data, right.data)
  );
}

function canvasEdgesEqual(left: CanvasEdge, right: CanvasEdge | undefined): boolean {
  return (
    right !== undefined &&
    left.id === right.id &&
    left.type === right.type &&
    left.source.nodeId === right.source.nodeId &&
    left.source.portId === right.source.portId &&
    left.target.nodeId === right.target.nodeId &&
    left.target.portId === right.target.portId &&
    edgeWaypointsEqual(left.waypoints, right.waypoints) &&
    Object.is(left.data, right.data)
  );
}

function edgeWaypointsEqual(left: CanvasEdge['waypoints'], right: CanvasEdge['waypoints']): boolean {
  if (left === right) return true;
  if (left === undefined || right === undefined || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (!Object.is(left[index]!.x, right[index]!.x) || !Object.is(left[index]!.y, right[index]!.y)) return false;
  }
  return true;
}

function validateChangeSetConsistency(commit: CapturedCanvasCommit): void {
  const expected = collectGraphChanges(commit.before, commit.after);
  const actual = commit.changeSet.changes;
  if (expected.length === 0 && actual.length === 0) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Renderer Canvas Commit must contain a Change.', {
      issue: 'INVALID_DOCUMENT_COMMIT',
    });
  }
  if (
    expected.length === actual.length &&
    expected.every((change, index) => graphChangesEqual(change, actual[index]))
  ) {
    return;
  }
  throw new RendererError(
    'INVALID_DOCUMENT_UPDATE',
    'SVG Renderer Change Set does not match its before and after Views.',
    {
      issue: 'CHANGE_SET_MISMATCH',
      beforeRevision: commit.changeSet.beforeRevision,
      revision: commit.changeSet.revision,
    },
  );
}

function collectGraphChanges(before: CanvasSnapshot, after: CanvasSnapshot): GraphChange[] {
  const changes: GraphChange[] = [];
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  for (const id of [...new Set([...beforeNodes.keys(), ...afterNodes.keys()])].sort()) {
    const previous = beforeNodes.get(id) ?? null;
    const next = afterNodes.get(id) ?? null;
    if (previous === null && next !== null) changes.push({ entity: 'node', id, before: null, after: next });
    else if (previous !== null && next === null) changes.push({ entity: 'node', id, before: previous, after: null });
    else if (previous !== null && next !== null && !canvasNodesEqual(previous, next)) {
      changes.push({ entity: 'node', id, before: previous, after: next });
    }
  }
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, edge]));
  for (const id of [...new Set([...beforeEdges.keys(), ...afterEdges.keys()])].sort()) {
    const previous = beforeEdges.get(id) ?? null;
    const next = afterEdges.get(id) ?? null;
    if (previous === null && next !== null) changes.push({ entity: 'edge', id, before: null, after: next });
    else if (previous !== null && next === null) changes.push({ entity: 'edge', id, before: previous, after: null });
    else if (previous !== null && next !== null && !canvasEdgesEqual(previous, next)) {
      changes.push({ entity: 'edge', id, before: previous, after: next });
    }
  }
  return changes;
}

function graphChangesEqual(left: GraphChange, right: GraphChange | undefined): boolean {
  if (!right || left.entity !== right.entity || left.id !== right.id) return false;
  if (left.entity === 'node' && right.entity === 'node') {
    return optionalNodeEqual(left.before, right.before) && optionalNodeEqual(left.after, right.after);
  }
  if (left.entity === 'edge' && right.entity === 'edge') {
    return optionalEdgeEqual(left.before, right.before) && optionalEdgeEqual(left.after, right.after);
  }
  return false;
}

function optionalNodeEqual(left: CanvasNode | null, right: CanvasNode | null): boolean {
  return (left === null && right === null) || (left !== null && right !== null && canvasNodesEqual(left, right));
}

function optionalEdgeEqual(left: CanvasEdge | null, right: CanvasEdge | null): boolean {
  return (left === null && right === null) || (left !== null && right !== null && canvasEdgesEqual(left, right));
}
