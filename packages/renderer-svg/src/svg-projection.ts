import { formatEdgeRouteSvgPath, type EdgeRouteBounds, type EdgeRouteObstacle } from '@nodebraid/edge-routing';
import type {
  BoxSelectionInteractionProjection,
  ConnectionPreviewInteractionProjection,
  EdgeReconnectionInteractionProjection,
  InteractionProjection,
  NodeDragInteractionProjection,
  TransientPathOverlayProjection,
} from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, GraphChange, NodeId, Point } from '@nodebraid/kernel';
import { RendererError } from '@nodebraid/renderer-api';
import type { PortSnapshot } from '@nodebraid/port-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import { validateSessionSnapshot, type CapturedCanvasCommit } from './renderer-state';
import { getNodePortGeometries, resolveConnectionAnchorPoint, resolveEdgeEndpointPoint } from './port-geometry';
import type { NodeContentBuilder } from './node-content';
import {
  createDefaultEdgeRoute,
  createEdgeGeometry,
  isDefaultRoutedEdge,
  resolveEdgeEndpointHandles,
  type EdgeGeometries,
  type EdgeGeometryErrorCode,
} from './edge-geometry';
import { appendEdgeVisuals, createRoutedEdgeElement } from './edge-projection';
import type { SvgEdgePath } from './contracts';

const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/** @internal */
export function renderReset(
  snapshot: CanvasSnapshot,
  document: Document,
  edgesLayer: SVGGElement,
  nodesLayer: SVGGElement,
  interactionLayer: SVGGElement,
  ports: PortSnapshot,
  nodeContent?: NodeContentBuilder,
  edgeGeometries?: EdgeGeometries,
  completeProjection?: (journal: DomMutationJournal) => void,
): void {
  const nodes = snapshot.nodes.map((node) => createNodeElement(document, node, nodeContent));
  const nodesById = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const edges = snapshot.edges.map((edge) =>
    edgeGeometries
      ? createRoutedEdgeElement(document, edge.id, requireMapValue(edgeGeometries, edge.id))
      : createEdgeElement(document, edge, nodesById, ports),
  );
  const targets = snapshot.nodes.flatMap((node) => createConnectionTargetElements(document, node, ports));
  const journal = new DomMutationJournal(edgesLayer, nodesLayer, interactionLayer);
  try {
    edgesLayer.replaceChildren(...edges);
    nodesLayer.replaceChildren(...nodes);
    interactionLayer.replaceChildren(...targets);
    completeProjection?.(journal);
  } catch (error) {
    const rollbackErrors = journal.rollback();
    if (rollbackErrors.length > 0) {
      throw new ProjectionRollbackError([error, ...rollbackErrors]);
    }
    throw error;
  }
}

/** @internal */
export function validateCommitPreflight(
  commit: CapturedCanvasCommit,
  baselineSnapshot: CanvasSnapshot | undefined,
  acceptedSession: SessionSnapshot | undefined,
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
  if (acceptedSession) validateSessionSnapshot(acceptedSession, commit.after);
}

/** @internal */
export function applyCommit(
  commit: CapturedCanvasCommit,
  baselineSnapshot: CanvasSnapshot | undefined,
  document: Document,
  edgesLayer: SVGGElement,
  nodesLayer: SVGGElement,
  interactionLayer: SVGGElement,
  ports: PortSnapshot,
  nodeContent: NodeContentBuilder | undefined,
  edgeGeometries: EdgeGeometries | undefined,
  completeProjection?: (journal: DomMutationJournal) => void,
): void {
  const afterNodesById = new Map(commit.after.nodes.map((node) => [node.id, node]));
  const beforeNodesById = new Map(baselineSnapshot?.nodes.map((node) => [node.id, node]));
  const validatedNodes = new Map(
    commit.after.nodes.map(
      (node) => [node.id, createNodeElement(document, node, nodeContent, beforeNodesById.get(node.id))] as const,
    ),
  );
  const validatedEdges = new Map(
    commit.after.edges.map(
      (edge) =>
        [
          edge.id,
          edgeGeometries
            ? createRoutedEdgeElement(document, edge.id, requireMapValue(edgeGeometries, edge.id))
            : createEdgeElement(document, edge, afterNodesById, ports),
        ] as const,
    ),
  );
  const journal = new DomMutationJournal(edgesLayer, nodesLayer, interactionLayer);
  try {
    for (const change of commit.changeSet.changes) {
      if (change.entity === 'node') applyNodeChange(change, validatedNodes, nodesLayer, journal);
      else applyEdgeChange(change, validatedEdges, edgesLayer);
    }
    for (const edge of commit.after.edges) {
      const existing = requireEntityElement(edgesLayer, 'data-nodebraid-edge-id', edge.id);
      const validated = requireMapValue(validatedEdges, edge.id);
      if (existing === validated) continue;
      copyEdgeProjection(validated, existing, journal);
    }
    nodesLayer.append(
      ...commit.after.nodes.map((node) => requireEntityElement(nodesLayer, 'data-nodebraid-node-id', node.id)),
    );
    edgesLayer.append(
      ...commit.after.edges.map((edge) => requireEntityElement(edgesLayer, 'data-nodebraid-edge-id', edge.id)),
    );
    syncConnectionTargets(commit.after.nodes, document, interactionLayer, ports, journal);
    completeProjection?.(journal);
  } catch (error) {
    const rollbackErrors = journal.rollback();
    if (rollbackErrors.length > 0) {
      throw new ProjectionRollbackError([error, ...rollbackErrors]);
    }
    throw error;
  }
}

/** @internal */
export function syncConnectionTargets(
  nodes: readonly CanvasNode[],
  document: Document,
  interactionLayer: SVGGElement,
  ports: PortSnapshot,
  journal: DomMutationJournal,
): void {
  const ordered: SVGCircleElement[] = [];
  const existingTargets = Array.from(
    interactionLayer.querySelectorAll<SVGCircleElement>(
      '[data-nodebraid-connection-anchor-node-id], [data-nodebraid-port-node-id]',
    ),
  );
  const existingTargetsByKey = new Map(existingTargets.map((element) => [connectionTargetKey(element), element]));
  for (const node of nodes) {
    for (const candidate of createConnectionTargetElements(document, node, ports)) {
      const key = connectionTargetKey(candidate);
      const existing = existingTargetsByKey.get(key);
      if (existing) {
        copyGeometryAttributes(candidate, existing, ['cx', 'cy'], journal);
        ordered.push(existing);
        existingTargetsByKey.delete(key);
      } else {
        ordered.push(candidate);
      }
    }
  }
  for (const element of existingTargetsByKey.values()) element.remove();
  interactionLayer.append(
    ...ordered,
    ...interactionLayer.querySelectorAll(
      '[data-nodebraid-edge-endpoint-edge-id], [data-nodebraid-connection-preview], [data-nodebraid-box-selection], [data-nodebraid-transient-overlay]',
    ),
  );
}

/** @internal */
export function showsEdgeEndpoints(interaction: InteractionProjection | null): boolean {
  return interaction === null || interaction.type === 'viewport-pan' || interaction.type === 'node-drag';
}

/** @internal */
export function syncEdgeEndpoints(
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  session: SessionSnapshot,
  interaction: InteractionProjection | null,
  document: Document,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
  edgeGeometries?: EdgeGeometries,
): void {
  const showHandles = showsEdgeEndpoints(interaction);
  const existing = Array.from(
    interactionLayer.querySelectorAll<SVGCircleElement>('[data-nodebraid-edge-endpoint-edge-id]'),
  );
  if (!showHandles || session.selection.edgeIds.length === 0) {
    for (const element of existing) element.remove();
    return;
  }
  const existingByKey = new Map(existing.map((element) => [edgeEndpointKey(element), element]));
  const selectedEdges = new Set<string>(session.selection.edgeIds);
  const nodesById = edgeGeometries ? undefined : new Map(snapshot.nodes.map((node) => [node.id, node]));
  const ordered: SVGCircleElement[] = [];
  for (const edge of snapshot.edges) {
    if (!selectedEdges.has(edge.id)) continue;
    const handles = resolveEdgeEndpointHandles(edge, nodesById ?? new Map(), ports, edgeGeometries);
    for (const endpoint of ['source', 'target'] as const) {
      const point = endpoint === 'source' ? handles.source : handles.target;
      const key = JSON.stringify([edge.id, endpoint]);
      const reused = existingByKey.get(key);
      if (reused) {
        setElementAttribute(reused, 'cx', String(point.x), journal);
        setElementAttribute(reused, 'cy', String(point.y), journal);
        ordered.push(reused);
        existingByKey.delete(key);
      } else {
        const element = createSvgElement(document, 'circle');
        element.setAttribute('class', 'nodebraid-renderer-svg__edge-endpoint');
        element.setAttribute('data-nodebraid-edge-endpoint-edge-id', edge.id);
        element.setAttribute('data-nodebraid-edge-endpoint', endpoint);
        element.setAttribute('cx', String(point.x));
        element.setAttribute('cy', String(point.y));
        ordered.push(element);
      }
    }
  }
  for (const element of existingByKey.values()) element.remove();
  interactionLayer.append(
    ...ordered,
    ...interactionLayer.querySelectorAll(
      '[data-nodebraid-connection-preview], [data-nodebraid-box-selection], [data-nodebraid-transient-overlay]',
    ),
  );
}

function edgeEndpointKey(element: SVGElement): string {
  return JSON.stringify([
    element.getAttribute('data-nodebraid-edge-endpoint-edge-id'),
    element.getAttribute('data-nodebraid-edge-endpoint'),
  ]);
}

/** @internal */
export function setReconnectingEdge(
  edgesLayer: SVGGElement,
  edgeId: EdgeId | null,
  journal?: DomMutationJournal,
): void {
  for (const edge of edgesLayer.children) {
    const matches = edgeId !== null && edge.getAttribute('data-nodebraid-edge-id') === edgeId;
    if (matches) setElementAttribute(edge as SVGElement, 'data-nodebraid-reconnecting', 'true', journal);
    else removeElementAttribute(edge as SVGElement, 'data-nodebraid-reconnecting', journal);
  }
}

function createConnectionTargetElements(
  document: Document,
  node: CanvasNode,
  ports: PortSnapshot,
): readonly SVGCircleElement[] {
  const size = node.size;
  if (!size || size.width <= 0 || size.height <= 0) return [];
  const portGeometries = getNodePortGeometries(node, ports);
  if (portGeometries.length > 0) {
    return portGeometries.map((geometry) => {
      const element = createSvgElement(document, 'circle');
      element.setAttribute('class', 'nodebraid-renderer-svg__port');
      element.setAttribute('data-nodebraid-port-node-id', node.id);
      element.setAttribute('data-nodebraid-port-id', geometry.portId);
      element.setAttribute('data-nodebraid-port-role', geometry.role);
      element.setAttribute('cx', String(geometry.worldPoint.x));
      element.setAttribute('cy', String(geometry.worldPoint.y));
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

/** @internal */
export function applyConnectionPreview(
  preview: ConnectionPreviewInteractionProjection,
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
  path?: SvgEdgePath,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): void {
  const source = resolveConnectionAnchorPoint(snapshot, ports, preview.source);
  const previewTarget = preview.target;
  const endpoint =
    previewTarget.type === 'none'
      ? preview.pointerWorldPoint
      : resolveConnectionAnchorPoint(snapshot, ports, previewTarget.anchor);
  const sourceNode = snapshot.nodes.find((node) => node.id === preview.source.nodeId)!;
  const targetNode =
    previewTarget.type === 'none' ? undefined : snapshot.nodes.find((node) => node.id === previewTarget.anchor.nodeId);
  renderConnectionPreviewElement(
    source,
    endpoint,
    snapshot,
    sourceNode,
    targetNode,
    previewTarget.type,
    interactionLayer,
    journal,
    path,
    errorCode,
  );
}

/** @internal */
export function applyEdgeReconnectionPreview(
  preview: EdgeReconnectionInteractionProjection,
  snapshot: CanvasSnapshot,
  ports: PortSnapshot,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
  path?: SvgEdgePath,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): void {
  const fixedPoint = resolveConnectionAnchorPoint(snapshot, ports, preview.fixedAnchor);
  const previewTarget = preview.target;
  const movingPoint =
    previewTarget.type === 'none'
      ? preview.pointerWorldPoint
      : resolveConnectionAnchorPoint(snapshot, ports, previewTarget.anchor);
  const source = preview.endpoint === 'target' ? fixedPoint : movingPoint;
  const target = preview.endpoint === 'target' ? movingPoint : fixedPoint;
  const fixedNode = snapshot.nodes.find((node) => node.id === preview.fixedAnchor.nodeId)!;
  const movingNode =
    previewTarget.type === 'none' ? undefined : snapshot.nodes.find((node) => node.id === previewTarget.anchor.nodeId);
  const sourceNode = preview.endpoint === 'target' ? fixedNode : movingNode;
  const targetNode = preview.endpoint === 'target' ? movingNode : fixedNode;
  renderConnectionPreviewElement(
    source,
    target,
    snapshot,
    sourceNode,
    targetNode,
    previewTarget.type,
    interactionLayer,
    journal,
    path,
    errorCode,
  );
}

function renderConnectionPreviewElement(
  source: Point,
  endpoint: Point,
  snapshot: CanvasSnapshot,
  sourceNode: CanvasNode | undefined,
  targetNode: CanvasNode | undefined,
  targetState: 'none' | 'valid' | 'invalid',
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
  path?: SvgEdgePath,
  errorCode: EdgeGeometryErrorCode = 'INVALID_INTERACTION_PROJECTION',
): void {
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
    let element = interactionLayer.querySelector<SVGGElement>('[data-nodebraid-connection-preview]');
    if (!element) {
      element = candidate;
      element.setAttribute('class', 'nodebraid-renderer-svg__connection-preview');
      element.setAttribute('data-nodebraid-connection-preview', '');
      interactionLayer.append(element);
    } else {
      journal.replaceChildren(element, [...candidate.childNodes]);
    }
    setElementAttribute(element, 'data-nodebraid-connection-target', targetState, journal);
    return;
  }
  let element = interactionLayer.querySelector<SVGLineElement>('[data-nodebraid-connection-preview]');
  if (!element) {
    element = createSvgElement(interactionLayer.ownerDocument, 'line');
    element.setAttribute('class', 'nodebraid-renderer-svg__connection-preview');
    element.setAttribute('data-nodebraid-connection-preview', '');
    interactionLayer.append(element);
  }
  setElementAttribute(element, 'x1', String(source.x), journal);
  setElementAttribute(element, 'y1', String(source.y), journal);
  setElementAttribute(element, 'x2', String(endpoint.x), journal);
  setElementAttribute(element, 'y2', String(endpoint.y), journal);
  setElementAttribute(element, 'data-nodebraid-connection-target', targetState, journal);
}

/** @internal */
export function clearConnectionPreview(interactionLayer: SVGGElement): void {
  interactionLayer.querySelector('[data-nodebraid-connection-preview]')?.remove();
}

/** @internal */
export function applyBoxSelection(
  projection: BoxSelectionInteractionProjection,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
): void {
  let element = interactionLayer.querySelector<SVGRectElement>('[data-nodebraid-box-selection]');
  if (!element) {
    element = createSvgElement(interactionLayer.ownerDocument, 'rect');
    element.setAttribute('class', 'nodebraid-renderer-svg__box-selection');
    element.setAttribute('data-nodebraid-box-selection', '');
    interactionLayer.append(element);
  }
  setElementAttribute(element, 'x', String(projection.rect.x), journal);
  setElementAttribute(element, 'y', String(projection.rect.y), journal);
  setElementAttribute(element, 'width', String(projection.rect.width), journal);
  setElementAttribute(element, 'height', String(projection.rect.height), journal);
}

/** @internal */
export function clearBoxSelection(interactionLayer: SVGGElement): void {
  interactionLayer.querySelector('[data-nodebraid-box-selection]')?.remove();
}

/** @internal */
export function applyTransientOverlay(
  projection: TransientPathOverlayProjection,
  interactionLayer: SVGGElement,
  journal: DomMutationJournal,
): void {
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
  let container = interactionLayer.querySelector<SVGGElement>('[data-nodebraid-transient-overlay]');
  if (!container) {
    container = createSvgElement(document, 'g');
    container.setAttribute('class', 'nodebraid-renderer-svg__transient-overlay');
    container.setAttribute('data-nodebraid-transient-overlay', '');
    container.setAttribute('pointer-events', 'none');
    container.replaceChildren(...pathElements);
    interactionLayer.append(container);
    return;
  }
  journal.replaceChildren(container, pathElements);
}

/** @internal */
export function clearTransientOverlay(interactionLayer: SVGGElement): void {
  interactionLayer.querySelector('[data-nodebraid-transient-overlay]')?.remove();
}

function formatTransientOverlayPath(points: readonly Point[], closed: boolean): string {
  if (points.length === 0) return '';
  const [first, ...rest] = points;
  const segments = [`M ${first!.x} ${first!.y}`];
  for (const point of rest) segments.push(`L ${point.x} ${point.y}`);
  if (closed) segments.push('Z');
  return segments.join(' ');
}

/** @internal */
export function applyNodeDragProjection(
  projection: NodeDragInteractionProjection,
  baselineSnapshot: CanvasSnapshot,
  edgesLayer: SVGGElement,
  nodesLayer: SVGGElement,
  ports: PortSnapshot,
  suppliedJournal?: DomMutationJournal,
  skipEdges = false,
): void {
  const journal = suppliedJournal ?? new DomMutationJournal(edgesLayer, nodesLayer);
  try {
    const candidates = new Map(projection.nodes.map((candidate) => [candidate.nodeId, candidate]));
    const effectiveNodes = new Map(
      baselineSnapshot.nodes.map((node) => {
        const candidate = candidates.get(node.id);
        return [node.id, candidate ? { ...node, position: candidate.position } : node] as const;
      }),
    );
    for (const candidate of projection.nodes) {
      const element = requireEntityElement(nodesLayer, 'data-nodebraid-node-id', candidate.nodeId);
      updateNodePosition(element, candidate.position, journal);
    }
    for (const edge of baselineSnapshot.edges) {
      if (skipEdges) break;
      if (!candidates.has(edge.source.nodeId) && !candidates.has(edge.target.nodeId)) continue;
      const effectiveEdge = translateEdgeForDrag(edge, candidates);
      const existing = requireEntityElement(edgesLayer, 'data-nodebraid-edge-id', edge.id);
      const validated = createEdgeElement(edgesLayer.ownerDocument, effectiveEdge, effectiveNodes, ports);
      copyEdgeProjection(validated, existing, journal);
    }
  } catch (error) {
    if (suppliedJournal) throw error;
    const rollbackErrors = journal.rollback();
    if (rollbackErrors.length > 0) throw new ProjectionRollbackError([error, ...rollbackErrors]);
    throw error;
  }
}

function applyNodeChange(
  change: Extract<GraphChange, { readonly entity: 'node' }>,
  validatedNodes: ReadonlyMap<NodeId, SVGElement>,
  nodesLayer: SVGGElement,
  journal: DomMutationJournal,
): void {
  const existing = findEntityElement<SVGElement>(nodesLayer, 'data-nodebraid-node-id', change.id);
  if (change.before === null && change.after !== null) {
    if (existing) throwBaselineEntityConflict('node', change.id, 'missing', 'present');
    nodesLayer.append(requireMapValue(validatedNodes, change.id));
    return;
  }
  if (change.before !== null && change.after === null) {
    if (!existing) throwBaselineEntityConflict('node', change.id, 'present', 'missing');
    existing.remove();
    return;
  }
  if (!existing || change.after === null) throwBaselineEntityConflict('node', change.id, 'present', 'missing');
  updateNodeElement(existing, change.after, journal);
  const validated = requireMapValue(validatedNodes, change.id);
  if (existing.localName === 'g' && validated.firstChild) {
    journal.replaceChildren(existing, [...validated.childNodes]);
  }
}

function applyEdgeChange(
  change: Extract<GraphChange, { readonly entity: 'edge' }>,
  validatedEdges: ReadonlyMap<string, SVGElement>,
  edgesLayer: SVGGElement,
): void {
  const existing = findEntityElement<SVGElement>(edgesLayer, 'data-nodebraid-edge-id', change.id);
  if (change.before === null && change.after !== null) {
    if (existing) throwBaselineEntityConflict('edge', change.id, 'missing', 'present');
    edgesLayer.append(requireMapValue(validatedEdges, change.id));
    return;
  }
  if (change.before !== null && change.after === null) {
    if (!existing) throwBaselineEntityConflict('edge', change.id, 'present', 'missing');
    existing.remove();
    return;
  }
  if (!existing || change.after === null) throwBaselineEntityConflict('edge', change.id, 'present', 'missing');
}

function copyEdgeProjection(source: SVGElement, target: SVGElement, journal: DomMutationJournal): void {
  if (source.localName !== target.localName) {
    for (const attr of ['data-nodebraid-selected', 'data-nodebraid-reconnecting'] as const) {
      const value = target.getAttribute(attr);
      if (value !== null) source.setAttribute(attr, value);
    }
    target.replaceWith(source);
    return;
  }
  if (source.localName === 'g') journal.replaceChildren(target, [...source.childNodes]);
  else if (source.localName === 'path')
    copyGeometryAttributes(source, target, ['d', 'data-nodebraid-edge-path'], journal);
  else copyGeometryAttributes(source, target, ['x1', 'y1', 'x2', 'y2'], journal);
}

function createNodeElement(
  document: Document,
  node: CanvasNode,
  nodeContent?: NodeContentBuilder,
  previous?: CanvasNode,
): SVGElement {
  if (!node.size) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Node projection requires an explicit Size.', {
      issue: 'MISSING_NODE_SIZE',
      nodeId: node.id,
    });
  }
  const element = nodeContent ? createSvgElement(document, 'g') : createSvgElement(document, 'rect');
  element.setAttribute('class', 'nodebraid-renderer-svg__node');
  element.setAttribute('data-nodebraid-node-id', node.id);
  updateNodeElement(element, node);
  if (
    nodeContent &&
    (!previous ||
      previous.type !== node.type ||
      previous.size?.width !== node.size.width ||
      previous.size.height !== node.size.height ||
      !Object.is(previous.data, node.data))
  ) {
    element.append(nodeContent(node, node.size, document));
  }
  return element;
}

function updateNodeElement(element: SVGElement, node: CanvasNode, journal?: DomMutationJournal): void {
  if (!node.size) {
    throw new RendererError('INVALID_DOCUMENT_UPDATE', 'SVG Node projection requires an explicit Size.', {
      issue: 'MISSING_NODE_SIZE',
      nodeId: node.id,
    });
  }
  updateNodePosition(element, node.position, journal);
  if (element.localName === 'rect') {
    setElementAttribute(element, 'width', String(node.size.width), journal);
    setElementAttribute(element, 'height', String(node.size.height), journal);
  }
}

function updateNodePosition(element: SVGElement, position: CanvasNode['position'], journal?: DomMutationJournal): void {
  if (element.localName === 'g') {
    setElementAttribute(element, 'transform', `translate(${position.x} ${position.y})`, journal);
  } else {
    setElementAttribute(element, 'x', String(position.x), journal);
    setElementAttribute(element, 'y', String(position.y), journal);
  }
}

function createEdgeElement(
  document: Document,
  edge: CanvasEdge,
  nodesById: ReadonlyMap<NodeId, CanvasNode>,
  ports: PortSnapshot,
): SVGLineElement | SVGPathElement {
  if (isDefaultRoutedEdge(edge)) {
    const route = createDefaultEdgeRoute(edge, nodesById, ports);
    const element = createSvgElement(document, 'path');
    element.setAttribute('class', 'nodebraid-renderer-svg__edge');
    element.setAttribute('data-nodebraid-edge-id', edge.id);
    element.setAttribute('data-nodebraid-edge-path', route.strategy);
    element.setAttribute('d', formatEdgeRouteSvgPath(route.segments));
    element.setAttribute('fill', 'none');
    return element;
  }
  const source = resolveEdgeEndpointPoint(nodesById, ports, edge.source, 'source', edge.id);
  const target = resolveEdgeEndpointPoint(nodesById, ports, edge.target, 'target', edge.id);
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

function findEntityElement<ElementType extends SVGElement>(
  layer: SVGGElement,
  attribute: string,
  id: string,
): ElementType | undefined {
  return Array.from(layer.children).find((element) => element.getAttribute(attribute) === id) as
    ElementType | undefined;
}

function requireEntityElement(layer: SVGGElement, attribute: string, id: string): SVGElement {
  const element = findEntityElement(layer, attribute, id);
  if (!element) throwBaselineEntityConflict(attribute.includes('node') ? 'node' : 'edge', id, 'present', 'missing');
  return element;
}

function requireMapValue<Key, Value>(map: ReadonlyMap<Key, Value>, key: Key): Value {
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

function throwBaselineEntityConflict(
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
  readonly #edgeChildren: readonly Element[];
  readonly #nodeChildren: readonly Element[];
  readonly #interactionChildren: readonly Element[] | undefined;
  readonly #undos: (() => void)[] = [];

  constructor(
    readonly edgesLayer: SVGGElement,
    readonly nodesLayer: SVGGElement,
    readonly interactionLayer?: SVGGElement,
  ) {
    this.#edgeChildren = [...edgesLayer.children];
    this.#nodeChildren = [...nodesLayer.children];
    this.#interactionChildren = interactionLayer ? [...interactionLayer.children] : undefined;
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
    const layers: ReadonlyArray<readonly [SVGGElement, readonly Element[]]> = [
      [this.edgesLayer, this.#edgeChildren],
      [this.nodesLayer, this.#nodeChildren],
      ...(this.interactionLayer && this.#interactionChildren
        ? ([[this.interactionLayer, this.#interactionChildren]] as const)
        : []),
    ];
    for (const [layer, children] of layers) {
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
    left.position.x === right.position.x &&
    left.position.y === right.position.y &&
    left.size?.width === right.size?.width &&
    left.size?.height === right.size?.height &&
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
    if (left[index]!.x !== right[index]!.x || left[index]!.y !== right[index]!.y) return false;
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

function collectGraphChanges(before: CanvasSnapshot, after: CanvasSnapshot): readonly GraphChange[] {
  const changes: GraphChange[] = [];
  const beforeNodes = new Map(before.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.nodes.map((node) => [node.id, node]));
  for (const id of sortedUnion(beforeNodes.keys(), afterNodes.keys())) {
    const beforeNode = beforeNodes.get(id) ?? null;
    const afterNode = afterNodes.get(id) ?? null;
    if (canvasNodeValuesEqual(beforeNode, afterNode)) continue;
    changes.push({ entity: 'node', id, before: beforeNode, after: afterNode });
  }
  const beforeEdges = new Map(before.edges.map((edge) => [edge.id, edge]));
  const afterEdges = new Map(after.edges.map((edge) => [edge.id, edge]));
  for (const id of sortedUnion(beforeEdges.keys(), afterEdges.keys())) {
    const beforeEdge = beforeEdges.get(id) ?? null;
    const afterEdge = afterEdges.get(id) ?? null;
    if (canvasEdgeValuesEqual(beforeEdge, afterEdge)) continue;
    changes.push({ entity: 'edge', id, before: beforeEdge, after: afterEdge });
  }
  return changes;
}

function sortedUnion<Id extends string>(left: Iterable<Id>, right: Iterable<Id>): readonly Id[] {
  return [...new Set([...left, ...right])].sort();
}

function graphChangesEqual(left: GraphChange, right: GraphChange | undefined): boolean {
  if (!right || left.entity !== right.entity || left.id !== right.id) return false;
  if (left.entity === 'node' && right.entity === 'node') {
    return canvasNodeValuesEqual(left.before, right.before) && canvasNodeValuesEqual(left.after, right.after);
  }
  if (left.entity === 'edge' && right.entity === 'edge') {
    return canvasEdgeValuesEqual(left.before, right.before) && canvasEdgeValuesEqual(left.after, right.after);
  }
  return false;
}

function canvasNodeValuesEqual(left: CanvasNode | null, right: CanvasNode | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return canvasNodesEqual(left, right);
}

function canvasEdgeValuesEqual(left: CanvasEdge | null, right: CanvasEdge | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return canvasEdgesEqual(left, right);
}
