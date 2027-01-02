import { iterateSnapshotNodes } from '@nodebraid/kernel/internal';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Size } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import {
  RendererError,
  type CanvasRenderer,
  type DecorationSnapshot,
  type InputDisposition,
  type OverlayAnchorTarget,
  type RendererCursor,
  type RendererDocumentUpdate,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type RendererProjectionSnapshot,
  type ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import type { SvgRendererConfig } from './contracts';
import {
  collectAffectedAvoidEdgeIds,
  createEdgeGeometries,
  createEdgeGeometriesForIds,
  resolveEdgePresentations,
  resolveIncrementalEdgePresentations,
  type EdgeGeometries,
  type EdgeGeometry,
  type EdgePresentations,
} from './edge-geometry';
import { applyRoutedEdgeGeometries } from './edge-projection';
import { hitTestProjection } from './hit-test';
import {
  applyDomEventPolicy,
  assertActivePointer,
  assertValidRendererCursor,
  normalizeContextMenuInput,
  normalizeDoubleClickInput,
  normalizeKeyboardInput,
  normalizePointerInput,
  normalizePointerLeaveInput,
  normalizeWheelInput,
  releaseNativePointerCapture,
} from './input-normalization';
import { acceptInteractionProjection, isInteractionCompatibleWithDocument } from './interaction-projection';
import { createNodeContentBuilder } from './node-content';
import { commitChangesHierarchy, computeNodeHierarchy } from './node-hierarchy';
import {
  buildProjectionSnapshot,
  captureOverlayAnchorTarget,
  projectionSnapshotsEqual,
  resolveOverlayGeometryValue,
  sessionSnapshotsEqual,
} from './overlay-geometry';
import { buildPortsByNode, type PortsByNode } from './port-geometry';
import {
  collectIncidentEdgeIds,
  diffPortSnapshots,
  planCommitLaneChanges,
  SvgProjectionIndex,
} from './projection-index';
import {
  acceptPortSnapshot,
  acceptRendererDocumentUpdate,
  acceptSessionSnapshot,
  validateSessionSnapshot,
  type AcceptedImmutableBaseline,
  type ReadonlyEntityLookup,
} from './renderer-state';
import {
  applyEdgeAccessibility,
  applyNodeAccessibility,
  createAccessibilityInstancePrefix,
  createRootAccessibilityHandle,
  createStatusLiveRegion,
  formatCommitAnnouncement,
  formatSelectionAnnouncement,
  selectionsEqual,
  syncActiveDescendant,
  syncEdgeAriaLabel,
  syncNodeAriaLabel,
} from './svg-accessibility';
import { normalizeInputPolicies, validateConfig } from './svg-config';
import { createBackgroundLayer, updateBackgroundLayer } from './svg-background';
import {
  acceptDecorationSnapshot,
  compileDecorationState,
  EMPTY_COMPILED_DECORATIONS,
  syncDecorationsOverlayLayer,
  syncEdgeElementDecoration,
  syncNodeElementDecoration,
  type CompiledDecorationState,
} from './svg-decorations';
import {
  applyAlignmentGuides,
  applyBoxSelection,
  applyCommit,
  applyConnectionPreview,
  applyDirtyNodeDragProjection,
  applyDropTargetHighlight,
  applyEdgeReconnectionPreview,
  applyResizePreview,
  applyTransientOverlay,
  clearAlignmentGuides,
  clearBoxSelection,
  clearConnectionPreview,
  clearDropTargetHighlight,
  clearResizePreview,
  clearTransientOverlay,
  createSvgElement,
  DomMutationJournal,
  ProjectionRollbackError,
  renderReset,
  setElementAttribute,
  setReconnectingEdge,
  setSelected,
  showsEdgeEndpoints,
  showsEdgeWaypoints,
  showsResizeHandles,
  syncEdgeEndpoints,
  syncEdgeWaypoints,
  syncResizeHandles,
  translateEdgeForDrag,
  updateDirtyDragConnectionTargets,
  validateCommitAgainstBaseline,
} from './svg-projection';
import { SvgRendererError } from './svg-renderer-error';
import {
  type AffineMatrix,
  type TargetMetrics,
  composeViewportMatrix,
  formatSvgMatrix,
  readTargetMatrix,
  readTargetMetrics,
} from './target-mapping';
import {
  applyCulledCommit,
  applyCulledDragProjection,
  computeCullingWorldBounds,
  createVisibleEdgeIdLookup,
  preflightResetSpatialEntries,
  renderCulledReset,
  syncViewportCulling,
  worldBoundsEqual,
} from './viewport-culling';

const targetReservations = new WeakSet<SVGSVGElement>();
const emptyIdSet: ReadonlySet<string> = new Set();

export function createSvgRenderer(config: Readonly<SvgRendererConfig>): CanvasRenderer {
  const {
    target,
    edgeHitTolerance,
    connectionAnchorHitTolerance,
    createNodeContent,
    edges,
    viewportCulling,
    background,
    accessibility,
  } = validateConfig(config);
  const inputPolicies = normalizeInputPolicies(config.input);
  readTargetMatrix(target, 'INVALID_TARGET');
  if (targetReservations.has(target) || target.querySelector(':scope > [data-nodebraid-renderer-svg-root]')) {
    throw new SvgRendererError('TARGET_OCCUPIED', 'SVG Renderer Target is already reserved.');
  }
  const document = target.ownerDocument;
  const window = document.defaultView;
  if (!window?.ResizeObserver) {
    throw new SvgRendererError('INVALID_TARGET', 'SVG Renderer Target environment requires ResizeObserver.');
  }

  const accessibilityPrefix = createAccessibilityInstancePrefix();
  const rootAccessibility = createRootAccessibilityHandle(target, accessibility);
  const statusLiveRegion = accessibility.announceStatus ? createStatusLiveRegion(document) : undefined;
  const hadInlineStyleAttribute = target.hasAttribute('style');
  const initialInlineCursor = target.style.getPropertyValue('cursor');
  const initialInlineCursorPriority = target.style.getPropertyPriority('cursor');
  let cursorModified = false;
  const projection = createSvgElement(document, 'g');
  projection.setAttribute('class', 'nodebraid-renderer-svg');
  projection.setAttribute('data-nodebraid-renderer-svg-root', '');
  const backgroundLayerState = background ? createBackgroundLayer(document, background) : undefined;
  const containersLayer = createSvgElement(document, 'g');
  containersLayer.setAttribute('class', 'nodebraid-renderer-svg__containers');
  const edgesLayer = createSvgElement(document, 'g');
  edgesLayer.setAttribute('class', 'nodebraid-renderer-svg__edges');
  const nodesLayer = createSvgElement(document, 'g');
  nodesLayer.setAttribute('class', 'nodebraid-renderer-svg__nodes');
  const decorationsLayer = createSvgElement(document, 'g');
  decorationsLayer.setAttribute('class', 'nodebraid-renderer-svg__decorations');
  decorationsLayer.setAttribute('data-nodebraid-decorations', '');
  decorationsLayer.setAttribute('pointer-events', 'none');
  const interactionLayer = createSvgElement(document, 'g');
  interactionLayer.setAttribute('class', 'nodebraid-renderer-svg__interaction');
  if (backgroundLayerState) projection.append(backgroundLayerState.layer);
  projection.append(edgesLayer, nodesLayer, interactionLayer);

  const projectionIndex = new SvgProjectionIndex();
  let disposed = false;
  let updatingProjection = false;
  let acceptedSession: SessionSnapshot | undefined;
  let acceptedInteraction: InteractionProjection | null = null;
  let baselineSnapshot: CanvasSnapshot | undefined;
  let acceptedImmutableBaseline: AcceptedImmutableBaseline | undefined;
  let acceptedPorts: PortSnapshot | undefined;
  let acceptedEdgePresentations: EdgePresentations | undefined;
  let acceptedEdgeGeometries: Map<EdgeId, EdgeGeometry> | undefined;
  let compiledDecorations: CompiledDecorationState = EMPTY_COMPILED_DECORATIONS;
  let projectionSnapshot: RendererProjectionSnapshot | undefined;
  let projectionOutOfSync = false;
  let observedResizeError: unknown;
  let disposePromise: Promise<void> | undefined;
  const inputListeners = new Set<{
    readonly listener: RendererInputListener;
    readonly decideDisposition?: RendererInputDispositionListener;
  }>();
  const projectionListeners = new Set<{ readonly listener: () => void }>();
  const inputQueue: Array<{
    readonly input: RendererInput;
    readonly applyDisposition?: (disposition: InputDisposition) => void;
  }> = [];
  const activePointerIds = new Set<number>();
  const capturedPointerIds = new Set<number>();
  let inputDraining = false;

  const assertActive = (): void => {
    if (disposed) throw new RendererError('RENDERER_DISPOSED', 'SVG Renderer Instance has been disposed.');
  };

  const assertNotUpdatingProjection = (): void => {
    if (updatingProjection) {
      throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'SVG Renderer does not allow reentrant projection updates.', {
        issue: 'REENTRANT_PROJECTION_UPDATE',
      });
    }
  };

  const nodeContent =
    createNodeContent === undefined
      ? undefined
      : createNodeContentBuilder((context) => {
          const element = createNodeContent(context);
          assertActive();
          return element;
        });

  const throwProjectionOutOfSync = (receivedRevision?: number): never => {
    throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'SVG Renderer requires reset after DOM rollback failure.', {
      issue: 'PROJECTION_ROLLBACK_FAILED',
      expectedRevision: baselineSnapshot?.revision ?? null,
      ...(receivedRevision === undefined ? {} : { receivedRevision }),
    });
  };

  const assertProjectionSynchronized = (): void => {
    if (projectionOutOfSync) throwProjectionOutOfSync();
  };

  const commitProjectionSnapshot = (next: RendererProjectionSnapshot): boolean => {
    if (projectionSnapshotsEqual(projectionSnapshot, next)) return false;
    projectionSnapshot = next;
    return true;
  };

  const notifyProjectionListeners = (): void => {
    const errors: unknown[] = [];
    for (const subscription of Array.from(projectionListeners)) {
      if (disposed || !projectionListeners.has(subscription)) continue;
      try {
        subscription.listener();
      } catch (error) {
        errors.push(error);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'SVG Renderer Projection listeners failed.');
  };

  const applyViewportTransform = (
    viewport: SessionSnapshot['viewport'],
    journal?: DomMutationJournal,
    acceptedTargetMetrics?: TargetMetrics,
  ): void => {
    const metrics = acceptedTargetMetrics ?? readTargetMetrics(target, 'TARGET_UNAVAILABLE');
    const matrix: AffineMatrix = composeViewportMatrix(metrics.matrix, viewport);
    setElementAttribute(projection, 'transform', formatSvgMatrix(matrix), journal);
    if (backgroundLayerState) {
      updateBackgroundLayer(backgroundLayerState, viewport, metrics.size, journal);
    }
  };

  const applyDecorationsToMountedNodes = (
    nodeElements: ReadonlyMap<NodeId, SVGElement>,
    journal: DomMutationJournal,
  ): void => {
    if (compiledDecorations.nodes.size === 0 || nodeElements.size === 0) return;
    for (const [id, element] of nodeElements) {
      const dec = compiledDecorations.nodes.get(id);
      if (dec) syncNodeElementDecoration(element, undefined, dec, journal);
    }
  };

  const applyDecorationsToMountedEdges = (
    edgeElements: ReadonlyMap<EdgeId, SVGElement>,
    journal: DomMutationJournal,
  ): void => {
    if (compiledDecorations.edges.size === 0 || edgeElements.size === 0) return;
    for (const [id, element] of edgeElements) {
      const dec = compiledDecorations.edges.get(id);
      if (dec) syncEdgeElementDecoration(element, undefined, dec, journal);
    }
  };

  const applyAccessibilityToMountedNodes = (
    nodeElements: ReadonlyMap<NodeId, SVGElement>,
    getNode: (id: NodeId) => CanvasNode | undefined,
    selectedNodeIds: ReadonlySet<NodeId>,
    journal: DomMutationJournal,
  ): void => {
    for (const [id, element] of nodeElements) {
      const node = getNode(id);
      if (node) {
        applyNodeAccessibility(
          element,
          node,
          accessibilityPrefix,
          selectedNodeIds.has(id),
          accessibility.describeNode,
          journal,
        );
      }
    }
  };

  const applyAccessibilityToMountedEdges = (
    edgeElements: ReadonlyMap<EdgeId, SVGElement>,
    getEdge: (id: EdgeId) => CanvasEdge | undefined,
    selectedEdgeIds: ReadonlySet<EdgeId>,
    journal: DomMutationJournal,
  ): void => {
    for (const [id, element] of edgeElements) {
      const edge = getEdge(id);
      if (edge) {
        applyEdgeAccessibility(
          element,
          edge,
          accessibilityPrefix,
          selectedEdgeIds.has(id),
          accessibility.describeEdge,
          journal,
        );
      }
    }
  };

  const announceLiveStatus = (message: string, journal: DomMutationJournal): void => {
    if (statusLiveRegion) journal.setTextContent(statusLiveRegion.region, message);
  };

  const syncDecorationsOverlay = (
    getEffectiveNode: (id: NodeId) => CanvasNode | undefined,
    mountedNodeIds: Readonly<{ has(id: NodeId): boolean }>,
    cullingBounds: WorldBounds | undefined,
    journal: DomMutationJournal,
  ): void => {
    if (
      compiledDecorations.badgedNodeIds.length === 0 &&
      compiledDecorations.world.length === 0 &&
      decorationsLayer.parentNode !== projection
    ) {
      return;
    }
    syncDecorationsOverlayLayer({
      document,
      projection,
      decorationsLayer,
      interactionLayer,
      compiled: compiledDecorations,
      getEffectiveNode,
      mountedNodeIds,
      cullingEnabled: viewportCulling.enabled,
      cullingBounds,
      journal,
    });
  };

  const applySelectionDelta = (
    previousNodeIds: ReadonlySet<NodeId>,
    previousEdgeIds: ReadonlySet<EdgeId>,
    nextNodeIds: readonly NodeId[] | ReadonlySet<NodeId>,
    nextEdgeIds: readonly EdgeId[] | ReadonlySet<EdgeId>,
    resolveNodeElement: (id: NodeId) => SVGElement | undefined,
    resolveEdgeElement: (id: EdgeId) => SVGElement | undefined,
    journal?: DomMutationJournal,
  ): void => {
    const nextNodes = nextNodeIds instanceof Set ? nextNodeIds : new Set<NodeId>(nextNodeIds);
    const nextEdges = nextEdgeIds instanceof Set ? nextEdgeIds : new Set<EdgeId>(nextEdgeIds);
    for (const id of previousNodeIds) {
      if (nextNodes.has(id)) continue;
      const element = resolveNodeElement(id);
      if (element) setSelected(element, false, journal);
    }
    for (const id of nextNodes) {
      if (previousNodeIds.has(id)) continue;
      const element = resolveNodeElement(id);
      if (element) setSelected(element, true, journal);
    }
    for (const id of previousEdgeIds) {
      if (nextEdges.has(id)) continue;
      const element = resolveEdgeElement(id);
      if (element) setSelected(element, false, journal);
    }
    for (const id of nextEdges) {
      if (previousEdgeIds.has(id)) continue;
      const element = resolveEdgeElement(id);
      if (element) setSelected(element, true, journal);
    }
  };

  const resolveCullingBounds = (viewport: SessionSnapshot['viewport'], targetSize: Size): WorldBounds | undefined =>
    viewportCulling.enabled ? computeCullingWorldBounds(viewport, targetSize, viewportCulling.overscan) : undefined;

  const syncCullingForProjection = (
    cullingBounds: WorldBounds,
    ports: PortSnapshot,
    journal: DomMutationJournal,
    options?: Readonly<{
      readonly edgeGeometries?: EdgeGeometries;
      readonly selectedNodeIds?: ReadonlySet<NodeId>;
      readonly selectedEdgeIds?: ReadonlySet<EdgeId>;
      readonly reconnectingEdgeId?: EdgeId | null;
    }>,
  ): ReturnType<typeof syncViewportCulling> =>
    syncViewportCulling({
      cullingBounds,
      document,
      containersLayer,
      edgesLayer,
      nodesLayer,
      interactionLayer,
      ports,
      portsByNode: projectionIndex.portsByNode,
      projectionIndex,
      nodeContent,
      edgeGeometries: options?.edgeGeometries ?? acceptedEdgeGeometries,
      selectedNodeIds: options?.selectedNodeIds ?? projectionIndex.selectedNodeIds,
      selectedEdgeIds: options?.selectedEdgeIds ?? projectionIndex.selectedEdgeIds,
      reconnectingEdgeId: options?.reconnectingEdgeId ?? projectionIndex.reconnectingEdgeId,
      trailingConnectionTargetAnchor: projectionIndex.firstTransientInteractionElement(interactionLayer),
      journal,
    });

  const applyTargetMetricsUpdate = (
    targetMetrics: TargetMetrics,
    journal: DomMutationJournal,
  ): Readonly<{
    readonly nextSnapshot: RendererProjectionSnapshot;
    readonly nextCullingBounds: WorldBounds | undefined;
    readonly cullingResult: ReturnType<typeof syncViewportCulling> | undefined;
    readonly nextEdgeEndpoints: Map<string, SVGCircleElement>;
    readonly nextEdgeWaypoints: Map<string, SVGCircleElement>;
    readonly nextResizeHandles: Map<string, SVGRectElement>;
  }> => {
    const session = acceptedSession!;
    const ports = acceptedPorts!;
    const nextSnapshot = buildProjectionSnapshot(baselineSnapshot!, session, acceptedInteraction, targetMetrics.size);
    const effectiveViewport = createEffectiveSession(session, acceptedInteraction).viewport;
    const nextCullingBounds = resolveCullingBounds(effectiveViewport, targetMetrics.size);
    const shouldSyncCulling =
      nextCullingBounds !== undefined && !worldBoundsEqual(projectionIndex.lastCullingBounds, nextCullingBounds);
    let cullingResult: ReturnType<typeof syncViewportCulling> | undefined;
    let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
    let nextEdgeWaypoints = projectionIndex.edgeWaypointElements;
    let nextResizeHandles = projectionIndex.resizeHandleElements;
    if (shouldSyncCulling) updatingProjection = true;
    try {
      if (shouldSyncCulling) {
        cullingResult = syncCullingForProjection(nextCullingBounds, ports, journal);
        applyDecorationsToMountedNodes(cullingResult.domDelta.addedNodes, journal);
        applyDecorationsToMountedEdges(cullingResult.domDelta.addedEdges, journal);
        applyAccessibilityToMountedNodes(
          cullingResult.domDelta.addedNodes,
          projectionIndex.getEffectiveNode,
          projectionIndex.selectedNodeIds,
          journal,
        );
        applyAccessibilityToMountedEdges(
          cullingResult.domDelta.addedEdges,
          projectionIndex.getEffectiveEdge,
          projectionIndex.selectedEdgeIds,
          journal,
        );
        syncActiveDescendant(
          target,
          session.selection,
          (id) =>
            cullingResult!.domDelta.addedNodes.get(id) ??
            (cullingResult!.domDelta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id)),
          (id) =>
            cullingResult!.domDelta.addedEdges.get(id) ??
            (cullingResult!.domDelta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id)),
          journal,
        );
        const mountedNodes = createMountedNodeLookup(projectionIndex.nodeElements, cullingResult.domDelta);
        syncDecorationsOverlay(projectionIndex.getEffectiveNode, mountedNodes, nextCullingBounds, journal);
        if (session.selection.edgeIds.length > 0) {
          nextEdgeEndpoints = syncEdgeEndpoints(
            projectionIndex.getEffectiveNode,
            projectionIndex.getEffectiveEdge,
            ports,
            projectionIndex.portsByNode,
            session,
            acceptedInteraction,
            document,
            interactionLayer,
            projectionIndex.edgeEndpointElements,
            projectionIndex.firstOverlayElement(interactionLayer),
            journal,
            acceptedEdgeGeometries,
            {
              bounds: nextCullingBounds,
              visibleEdgeIds: cullingResult.visibleEdgeIds,
              selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
            },
          );
          nextEdgeWaypoints = syncEdgeWaypoints(
            projectionIndex.getEffectiveNode,
            projectionIndex.getEffectiveEdge,
            ports,
            projectionIndex.portsByNode,
            session,
            acceptedInteraction,
            document,
            interactionLayer,
            projectionIndex.edgeWaypointElements,
            projectionIndex.firstOverlayElement(interactionLayer),
            journal,
            {
              bounds: nextCullingBounds,
              visibleEdgeIds: cullingResult.visibleEdgeIds,
              selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
            },
          );
        }
        nextResizeHandles = syncResizeHandles(
          projectionIndex.getEffectiveNode,
          session,
          acceptedInteraction,
          document,
          interactionLayer,
          projectionIndex.resizeHandleElements,
          projectionIndex.firstOverlayElement(interactionLayer),
          journal,
          mountedNodes,
        );
      }
      applyViewportTransform(effectiveViewport, journal, targetMetrics);
    } finally {
      if (shouldSyncCulling) updatingProjection = false;
    }
    return { nextSnapshot, nextCullingBounds, cullingResult, nextEdgeEndpoints, nextEdgeWaypoints, nextResizeHandles };
  };

  const refreshProjectionMapping = (): AffineMatrix => {
    assertProjectionSynchronized();
    const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
    if (updatingProjection || !acceptedSession || !baselineSnapshot || !acceptedPorts) return targetMetrics.matrix;
    const journal = new DomMutationJournal();
    let result: ReturnType<typeof applyTargetMetricsUpdate>;
    try {
      result = applyTargetMetricsUpdate(targetMetrics, journal);
    } catch (error) {
      const rollbackErrors = journal.rollback();
      if (rollbackErrors.length > 0) {
        projectionOutOfSync = true;
        acceptedImmutableBaseline = undefined;
        throw new ProjectionRollbackError([error, ...rollbackErrors]);
      }
      throw error;
    }
    if (result.cullingResult && result.nextCullingBounds) {
      projectionIndex.applyDomDelta(result.cullingResult.domDelta, result.nextCullingBounds);
      projectionIndex.edgeEndpointElements = result.nextEdgeEndpoints;
      projectionIndex.edgeWaypointElements = result.nextEdgeWaypoints;
      projectionIndex.resizeHandleElements = result.nextResizeHandles;
    }
    if (commitProjectionSnapshot(result.nextSnapshot)) notifyProjectionListeners();
    return targetMetrics.matrix;
  };

  const assertNoObservedResizeError = (): void => {
    if (observedResizeError === undefined) return;
    const error = observedResizeError;
    if (isTargetUnavailableError(error)) {
      try {
        readTargetMatrix(target, 'TARGET_UNAVAILABLE');
      } catch {
        throw error;
      }
      observedResizeError = undefined;
      return;
    }
    observedResizeError = undefined;
    throw error;
  };

  const emitInput = (input: RendererInput, applyDisposition?: (disposition: InputDisposition) => void): void => {
    const errors: unknown[] = [];
    if (applyDisposition) {
      let immediateDisposition: InputDisposition | undefined;
      for (const subscription of Array.from(inputListeners)) {
        if (disposed) break;
        if (!subscription.decideDisposition) continue;
        try {
          const received = subscription.decideDisposition(input);
          if (received === undefined) continue;
          if (!isInputDisposition(received)) {
            throw new RendererError('INVALID_INPUT_DISPOSITION', 'Renderer Input disposition is malformed.', {
              receivedType: typeof received,
            });
          }
          immediateDisposition = received;
        } catch (error) {
          errors.push(error);
        }
      }
      if (!disposed && immediateDisposition) applyDisposition(immediateDisposition);
    }
    if (!disposed) {
      inputQueue.push({ input, applyDisposition });
      if (!inputDraining) {
        inputDraining = true;
        try {
          while (!disposed && inputQueue.length > 0) {
            const queued = inputQueue.shift();
            if (!queued) continue;
            let disposition: InputDisposition | undefined;
            for (const subscription of Array.from(inputListeners)) {
              if (disposed) break;
              try {
                const received = subscription.listener(queued.input);
                if (received === undefined) continue;
                if (!isInputDisposition(received)) {
                  throw new RendererError('INVALID_INPUT_DISPOSITION', 'Renderer Input disposition is malformed.', {
                    receivedType: typeof received,
                  });
                }
                disposition = received;
              } catch (error) {
                errors.push(error);
              }
            }
            if (!disposed && disposition) queued.applyDisposition?.(disposition);
          }
        } finally {
          inputDraining = false;
        }
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, 'SVG Renderer Input listeners failed.');
  };

  const handlePointer = (event: PointerEvent): void => {
    if (disposed) return;
    const endsPointer = event.type === 'pointerup' || event.type === 'pointercancel';
    let handlingFailed = false;
    let handlingError: unknown;
    try {
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      applyDomEventPolicy(event, inputPolicies.pointer);
      if (!baselineSnapshot || !acceptedSession) {
        throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
          issue: 'RENDERER_STATE_INCOMPLETE',
        });
      }
      refreshProjectionMapping();
      if (event.type === 'pointerdown') activePointerIds.add(event.pointerId);
      emitInput(
        normalizePointerInput(event, target, createEffectiveSession(acceptedSession, acceptedInteraction)),
        () => event.preventDefault(),
      );
    } catch (error) {
      handlingFailed = true;
      handlingError = error;
    }
    let cleanupFailed = false;
    let cleanupError: unknown;
    if (endsPointer) {
      try {
        releaseNativePointerCapture(target, event.pointerId, capturedPointerIds);
      } catch (error) {
        cleanupFailed = true;
        cleanupError = error;
      } finally {
        activePointerIds.delete(event.pointerId);
      }
    }
    if (handlingFailed && cleanupFailed) {
      throw new AggregateError([handlingError, cleanupError], 'SVG Renderer Pointer handling and cleanup both failed.');
    }
    if (handlingFailed) throw handlingError;
    if (cleanupFailed) throw cleanupError;
  };
  const handleLostPointerCapture = (event: PointerEvent): void => {
    if (disposed || !capturedPointerIds.has(event.pointerId)) return;
    capturedPointerIds.delete(event.pointerId);
    if (!activePointerIds.has(event.pointerId)) return;
    try {
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      if (!baselineSnapshot || !acceptedSession) {
        throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
          issue: 'RENDERER_STATE_INCOMPLETE',
        });
      }
      refreshProjectionMapping();
      emitInput(
        normalizePointerInput(
          event,
          target,
          createEffectiveSession(acceptedSession, acceptedInteraction),
          'pointer.cancel',
        ),
      );
    } finally {
      activePointerIds.delete(event.pointerId);
    }
  };
  const handleWheel = (event: WheelEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    applyDomEventPolicy(event, inputPolicies.wheel);
    if (!baselineSnapshot || !acceptedSession) {
      throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
        issue: 'RENDERER_STATE_INCOMPLETE',
      });
    }
    refreshProjectionMapping();
    emitInput(normalizeWheelInput(event, target, createEffectiveSession(acceptedSession, acceptedInteraction)), () =>
      event.preventDefault(),
    );
  };
  const handleKeyboard = (event: KeyboardEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    if (!isTargetFocused(target)) return;
    applyDomEventPolicy(event, inputPolicies.keyboard);
    if (!baselineSnapshot || !acceptedSession) {
      throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
        issue: 'RENDERER_STATE_INCOMPLETE',
      });
    }
    refreshProjectionMapping();
    emitInput(normalizeKeyboardInput(event), () => event.preventDefault());
  };
  const handleDoubleClick = (event: MouseEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    if (!baselineSnapshot || !acceptedSession) {
      throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
        issue: 'RENDERER_STATE_INCOMPLETE',
      });
    }
    refreshProjectionMapping();
    const normalized = normalizeDoubleClickInput(
      event,
      target,
      createEffectiveSession(acceptedSession, acceptedInteraction),
    );
    if (!normalized) return;
    emitInput(normalized, () => event.preventDefault());
  };
  const handleContextMenu = (event: MouseEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    applyDomEventPolicy(event, inputPolicies.contextMenu);
    if (!baselineSnapshot || !acceptedSession) {
      throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
        issue: 'RENDERER_STATE_INCOMPLETE',
      });
    }
    refreshProjectionMapping();
    emitInput(
      normalizeContextMenuInput(event, target, createEffectiveSession(acceptedSession, acceptedInteraction)),
      () => event.preventDefault(),
    );
  };
  const handlePointerLeave = (event: PointerEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    emitInput(normalizePointerLeaveInput(event));
  };
  const handleFocus = (event: FocusEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    emitInput(Object.freeze({ type: event.type === 'focus' ? 'focus.gained' : 'focus.lost' }));
  };

  const removeListeners: Array<() => void> = [];
  const addTargetListener = <K extends keyof SVGElementEventMap>(
    type: K,
    listener: (event: SVGElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, listener, options);
    removeListeners.push(() => target.removeEventListener(type, listener));
  };

  let projectionAppended = false;
  let liveRegionAppended = false;
  let resizeObserver: ResizeObserver | undefined;
  targetReservations.add(target);
  try {
    rootAccessibility.apply();
    target.append(projection);
    projectionAppended = true;
    if (statusLiveRegion) {
      target.append(statusLiveRegion.wrapper);
      liveRegionAppended = true;
    }
    resizeObserver = new window.ResizeObserver(() => {
      if (
        disposed ||
        updatingProjection ||
        !acceptedSession ||
        !baselineSnapshot ||
        !acceptedPorts ||
        projectionOutOfSync
      ) {
        return;
      }
      const journal = new DomMutationJournal();
      let snapshotChanged = false;
      try {
        const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
        const result = applyTargetMetricsUpdate(targetMetrics, journal);
        if (result.cullingResult && result.nextCullingBounds) {
          projectionIndex.applyDomDelta(result.cullingResult.domDelta, result.nextCullingBounds);
          projectionIndex.edgeEndpointElements = result.nextEdgeEndpoints;
          projectionIndex.edgeWaypointElements = result.nextEdgeWaypoints;
          projectionIndex.resizeHandleElements = result.nextResizeHandles;
        }
        if (isTargetUnavailableError(observedResizeError)) observedResizeError = undefined;
        snapshotChanged = commitProjectionSnapshot(result.nextSnapshot);
      } catch (error) {
        const rollbackErrors = journal.rollback();
        const nextError = rollbackErrors.length === 0 ? error : new ProjectionRollbackError([error, ...rollbackErrors]);
        observedResizeError =
          observedResizeError === undefined || isTargetUnavailableError(observedResizeError)
            ? nextError
            : new AggregateError(
                [observedResizeError, nextError],
                'Multiple SVG Renderer ResizeObserver updates failed.',
              );
        if (rollbackErrors.length > 0) {
          projectionOutOfSync = true;
          acceptedImmutableBaseline = undefined;
        }
      }
      if (snapshotChanged) notifyProjectionListeners();
    });
    resizeObserver.observe(target);
    for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
      addTargetListener(type, handlePointer);
    }
    addTargetListener('lostpointercapture', handleLostPointerCapture);
    addTargetListener('wheel', handleWheel, { passive: false });
    addTargetListener('keydown', handleKeyboard);
    addTargetListener('keyup', handleKeyboard);
    addTargetListener('contextmenu', handleContextMenu);
    addTargetListener('focus', handleFocus);
    addTargetListener('blur', handleFocus);
    addTargetListener('pointerleave', handlePointerLeave);
    addTargetListener('dblclick', handleDoubleClick);
  } catch (error) {
    const rollbackErrors: unknown[] = [];
    for (const removeListener of [...removeListeners].reverse()) {
      attemptCleanup(rollbackErrors, removeListener);
    }
    const observer = resizeObserver;
    if (observer) attemptCleanup(rollbackErrors, () => observer.disconnect());
    if (liveRegionAppended) attemptCleanup(rollbackErrors, () => statusLiveRegion!.wrapper.remove());
    if (projectionAppended) attemptCleanup(rollbackErrors, () => projection.remove());
    rootAccessibility.restore(rollbackErrors);
    if (rollbackErrors.length > 0) {
      throw new AggregateError([error, ...rollbackErrors], 'SVG Renderer initialization and cleanup both failed.');
    }
    targetReservations.delete(target);
    throw error;
  }
  const activeResizeObserver = resizeObserver;

  const renderer: CanvasRenderer = Object.freeze({
    updateDocument(update: RendererDocumentUpdate): void {
      assertActive();
      assertNotUpdatingProjection();
      updatingProjection = true;
      let shouldNotify = false;
      try {
        const acceptedUpdate = acceptRendererDocumentUpdate(update, acceptedImmutableBaseline);
        assertActive();
        assertNoObservedResizeError();
        if (acceptedUpdate.type === 'reset') {
          const nextBaseline = acceptedUpdate.snapshot;
          const nextNodesById = new Map(nextBaseline.nodes.map((node) => [node.id, node]));
          const nextEdgesById = new Map(nextBaseline.edges.map((edge) => [edge.id, edge]));
          if (acceptedSession) validateSessionSnapshot(acceptedSession, nextBaseline, nextNodesById, nextEdgesById);
          const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
          const nextPorts = acceptPortSnapshot(update.ports, nextBaseline, nextNodesById);
          assertActive();
          const nextPortsByNode = buildPortsByNode(nextPorts);
          const nextPresentations = edges ? resolveEdgePresentations(nextBaseline, edges, assertActive) : undefined;
          const nextGeometries = nextPresentations
            ? createEdgeGeometries(
                nextBaseline,
                nextPorts,
                nextPresentations,
                nextPortsByNode,
                'INVALID_DOCUMENT_UPDATE',
              )
            : undefined;
          const nextHierarchy = computeNodeHierarchy(nextBaseline.nodes, nextNodesById);
          const nextSnapshot = acceptedSession
            ? buildProjectionSnapshot(nextBaseline, acceptedSession, null, targetMetrics.size)
            : undefined;
          const nextCullingBounds =
            viewportCulling.enabled && acceptedSession
              ? computeCullingWorldBounds(acceptedSession.viewport, targetMetrics.size, viewportCulling.overscan)
              : undefined;
          const resetSpatialEntries = viewportCulling.enabled
            ? preflightResetSpatialEntries(nextBaseline, nextNodesById, nextPorts, nextPortsByNode, nextGeometries)
            : undefined;
          const journal = new DomMutationJournal();
          let dom: ReturnType<typeof renderReset>;
          let nextEdgeEndpoints = new Map<string, SVGCircleElement>();
          let nextEdgeWaypoints = new Map<string, SVGCircleElement>();
          let nextResizeHandles = new Map<string, SVGRectElement>();
          try {
            dom = resetSpatialEntries
              ? renderCulledReset(
                  nextNodesById,
                  nextEdgesById,
                  resetSpatialEntries,
                  nextCullingBounds,
                  document,
                  projection,
                  containersLayer,
                  edgesLayer,
                  nodesLayer,
                  interactionLayer,
                  nextPorts,
                  nextPortsByNode,
                  nextHierarchy,
                  journal,
                  nodeContent,
                  nextGeometries,
                )
              : renderReset(
                  nextBaseline,
                  document,
                  projection,
                  containersLayer,
                  edgesLayer,
                  nodesLayer,
                  interactionLayer,
                  nextPorts,
                  nextPortsByNode,
                  nextHierarchy,
                  journal,
                  nodeContent,
                  nextGeometries,
                );
            applyDecorationsToMountedNodes(dom.nodeElements, journal);
            applyDecorationsToMountedEdges(dom.edgeElements, journal);
            const resetSelectedNodes = acceptedSession
              ? new Set<NodeId>(acceptedSession.selection.nodeIds)
              : (emptyIdSet as ReadonlySet<NodeId>);
            const resetSelectedEdges = acceptedSession
              ? new Set<EdgeId>(acceptedSession.selection.edgeIds)
              : (emptyIdSet as ReadonlySet<EdgeId>);
            applyAccessibilityToMountedNodes(
              dom.nodeElements,
              (id) => nextNodesById.get(id),
              resetSelectedNodes,
              journal,
            );
            applyAccessibilityToMountedEdges(
              dom.edgeElements,
              (id) => nextEdgesById.get(id),
              resetSelectedEdges,
              journal,
            );
            syncDecorationsOverlay((id) => nextNodesById.get(id), dom.nodeElements, nextCullingBounds, journal);
            if (acceptedSession) {
              applyViewportTransform(acceptedSession.viewport, journal, targetMetrics);
              applySelectionDelta(
                emptyIdSet as ReadonlySet<NodeId>,
                emptyIdSet as ReadonlySet<EdgeId>,
                acceptedSession.selection.nodeIds,
                acceptedSession.selection.edgeIds,
                (id) => dom.nodeElements.get(id),
                (id) => dom.edgeElements.get(id),
                journal,
              );
              if (acceptedSession.selection.edgeIds.length > 0) {
                nextEdgeEndpoints = syncEdgeEndpoints(
                  (id) => nextNodesById.get(id),
                  (id) => nextEdgesById.get(id),
                  nextPorts,
                  nextPortsByNode,
                  acceptedSession,
                  null,
                  document,
                  interactionLayer,
                  nextEdgeEndpoints,
                  null,
                  journal,
                  nextGeometries,
                  nextCullingBounds
                    ? {
                        bounds: nextCullingBounds,
                        visibleEdgeIds: createVisibleEdgeIdLookup(dom.edgeElements),
                        selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
                      }
                    : undefined,
                );
                nextEdgeWaypoints = syncEdgeWaypoints(
                  (id) => nextNodesById.get(id),
                  (id) => nextEdgesById.get(id),
                  nextPorts,
                  nextPortsByNode,
                  acceptedSession,
                  null,
                  document,
                  interactionLayer,
                  nextEdgeWaypoints,
                  null,
                  journal,
                  nextCullingBounds
                    ? {
                        bounds: nextCullingBounds,
                        visibleEdgeIds: createVisibleEdgeIdLookup(dom.edgeElements),
                        selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
                      }
                    : undefined,
                );
              }
              nextResizeHandles = syncResizeHandles(
                (id) => nextNodesById.get(id),
                acceptedSession,
                null,
                document,
                interactionLayer,
                nextResizeHandles,
                null,
                journal,
                nextCullingBounds ? dom.nodeElements : undefined,
              );
            }
            syncActiveDescendant(
              target,
              acceptedSession?.selection,
              (id) => dom.nodeElements.get(id),
              (id) => dom.edgeElements.get(id),
              journal,
            );
            announceLiveStatus('', journal);
          } catch (error) {
            const rollbackErrors = journal.rollback();
            if (rollbackErrors.length > 0) {
              projectionOutOfSync = true;
              acceptedImmutableBaseline = undefined;
              throw new ProjectionRollbackError([error, ...rollbackErrors]);
            }
            throw error;
          }
          baselineSnapshot = nextBaseline;
          acceptedPorts = nextPorts;
          acceptedEdgePresentations = nextPresentations;
          acceptedEdgeGeometries = nextGeometries;
          acceptedInteraction = null;
          projectionIndex.reset(
            nextBaseline,
            nextPorts,
            dom,
            nextGeometries,
            nextPresentations,
            acceptedSession?.selection.nodeIds,
            acceptedSession?.selection.edgeIds,
            nextEdgeEndpoints,
            {
              hierarchy: nextHierarchy,
              edgeWaypointElements: nextEdgeWaypoints,
              resizeHandleElements: nextResizeHandles,
              ...(resetSpatialEntries
                ? {
                    cullingBounds: nextCullingBounds,
                    nodeEntries: resetSpatialEntries.nodeEntries,
                    edgeEntries: resetSpatialEntries.edgeEntries,
                  }
                : {}),
            },
          );
          acceptedImmutableBaseline =
            acceptedUpdate.immutableRawSnapshot !== undefined
              ? {
                  rawSnapshot: acceptedUpdate.immutableRawSnapshot,
                  snapshot: nextBaseline,
                  nodesById: projectionIndex.baselineNodes,
                  edgesById: projectionIndex.baselineEdges,
                  hasAnyParent: acceptedUpdate.hasAnyParent,
                }
              : undefined;
          projectionOutOfSync = false;
          observedResizeError = undefined;
          if (nextSnapshot) {
            commitProjectionSnapshot(nextSnapshot);
            shouldNotify = true;
          }
        } else {
          const capturedCommit = acceptedUpdate.commit;
          if (projectionOutOfSync) throwProjectionOutOfSync(capturedCommit.before.revision);
          const session = acceptedSession;
          const nextBaseline = capturedCommit.after;
          const changedNodeIds = new Set<NodeId>();
          const changedEdgeIds = new Set<EdgeId>();
          const changedAfterNodes = new Map<NodeId, CanvasNode>();
          const removedNodeIds = new Set<NodeId>();
          const changedAfterEdges = new Map<EdgeId, CanvasEdge>();
          const removedEdgeIds = new Set<EdgeId>();
          for (const change of capturedCommit.changeSet.changes) {
            if (change.entity === 'node') {
              changedNodeIds.add(change.id);
              if (change.after === null) removedNodeIds.add(change.id);
              else changedAfterNodes.set(change.id, change.after);
            } else {
              changedEdgeIds.add(change.id);
              if (change.after === null) removedEdgeIds.add(change.id);
              else changedAfterEdges.set(change.id, change.after);
            }
          }
          const afterNodesById = createEntityOverlayLookup(
            projectionIndex.baselineNodes,
            changedAfterNodes,
            removedNodeIds,
          );
          const afterEdgesById = createEntityOverlayLookup(
            projectionIndex.baselineEdges,
            changedAfterEdges,
            removedEdgeIds,
          );
          validateCommitAgainstBaseline(capturedCommit, baselineSnapshot, session, afterNodesById, afterEdgesById);
          const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
          const nextPorts = acceptPortSnapshot(
            update.ports,
            nextBaseline,
            afterNodesById,
            acceptedPorts,
            projectionIndex.portsByNode,
            removedNodeIds,
          );
          assertActive();
          const portDelta = diffPortSnapshots(acceptedPorts, nextPorts);
          const nextPortsByNode: PortsByNode =
            portDelta.updated.size === 0 && portDelta.removed.size === 0
              ? projectionIndex.portsByNode
              : createOverlayLookup(projectionIndex.portsByNode, portDelta.updated, portDelta.removed);
          const nextInteraction = isInteractionCompatibleWithDocument(acceptedInteraction, nextBaseline, nextPorts, {
            nodesById: afterNodesById,
            edgesById: afterEdgesById,
            portsByNode: nextPortsByNode,
          })
            ? acceptedInteraction
            : null;

          const hierarchyChanged = commitChangesHierarchy(acceptedUpdate.commit.changeSet.changes);
          const nextHierarchy = hierarchyChanged
            ? computeNodeHierarchy(iterateSnapshotNodes(nextBaseline), afterNodesById)
            : projectionIndex.hierarchy;
          const portChangedNodeIds = portDelta.changedNodeIds;
          const restoredDragNodeIds = new Set<NodeId>();
          if (acceptedInteraction?.type === 'node-drag' && nextInteraction === null) {
            for (const candidate of acceptedInteraction.nodes) {
              if (!changedNodeIds.has(candidate.nodeId) && afterNodesById.has(candidate.nodeId)) {
                restoredDragNodeIds.add(candidate.nodeId);
              }
            }
          } else if (
            acceptedInteraction?.type === 'node-resize' &&
            nextInteraction === null &&
            !changedNodeIds.has(acceptedInteraction.nodeId) &&
            afterNodesById.has(acceptedInteraction.nodeId)
          ) {
            restoredDragNodeIds.add(acceptedInteraction.nodeId);
          }
          const dirtyVisualNodeIds = new Set<NodeId>([
            ...changedNodeIds,
            ...portChangedNodeIds,
            ...restoredDragNodeIds,
          ]);

          const nextDragCandidates =
            nextInteraction?.type === 'node-drag'
              ? new Map(nextInteraction.nodes.map((candidate) => [candidate.nodeId, candidate]))
              : undefined;
          const nextResizeInteraction = nextInteraction?.type === 'node-resize' ? nextInteraction : undefined;
          const nextWaypointInteraction = nextInteraction?.type === 'edge-waypoint-drag' ? nextInteraction : undefined;
          const effectiveAfterNode = (id: NodeId): CanvasNode | undefined => {
            const base = afterNodesById.get(id);
            if (!base) return undefined;
            if (nextResizeInteraction && nextResizeInteraction.nodeId === id) {
              return { ...base, position: nextResizeInteraction.position, size: nextResizeInteraction.size };
            }
            const dragged = nextDragCandidates?.get(id);
            return dragged ? { ...base, position: dragged.position } : base;
          };
          const effectiveAfterEdge = (id: EdgeId): CanvasEdge | undefined => {
            const base = afterEdgesById.get(id);
            if (!base) return undefined;
            if (nextWaypointInteraction && nextWaypointInteraction.edgeId === id) {
              return nextWaypointInteraction.waypoints.length > 0
                ? { ...base, waypoints: nextWaypointInteraction.waypoints }
                : { id: base.id, type: base.type, source: base.source, target: base.target, data: base.data };
            }
            return nextDragCandidates ? translateEdgeForDrag(base, nextDragCandidates) : base;
          };

          const lanePlan = planCommitLaneChanges(projectionIndex, acceptedUpdate.commit.changeSet.changes);
          const nextPresentations =
            edges && baselineSnapshot && acceptedEdgePresentations
              ? resolveIncrementalEdgePresentations(
                  acceptedEdgePresentations,
                  acceptedUpdate.commit.changeSet.changes,
                  edges,
                  assertActive,
                ).presentations
              : undefined;

          const dirtyEdgeIds = new Set<EdgeId>();
          for (const id of changedEdgeIds) {
            if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          }
          if (acceptedInteraction?.type === 'edge-waypoint-drag' && nextInteraction === null) {
            if (afterEdgesById.has(acceptedInteraction.edgeId)) dirtyEdgeIds.add(acceptedInteraction.edgeId);
          }
          if (nextWaypointInteraction && afterEdgesById.has(nextWaypointInteraction.edgeId)) {
            dirtyEdgeIds.add(nextWaypointInteraction.edgeId);
          }
          for (const id of lanePlan.affectedEdgeIds) {
            if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          }
          for (const id of collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyVisualNodeIds)) {
            if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          }
          if (dirtyVisualNodeIds.size > 0 && projectionIndex.orthogonalAvoidEdgeIds.size > 0) {
            for (const id of collectAffectedAvoidEdgeIds(
              projectionIndex.orthogonalAvoidEdgeIds,
              dirtyEdgeIds,
              dirtyVisualNodeIds,
              projectionIndex.getEffectiveNode,
              effectiveAfterNode,
              acceptedEdgeGeometries,
              (edgeId) => afterEdgesById.has(edgeId),
            )) {
              dirtyEdgeIds.add(id);
            }
          }

          const combinedLanes = createOverlayLookup(
            projectionIndex.laneInfo,
            lanePlan.updatedLanes,
            lanePlan.removedEdgeIds,
          );
          const getEffectiveAfterNodes = function* (): Iterable<CanvasNode> {
            for (const node of iterateSnapshotNodes(nextBaseline)) {
              yield effectiveAfterNode(node.id) ?? node;
            }
          };

          const dirtyEdgeGeometries =
            nextPresentations && baselineSnapshot
              ? createEdgeGeometriesForIds(
                  dirtyEdgeIds,
                  effectiveAfterEdge,
                  effectiveAfterNode,
                  nextPorts,
                  nextPortsByNode,
                  nextPresentations,
                  combinedLanes,
                  getEffectiveAfterNodes,
                  'INVALID_DOCUMENT_UPDATE',
                )
              : undefined;
          const geometriesOverlay: EdgeGeometries | undefined =
            dirtyEdgeGeometries && acceptedEdgeGeometries
              ? createOverlayLookup(acceptedEdgeGeometries, dirtyEdgeGeometries, lanePlan.removedEdgeIds)
              : dirtyEdgeGeometries;
          const nextSnapshot = session
            ? buildProjectionSnapshot(nextBaseline, session, nextInteraction, targetMetrics.size)
            : undefined;
          const nextCullingBounds =
            viewportCulling.enabled && session
              ? computeCullingWorldBounds(
                  createEffectiveSession(session, nextInteraction).viewport,
                  targetMetrics.size,
                  viewportCulling.overscan,
                )
              : undefined;

          let domDelta: ReturnType<typeof applyCommit>;
          let culledNodeBounds: ReadonlyMap<NodeId, WorldBounds> | undefined;
          let culledEdgeBounds: ReadonlyMap<EdgeId, WorldBounds> | undefined;
          let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
          let nextEdgeWaypoints = projectionIndex.edgeWaypointElements;
          let nextResizeHandles = projectionIndex.resizeHandleElements;
          let nextPreviewEl = projectionIndex.connectionPreviewElement;
          let nextBoxEl = projectionIndex.boxSelectionElement;
          let nextTransientOverlayEl = projectionIndex.transientOverlayElement;
          let nextAlignmentGuidesEl = projectionIndex.alignmentGuidesElement;
          let nextDropTargetEl = projectionIndex.dropTargetElement;
          let nextResizePreviewEl = projectionIndex.resizePreviewElement;
          const completeCommitProjection = (
            journal: DomMutationJournal,
            delta: ReturnType<typeof applyCommit>,
            visibleEdgeIds?: ReturnType<typeof createVisibleEdgeIdLookup>,
          ): void => {
            applyDecorationsToMountedNodes(delta.addedNodes, journal);
            applyDecorationsToMountedEdges(delta.addedEdges, journal);
            applyDecorationsToMountedEdges(delta.replacedEdges, journal);
            const resolveNodeEl = (id: NodeId): SVGElement | undefined =>
              delta.addedNodes.get(id) ??
              (delta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id));
            const resolveEdgeEl = (id: EdgeId): SVGElement | undefined =>
              delta.replacedEdges.get(id) ??
              delta.addedEdges.get(id) ??
              (delta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id));
            const commitSelectedNodes = session
              ? new Set<NodeId>(session.selection.nodeIds)
              : (emptyIdSet as ReadonlySet<NodeId>);
            const commitSelectedEdges = session
              ? new Set<EdgeId>(session.selection.edgeIds)
              : (emptyIdSet as ReadonlySet<EdgeId>);
            applyAccessibilityToMountedNodes(delta.addedNodes, effectiveAfterNode, commitSelectedNodes, journal);
            applyAccessibilityToMountedEdges(delta.addedEdges, effectiveAfterEdge, commitSelectedEdges, journal);
            applyAccessibilityToMountedEdges(delta.replacedEdges, effectiveAfterEdge, commitSelectedEdges, journal);
            if (accessibility.describeNode !== undefined) {
              for (const [id, node] of changedAfterNodes) {
                if (delta.addedNodes.has(id)) continue;
                const element = resolveNodeEl(id);
                if (element) syncNodeAriaLabel(element, node, accessibility.describeNode, journal);
              }
            }
            if (accessibility.describeEdge !== undefined) {
              for (const [id, edge] of changedAfterEdges) {
                if (delta.addedEdges.has(id) || delta.replacedEdges.has(id)) continue;
                const element = resolveEdgeEl(id);
                if (element) syncEdgeAriaLabel(element, edge, accessibility.describeEdge, journal);
              }
            }
            syncDecorationsOverlay(
              effectiveAfterNode,
              createMountedNodeLookup(projectionIndex.nodeElements, delta),
              nextCullingBounds,
              journal,
            );
            syncActiveDescendant(target, session?.selection, resolveNodeEl, resolveEdgeEl, journal);
            if (statusLiveRegion) {
              const commitAnnouncement = formatCommitAnnouncement(acceptedUpdate.commit.changeSet.changes);
              if (commitAnnouncement !== undefined) announceLiveStatus(commitAnnouncement, journal);
            }
            if (!session) return;
            applyViewportTransform(createEffectiveSession(session, nextInteraction).viewport, journal, targetMetrics);
            applySelectionDelta(
              projectionIndex.selectedNodeIds,
              projectionIndex.selectedEdgeIds,
              session.selection.nodeIds,
              session.selection.edgeIds,
              resolveNodeEl,
              resolveEdgeEl,
              journal,
            );
            const hadPreview =
              acceptedInteraction?.type === 'connection-preview' || acceptedInteraction?.type === 'edge-reconnection';
            const hasNextPreview =
              nextInteraction?.type === 'connection-preview' || nextInteraction?.type === 'edge-reconnection';
            if (hadPreview && !hasNextPreview) {
              nextPreviewEl = clearConnectionPreview(nextPreviewEl, interactionLayer, journal);
            }
            if (acceptedInteraction?.type === 'edge-reconnection' || nextInteraction?.type === 'edge-reconnection') {
              setReconnectingEdge(
                projectionIndex.reconnectingEdgeId,
                nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null,
                resolveEdgeEl,
                journal,
              );
            }
            if (acceptedInteraction?.type === 'box-selection' && nextInteraction?.type !== 'box-selection') {
              nextBoxEl = clearBoxSelection(nextBoxEl, interactionLayer, journal);
            }
            if (acceptedInteraction?.type === 'transient-overlay' && nextInteraction?.type !== 'transient-overlay') {
              nextTransientOverlayEl = clearTransientOverlay(nextTransientOverlayEl, interactionLayer, journal);
            }
            if (acceptedInteraction?.type === 'node-drag' && nextInteraction?.type !== 'node-drag') {
              nextAlignmentGuidesEl = clearAlignmentGuides(nextAlignmentGuidesEl, interactionLayer, journal);
              nextDropTargetEl = clearDropTargetHighlight(nextDropTargetEl, interactionLayer, journal);
            }
            if (acceptedInteraction?.type === 'node-resize' && nextInteraction?.type !== 'node-resize') {
              nextResizePreviewEl = clearResizePreview(nextResizePreviewEl, interactionLayer, journal);
            }
            const overlayAnchor = firstLiveElement(
              interactionLayer,
              nextPreviewEl,
              nextBoxEl,
              nextTransientOverlayEl,
              nextAlignmentGuidesEl,
              nextDropTargetEl,
              nextResizePreviewEl,
            );
            nextEdgeEndpoints = syncEdgeEndpoints(
              effectiveAfterNode,
              effectiveAfterEdge,
              nextPorts,
              nextPortsByNode,
              session,
              nextInteraction,
              document,
              interactionLayer,
              nextEdgeEndpoints,
              overlayAnchor,
              journal,
              geometriesOverlay,
              nextCullingBounds && visibleEdgeIds
                ? {
                    bounds: nextCullingBounds,
                    visibleEdgeIds,
                    selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
                  }
                : undefined,
            );
            nextEdgeWaypoints = syncEdgeWaypoints(
              effectiveAfterNode,
              effectiveAfterEdge,
              nextPorts,
              nextPortsByNode,
              session,
              nextInteraction,
              document,
              interactionLayer,
              nextEdgeWaypoints,
              overlayAnchor,
              journal,
              nextCullingBounds && visibleEdgeIds
                ? {
                    bounds: nextCullingBounds,
                    visibleEdgeIds,
                    selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
                  }
                : undefined,
            );
            nextResizeHandles = syncResizeHandles(
              effectiveAfterNode,
              session,
              nextInteraction,
              document,
              interactionLayer,
              nextResizeHandles,
              overlayAnchor,
              journal,
              nextCullingBounds ? createMountedNodeLookup(projectionIndex.nodeElements, delta) : undefined,
            );
            switch (nextInteraction?.type) {
              case 'connection-preview':
                nextPreviewEl = applyConnectionPreview(
                  nextInteraction,
                  nextBaseline,
                  afterNodesById,
                  nextPorts,
                  nextPortsByNode,
                  interactionLayer,
                  nextPreviewEl,
                  journal,
                  edges?.previewPath,
                  'INVALID_DOCUMENT_UPDATE',
                );
                break;
              case 'edge-reconnection':
                nextPreviewEl = applyEdgeReconnectionPreview(
                  nextInteraction,
                  nextBaseline,
                  afterNodesById,
                  nextPorts,
                  nextPortsByNode,
                  interactionLayer,
                  nextPreviewEl,
                  journal,
                  nextPresentations?.get(nextInteraction.edgeId)?.path ?? edges?.previewPath,
                  'INVALID_DOCUMENT_UPDATE',
                );
                break;
              case 'node-drag':
                nextAlignmentGuidesEl = applyAlignmentGuides(
                  nextInteraction.guides,
                  interactionLayer,
                  nextAlignmentGuidesEl,
                  journal,
                );
                nextDropTargetEl = applyDropTargetHighlight(
                  nextInteraction.dropTarget,
                  effectiveAfterNode,
                  resolveEdgeEl,
                  interactionLayer,
                  nextDropTargetEl,
                  journal,
                );
                break;
              case 'node-resize':
                if (createNodeContent) {
                  nextResizePreviewEl = applyResizePreview(
                    nextInteraction,
                    interactionLayer,
                    nextResizePreviewEl,
                    journal,
                  );
                }
                break;
              case 'box-selection':
                nextBoxEl = applyBoxSelection(nextInteraction, interactionLayer, nextBoxEl, journal);
                break;
              case 'transient-overlay':
                nextTransientOverlayEl = applyTransientOverlay(
                  nextInteraction,
                  interactionLayer,
                  nextTransientOverlayEl,
                  journal,
                );
                break;
            }
          };
          try {
            if (viewportCulling.enabled) {
              const culledResult = applyCulledCommit({
                commit: capturedCommit,
                afterNodesById,
                afterEdgesById,
                cullingBounds: nextCullingBounds,
                document,
                projection,
                containersLayer,
                edgesLayer,
                nodesLayer,
                interactionLayer,
                ports: nextPorts,
                portsByNode: nextPortsByNode,
                projectionIndex,
                nextHierarchy,
                hierarchyChanged,
                nodeContent,
                geometriesOverlay,
                changedNodeIds,
                changedEdgeIds,
                dirtyEdgeIds,
                dirtyTargetNodeIds: dirtyVisualNodeIds,
                restoredDragNodeIds,
                effectiveAfterNode,
                effectiveAfterEdge,
                selectedNodeIds: projectionIndex.selectedNodeIds,
                selectedEdgeIds: projectionIndex.selectedEdgeIds,
                nextReconnectingEdgeId: nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null,
                resizingNodeId: nextResizeInteraction?.nodeId,
                completeProjection: completeCommitProjection,
              });
              domDelta = culledResult.domDelta;
              culledNodeBounds = culledResult.nextNodeBounds;
              culledEdgeBounds = culledResult.nextEdgeBounds;
            } else {
              domDelta = applyCommit({
                commit: capturedCommit,
                document,
                projection,
                containersLayer,
                edgesLayer,
                nodesLayer,
                interactionLayer,
                ports: nextPorts,
                portsByNode: nextPortsByNode,
                projectionIndex,
                nextHierarchy,
                hierarchyChanged,
                nodeContent,
                dirtyEdgeGeometries,
                dirtyEdgeIds,
                dirtyTargetNodeIds: dirtyVisualNodeIds,
                restoredDragNodeIds,
                effectiveAfterNode,
                effectiveAfterEdge,
                resizingNodeId: nextResizeInteraction?.nodeId,
                completeProjection: completeCommitProjection,
              });
            }
          } catch (error) {
            if (error instanceof ProjectionRollbackError) {
              projectionOutOfSync = true;
              acceptedImmutableBaseline = undefined;
            }
            throw error;
          }
          if (acceptedEdgeGeometries && dirtyEdgeGeometries) {
            for (const id of lanePlan.removedEdgeIds) acceptedEdgeGeometries.delete(id);
            for (const [id, geometry] of dirtyEdgeGeometries) acceptedEdgeGeometries.set(id, geometry);
          } else if (dirtyEdgeGeometries) {
            acceptedEdgeGeometries = new Map(dirtyEdgeGeometries);
          }
          baselineSnapshot = nextBaseline;
          acceptedPorts = nextPorts;
          acceptedEdgePresentations = nextPresentations;
          acceptedInteraction = nextInteraction;
          projectionIndex.edgeEndpointElements = nextEdgeEndpoints;
          projectionIndex.edgeWaypointElements = nextEdgeWaypoints;
          projectionIndex.resizeHandleElements = nextResizeHandles;
          projectionIndex.connectionPreviewElement = nextPreviewEl;
          projectionIndex.boxSelectionElement = nextBoxEl;
          projectionIndex.transientOverlayElement = nextTransientOverlayEl;
          projectionIndex.alignmentGuidesElement = nextAlignmentGuidesEl;
          projectionIndex.dropTargetElement = nextDropTargetEl;
          projectionIndex.resizePreviewElement = nextResizePreviewEl;
          projectionIndex.reconnectingEdgeId =
            nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null;
          projectionIndex.applyCommitDelta(
            acceptedUpdate.commit.changeSet.changes,
            domDelta,
            lanePlan,
            nextPorts,
            portDelta,
            nextInteraction?.type === 'node-drag' ||
              nextInteraction?.type === 'node-resize' ||
              nextInteraction?.type === 'edge-waypoint-drag'
              ? nextInteraction
              : null,
            dirtyVisualNodeIds,
            dirtyEdgeIds,
            acceptedEdgeGeometries,
            nextPresentations,
            {
              hierarchy: nextHierarchy,
              ...(viewportCulling.enabled
                ? {
                    cullingBounds: nextCullingBounds,
                    nodeBounds: culledNodeBounds,
                    edgeBounds: culledEdgeBounds,
                  }
                : {}),
            },
          );
          acceptedImmutableBaseline =
            acceptedUpdate.immutableRawAfterSnapshot !== undefined
              ? {
                  rawSnapshot: acceptedUpdate.immutableRawAfterSnapshot,
                  snapshot: nextBaseline,
                  nodesById: projectionIndex.baselineNodes,
                  edgesById: projectionIndex.baselineEdges,
                  hasAnyParent: acceptedUpdate.hasAnyParent,
                }
              : undefined;
          if (nextSnapshot) {
            commitProjectionSnapshot(nextSnapshot);
            shouldNotify = true;
          }
        }
      } finally {
        updatingProjection = false;
      }
      if (shouldNotify) notifyProjectionListeners();
    },
    updateSession(snapshot: SessionSnapshot): void {
      assertActive();
      assertNotUpdatingProjection();
      updatingProjection = true;
      let shouldNotify = false;
      try {
        assertNoObservedResizeError();
        assertProjectionSynchronized();
        if (!baselineSnapshot || !acceptedPorts) {
          throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Session requires a Document Baseline.', {
            issue: 'DOCUMENT_BASELINE_MISSING',
          });
        }
        const accepted = acceptSessionSnapshot(
          snapshot,
          baselineSnapshot,
          projectionIndex.baselineNodes,
          projectionIndex.baselineEdges,
        );
        assertActive();
        const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
        const nextInteraction =
          acceptedInteraction?.type === 'viewport-pan' &&
          (accepted.viewport.x !== acceptedInteraction.baseViewport.x ||
            accepted.viewport.y !== acceptedInteraction.baseViewport.y ||
            accepted.viewport.zoom !== acceptedInteraction.baseViewport.zoom)
            ? null
            : acceptedInteraction;
        const nextSnapshot = buildProjectionSnapshot(baselineSnapshot, accepted, nextInteraction, targetMetrics.size);
        const effectiveViewport = createEffectiveSession(accepted, nextInteraction).viewport;
        const nextCullingBounds = resolveCullingBounds(effectiveViewport, targetMetrics.size);
        const shouldSyncCulling =
          nextCullingBounds !== undefined && !worldBoundsEqual(projectionIndex.lastCullingBounds, nextCullingBounds);
        const nextSelectedNodeIds = new Set<NodeId>(accepted.selection.nodeIds);
        const nextSelectedEdgeIds = new Set<EdgeId>(accepted.selection.edgeIds);
        const journal = new DomMutationJournal();
        let cullingResult: ReturnType<typeof syncViewportCulling> | undefined;
        let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
        let nextEdgeWaypoints = projectionIndex.edgeWaypointElements;
        let nextResizeHandles = projectionIndex.resizeHandleElements;
        try {
          if (shouldSyncCulling) {
            cullingResult = syncCullingForProjection(nextCullingBounds, acceptedPorts, journal, {
              selectedNodeIds: nextSelectedNodeIds,
              selectedEdgeIds: nextSelectedEdgeIds,
            });
            applyDecorationsToMountedNodes(cullingResult.domDelta.addedNodes, journal);
            applyDecorationsToMountedEdges(cullingResult.domDelta.addedEdges, journal);
            applyAccessibilityToMountedNodes(
              cullingResult.domDelta.addedNodes,
              projectionIndex.getEffectiveNode,
              nextSelectedNodeIds,
              journal,
            );
            applyAccessibilityToMountedEdges(
              cullingResult.domDelta.addedEdges,
              projectionIndex.getEffectiveEdge,
              nextSelectedEdgeIds,
              journal,
            );
            syncDecorationsOverlay(
              projectionIndex.getEffectiveNode,
              createMountedNodeLookup(projectionIndex.nodeElements, cullingResult.domDelta),
              nextCullingBounds,
              journal,
            );
          }
          applyViewportTransform(effectiveViewport, journal, targetMetrics);
          applySelectionDelta(
            projectionIndex.selectedNodeIds,
            projectionIndex.selectedEdgeIds,
            nextSelectedNodeIds,
            nextSelectedEdgeIds,
            (id) => (cullingResult?.domDelta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id)),
            (id) => (cullingResult?.domDelta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id)),
            journal,
          );
          syncActiveDescendant(
            target,
            accepted.selection,
            (id) =>
              cullingResult?.domDelta.addedNodes.get(id) ??
              (cullingResult?.domDelta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id)),
            (id) =>
              cullingResult?.domDelta.addedEdges.get(id) ??
              (cullingResult?.domDelta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id)),
            journal,
          );
          if (statusLiveRegion) {
            const selectionChanged =
              acceptedSession === undefined
                ? accepted.selection.nodeIds.length > 0 || accepted.selection.edgeIds.length > 0
                : !selectionsEqual(acceptedSession.selection, accepted.selection);
            if (selectionChanged) {
              announceLiveStatus(
                formatSelectionAnnouncement(
                  accepted.selection,
                  (id) => projectionIndex.baselineNodes.get(id),
                  (id) => projectionIndex.baselineEdges.get(id),
                  accessibility.describeNode,
                  accessibility.describeEdge,
                ),
                journal,
              );
            }
          }
          nextEdgeEndpoints = syncEdgeEndpoints(
            projectionIndex.getEffectiveNode,
            projectionIndex.getEffectiveEdge,
            acceptedPorts,
            projectionIndex.portsByNode,
            accepted,
            nextInteraction,
            document,
            interactionLayer,
            projectionIndex.edgeEndpointElements,
            projectionIndex.firstOverlayElement(interactionLayer),
            journal,
            acceptedEdgeGeometries,
            nextCullingBounds
              ? {
                  bounds: nextCullingBounds,
                  visibleEdgeIds: cullingResult
                    ? cullingResult.visibleEdgeIds
                    : createVisibleEdgeIdLookup(projectionIndex.edgeElements),
                  selectedEdgeIdSet: nextSelectedEdgeIds,
                }
              : undefined,
          );
          nextEdgeWaypoints = syncEdgeWaypoints(
            projectionIndex.getEffectiveNode,
            projectionIndex.getEffectiveEdge,
            acceptedPorts,
            projectionIndex.portsByNode,
            accepted,
            nextInteraction,
            document,
            interactionLayer,
            projectionIndex.edgeWaypointElements,
            projectionIndex.firstOverlayElement(interactionLayer),
            journal,
            nextCullingBounds
              ? {
                  bounds: nextCullingBounds,
                  visibleEdgeIds: cullingResult
                    ? cullingResult.visibleEdgeIds
                    : createVisibleEdgeIdLookup(projectionIndex.edgeElements),
                  selectedEdgeIdSet: nextSelectedEdgeIds,
                }
              : undefined,
          );
          nextResizeHandles = syncResizeHandles(
            projectionIndex.getEffectiveNode,
            accepted,
            nextInteraction,
            document,
            interactionLayer,
            projectionIndex.resizeHandleElements,
            projectionIndex.firstOverlayElement(interactionLayer),
            journal,
            nextCullingBounds
              ? createMountedNodeLookup(projectionIndex.nodeElements, cullingResult?.domDelta)
              : undefined,
          );
        } catch (error) {
          const rollbackErrors = journal.rollback();
          if (rollbackErrors.length > 0) {
            projectionOutOfSync = true;
            acceptedImmutableBaseline = undefined;
            throw new ProjectionRollbackError([error, ...rollbackErrors]);
          }
          throw error;
        }
        const sessionChanged = !sessionSnapshotsEqual(acceptedSession, accepted);
        const interactionChanged = acceptedInteraction !== nextInteraction;
        acceptedSession = accepted;
        acceptedInteraction = nextInteraction;
        if (cullingResult && nextCullingBounds) {
          projectionIndex.applyDomDelta(cullingResult.domDelta, nextCullingBounds);
        }
        projectionIndex.edgeEndpointElements = nextEdgeEndpoints;
        projectionIndex.edgeWaypointElements = nextEdgeWaypoints;
        projectionIndex.resizeHandleElements = nextResizeHandles;
        projectionIndex.setSelection(nextSelectedNodeIds, nextSelectedEdgeIds);
        const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
        shouldNotify = sessionChanged || interactionChanged || snapshotChanged;
      } finally {
        updatingProjection = false;
      }
      if (shouldNotify) notifyProjectionListeners();
    },
    updateInteraction(projection: InteractionProjection | null): void {
      assertActive();
      assertNotUpdatingProjection();
      updatingProjection = true;
      let shouldNotify = false;
      try {
        assertNoObservedResizeError();
        assertProjectionSynchronized();
        if (!baselineSnapshot || !acceptedPorts || !acceptedSession) {
          throw new RendererError(
            'INVALID_SESSION_SNAPSHOT',
            'SVG Renderer Interaction Projection requires Document and Session state.',
            { issue: 'RENDERER_STATE_INCOMPLETE' },
          );
        }
        const accepted =
          projection === null
            ? null
            : acceptInteractionProjection(projection, baselineSnapshot, acceptedPorts, acceptedSession, {
                nodesById: projectionIndex.baselineNodes,
                edgesById: projectionIndex.baselineEdges,
                portsByNode: projectionIndex.portsByNode,
              });
        assertActive();
        const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
        const nextSnapshot = buildProjectionSnapshot(baselineSnapshot, acceptedSession, accepted, targetMetrics.size);
        const previous = acceptedInteraction;
        const worldChanged =
          previous !== accepted &&
          (previous?.type === 'node-drag' ||
            accepted?.type === 'node-drag' ||
            previous?.type === 'node-resize' ||
            accepted?.type === 'node-resize' ||
            previous?.type === 'edge-waypoint-drag' ||
            accepted?.type === 'edge-waypoint-drag');

        const dirtyNodeIds = worldChanged ? collectDirtyDragNodeIds(previous, accepted) : new Set<NodeId>();
        const dirtyEdgeIds =
          dirtyNodeIds.size > 0
            ? collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyNodeIds)
            : new Set<EdgeId>();
        if (previous?.type === 'edge-waypoint-drag') dirtyEdgeIds.add(previous.edgeId);
        if (accepted?.type === 'edge-waypoint-drag') dirtyEdgeIds.add(accepted.edgeId);

        const nextDragCandidates =
          accepted?.type === 'node-drag'
            ? new Map(accepted.nodes.map((candidate) => [candidate.nodeId, candidate]))
            : undefined;
        const nextResizeInteraction = accepted?.type === 'node-resize' ? accepted : undefined;
        const nextWaypointInteraction = accepted?.type === 'edge-waypoint-drag' ? accepted : undefined;
        const nextEffectiveNode = (id: NodeId): CanvasNode | undefined => {
          const base = projectionIndex.baselineNodes.get(id);
          if (!base) return undefined;
          if (nextResizeInteraction && nextResizeInteraction.nodeId === id) {
            return { ...base, position: nextResizeInteraction.position, size: nextResizeInteraction.size };
          }
          const dragged = nextDragCandidates?.get(id);
          return dragged ? { ...base, position: dragged.position } : base;
        };
        if (dirtyNodeIds.size > 0 && projectionIndex.orthogonalAvoidEdgeIds.size > 0) {
          for (const id of collectAffectedAvoidEdgeIds(
            projectionIndex.orthogonalAvoidEdgeIds,
            dirtyEdgeIds,
            dirtyNodeIds,
            projectionIndex.getEffectiveNode,
            nextEffectiveNode,
            acceptedEdgeGeometries,
          )) {
            dirtyEdgeIds.add(id);
          }
        }
        const nextEffectiveEdge = (id: EdgeId): CanvasEdge | undefined => {
          const base = projectionIndex.baselineEdges.get(id);
          if (!base) return undefined;
          if (nextWaypointInteraction && nextWaypointInteraction.edgeId === id) {
            return nextWaypointInteraction.waypoints.length > 0
              ? { ...base, waypoints: nextWaypointInteraction.waypoints }
              : { id: base.id, type: base.type, source: base.source, target: base.target, data: base.data };
          }
          return nextDragCandidates ? translateEdgeForDrag(base, nextDragCandidates) : base;
        };
        const getEffectiveNodes = function* (): Iterable<CanvasNode> {
          for (const node of iterateSnapshotNodes(baselineSnapshot!)) {
            yield nextEffectiveNode(node.id) ?? node;
          }
        };

        const dirtyEdgeGeometries =
          worldChanged && acceptedEdgePresentations && dirtyEdgeIds.size > 0
            ? createEdgeGeometriesForIds(
                dirtyEdgeIds,
                nextEffectiveEdge,
                nextEffectiveNode,
                acceptedPorts,
                projectionIndex.portsByNode,
                acceptedEdgePresentations,
                projectionIndex.laneInfo,
                getEffectiveNodes,
                'INVALID_INTERACTION_PROJECTION',
              )
            : undefined;
        const geometriesOverlay: EdgeGeometries | undefined =
          dirtyEdgeGeometries && acceptedEdgeGeometries
            ? createOverlayLookup(acceptedEdgeGeometries, dirtyEdgeGeometries)
            : acceptedEdgeGeometries;
        const effectiveViewport = createEffectiveSession(acceptedSession, accepted).viewport;
        const nextCullingBounds = resolveCullingBounds(effectiveViewport, targetMetrics.size);
        const cullingBoundsChanged =
          nextCullingBounds !== undefined && !worldBoundsEqual(projectionIndex.lastCullingBounds, nextCullingBounds);
        const nextReconnectingEdgeId = accepted?.type === 'edge-reconnection' ? accepted.edgeId : null;

        const journal = new DomMutationJournal();
        let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
        let nextEdgeWaypoints = projectionIndex.edgeWaypointElements;
        let nextResizeHandles = projectionIndex.resizeHandleElements;
        let nextPreviewEl = projectionIndex.connectionPreviewElement;
        let nextBoxEl = projectionIndex.boxSelectionElement;
        let nextTransientOverlayEl = projectionIndex.transientOverlayElement;
        let nextAlignmentGuidesEl = projectionIndex.alignmentGuidesElement;
        let nextDropTargetEl = projectionIndex.dropTargetElement;
        let nextResizePreviewEl = projectionIndex.resizePreviewElement;
        let replacedDragEdges: Map<EdgeId, SVGElement> | undefined;
        let culledDragResult: ReturnType<typeof applyCulledDragProjection> | undefined;
        let cullingSyncResult: ReturnType<typeof syncViewportCulling> | undefined;
        try {
          let visibleEdgeIds: ReturnType<typeof createVisibleEdgeIdLookup> | undefined;
          if (nextCullingBounds !== undefined) {
            if (worldChanged && (dirtyNodeIds.size > 0 || dirtyEdgeIds.size > 0 || cullingBoundsChanged)) {
              culledDragResult = applyCulledDragProjection({
                cullingBounds: nextCullingBounds,
                dirtyNodeIds,
                dirtyEdgeIds,
                nextEffectiveNode,
                nextEffectiveEdge,
                document,
                containersLayer,
                edgesLayer,
                nodesLayer,
                interactionLayer,
                ports: acceptedPorts,
                portsByNode: projectionIndex.portsByNode,
                projectionIndex,
                nodeContent,
                geometriesOverlay,
                selectedNodeIds: projectionIndex.selectedNodeIds,
                selectedEdgeIds: projectionIndex.selectedEdgeIds,
                nextReconnectingEdgeId,
                trailingConnectionTargetAnchor: projectionIndex.firstTransientInteractionElement(interactionLayer),
                journal,
                errorCode: 'INVALID_INTERACTION_PROJECTION',
                isResize: accepted?.type === 'node-resize',
                resizingNodeId: nextResizeInteraction?.nodeId,
              });
              visibleEdgeIds = culledDragResult.visibleEdgeIds;
              applyDecorationsToMountedNodes(culledDragResult.domDelta.addedNodes, journal);
              applyDecorationsToMountedEdges(culledDragResult.domDelta.addedEdges, journal);
              applyDecorationsToMountedEdges(culledDragResult.domDelta.replacedEdges, journal);
              applyAccessibilityToMountedNodes(
                culledDragResult.domDelta.addedNodes,
                nextEffectiveNode,
                projectionIndex.selectedNodeIds,
                journal,
              );
              applyAccessibilityToMountedEdges(
                culledDragResult.domDelta.addedEdges,
                nextEffectiveEdge,
                projectionIndex.selectedEdgeIds,
                journal,
              );
              applyAccessibilityToMountedEdges(
                culledDragResult.domDelta.replacedEdges,
                nextEffectiveEdge,
                projectionIndex.selectedEdgeIds,
                journal,
              );
            } else if (!worldChanged && cullingBoundsChanged) {
              cullingSyncResult = syncCullingForProjection(nextCullingBounds, acceptedPorts, journal, {
                edgeGeometries: geometriesOverlay,
                reconnectingEdgeId: nextReconnectingEdgeId,
              });
              visibleEdgeIds = cullingSyncResult.visibleEdgeIds;
              applyDecorationsToMountedNodes(cullingSyncResult.domDelta.addedNodes, journal);
              applyDecorationsToMountedEdges(cullingSyncResult.domDelta.addedEdges, journal);
              applyDecorationsToMountedEdges(cullingSyncResult.domDelta.replacedEdges, journal);
              applyAccessibilityToMountedNodes(
                cullingSyncResult.domDelta.addedNodes,
                nextEffectiveNode,
                projectionIndex.selectedNodeIds,
                journal,
              );
              applyAccessibilityToMountedEdges(
                cullingSyncResult.domDelta.addedEdges,
                nextEffectiveEdge,
                projectionIndex.selectedEdgeIds,
                journal,
              );
              applyAccessibilityToMountedEdges(
                cullingSyncResult.domDelta.replacedEdges,
                nextEffectiveEdge,
                projectionIndex.selectedEdgeIds,
                journal,
              );
            } else {
              visibleEdgeIds = createVisibleEdgeIdLookup(projectionIndex.edgeElements);
            }
            applyViewportTransform(effectiveViewport, journal, targetMetrics);
          } else {
            applyViewportTransform(effectiveViewport, journal, targetMetrics);
            if (worldChanged && (dirtyNodeIds.size > 0 || dirtyEdgeIds.size > 0)) {
              updateDirtyDragConnectionTargets(
                dirtyNodeIds,
                nextEffectiveNode,
                acceptedPorts,
                projectionIndex.portsByNode,
                projectionIndex.connectionTargetElements,
                journal,
              );
              replacedDragEdges = applyDirtyNodeDragProjection(
                dirtyNodeIds,
                dirtyEdgeIds,
                nextEffectiveNode,
                nextEffectiveEdge,
                projectionIndex.nodeElements,
                projectionIndex.edgeElements,
                edgesLayer,
                document,
                acceptedPorts,
                projectionIndex.portsByNode,
                journal,
                acceptedEdgePresentations !== undefined,
                'INVALID_INTERACTION_PROJECTION',
                accepted?.type === 'node-resize',
              );
              applyDecorationsToMountedEdges(replacedDragEdges, journal);
              applyAccessibilityToMountedEdges(
                replacedDragEdges,
                nextEffectiveEdge,
                projectionIndex.selectedEdgeIds,
                journal,
              );
              if (dirtyEdgeGeometries) {
                applyRoutedEdgeGeometries(dirtyEdgeGeometries, projectionIndex.edgeElements, document, journal);
              }
            }
          }
          if (culledDragResult || cullingSyncResult || (replacedDragEdges && replacedDragEdges.size > 0)) {
            const activeDelta = culledDragResult?.domDelta ?? cullingSyncResult?.domDelta;
            syncActiveDescendant(
              target,
              acceptedSession.selection,
              (id) =>
                activeDelta
                  ? (activeDelta.addedNodes.get(id) ??
                    (activeDelta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id)))
                  : projectionIndex.nodeElements.get(id),
              (id) =>
                activeDelta
                  ? (activeDelta.replacedEdges.get(id) ??
                    activeDelta.addedEdges.get(id) ??
                    (activeDelta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id)))
                  : (replacedDragEdges?.get(id) ?? projectionIndex.edgeElements.get(id)),
              journal,
            );
          }
          if (cullingBoundsChanged || (worldChanged && hasDirtyBadgedNode(dirtyNodeIds, compiledDecorations))) {
            syncDecorationsOverlay(
              nextEffectiveNode,
              createMountedNodeLookup(
                projectionIndex.nodeElements,
                culledDragResult?.domDelta ?? cullingSyncResult?.domDelta,
              ),
              nextCullingBounds,
              journal,
            );
          }

          const hadPreview = previous?.type === 'connection-preview' || previous?.type === 'edge-reconnection';
          const hasNextPreview = accepted?.type === 'connection-preview' || accepted?.type === 'edge-reconnection';
          if (hadPreview && !hasNextPreview) {
            nextPreviewEl = clearConnectionPreview(nextPreviewEl, interactionLayer, journal);
          }
          if (previous?.type === 'edge-reconnection' || accepted?.type === 'edge-reconnection') {
            const activeDelta = culledDragResult?.domDelta ?? cullingSyncResult?.domDelta;
            setReconnectingEdge(
              projectionIndex.reconnectingEdgeId,
              nextReconnectingEdgeId,
              (id) =>
                activeDelta
                  ? (activeDelta.replacedEdges.get(id) ??
                    activeDelta.addedEdges.get(id) ??
                    (activeDelta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id)))
                  : (replacedDragEdges?.get(id) ?? projectionIndex.edgeElements.get(id)),
              journal,
            );
          }
          if (previous?.type === 'box-selection' && accepted?.type !== 'box-selection') {
            nextBoxEl = clearBoxSelection(nextBoxEl, interactionLayer, journal);
          }
          if (previous?.type === 'transient-overlay' && accepted?.type !== 'transient-overlay') {
            nextTransientOverlayEl = clearTransientOverlay(nextTransientOverlayEl, interactionLayer, journal);
          }
          if (previous?.type === 'node-drag' && accepted?.type !== 'node-drag') {
            nextAlignmentGuidesEl = clearAlignmentGuides(nextAlignmentGuidesEl, interactionLayer, journal);
            nextDropTargetEl = clearDropTargetHighlight(nextDropTargetEl, interactionLayer, journal);
          }
          if (previous?.type === 'node-resize' && accepted?.type !== 'node-resize') {
            nextResizePreviewEl = clearResizePreview(nextResizePreviewEl, interactionLayer, journal);
          }

          const overlayAnchor = firstLiveElement(
            interactionLayer,
            nextPreviewEl,
            nextBoxEl,
            nextTransientOverlayEl,
            nextAlignmentGuidesEl,
            nextDropTargetEl,
            nextResizePreviewEl,
          );
          const endpointsAffected =
            acceptedSession.selection.edgeIds.length > 0 &&
            (showsEdgeEndpoints(previous) !== showsEdgeEndpoints(accepted) ||
              cullingBoundsChanged ||
              (worldChanged &&
                hasSelectedDirtyEdge(
                  acceptedSession.selection.edgeIds,
                  projectionIndex.selectedEdgeIds,
                  dirtyEdgeIds,
                )));
          if (endpointsAffected) {
            nextEdgeEndpoints = syncEdgeEndpoints(
              nextEffectiveNode,
              nextEffectiveEdge,
              acceptedPorts,
              projectionIndex.portsByNode,
              acceptedSession,
              accepted,
              document,
              interactionLayer,
              nextEdgeEndpoints,
              overlayAnchor,
              journal,
              geometriesOverlay,
              nextCullingBounds && visibleEdgeIds
                ? {
                    bounds: nextCullingBounds,
                    visibleEdgeIds,
                    selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
                  }
                : undefined,
            );
          }
          const waypointsAffected =
            acceptedSession.selection.edgeIds.length > 0 &&
            (showsEdgeWaypoints(previous) !== showsEdgeWaypoints(accepted) ||
              (previous === null) !== (accepted === null) ||
              cullingBoundsChanged ||
              (worldChanged &&
                hasSelectedDirtyEdge(
                  acceptedSession.selection.edgeIds,
                  projectionIndex.selectedEdgeIds,
                  dirtyEdgeIds,
                )));
          if (waypointsAffected) {
            nextEdgeWaypoints = syncEdgeWaypoints(
              nextEffectiveNode,
              nextEffectiveEdge,
              acceptedPorts,
              projectionIndex.portsByNode,
              acceptedSession,
              accepted,
              document,
              interactionLayer,
              nextEdgeWaypoints,
              overlayAnchor,
              journal,
              nextCullingBounds && visibleEdgeIds
                ? {
                    bounds: nextCullingBounds,
                    visibleEdgeIds,
                    selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
                  }
                : undefined,
            );
          }
          const singleSelectedNodeId =
            acceptedSession.selection.nodeIds.length === 1 && acceptedSession.selection.edgeIds.length === 0
              ? acceptedSession.selection.nodeIds[0]
              : undefined;
          const resizeHandlesAffected =
            singleSelectedNodeId !== undefined &&
            (showsResizeHandles(previous) !== showsResizeHandles(accepted) ||
              cullingBoundsChanged ||
              (worldChanged && dirtyNodeIds.has(singleSelectedNodeId)));
          if (resizeHandlesAffected) {
            nextResizeHandles = syncResizeHandles(
              nextEffectiveNode,
              acceptedSession,
              accepted,
              document,
              interactionLayer,
              nextResizeHandles,
              overlayAnchor,
              journal,
              nextCullingBounds
                ? createMountedNodeLookup(
                    projectionIndex.nodeElements,
                    culledDragResult?.domDelta ?? cullingSyncResult?.domDelta,
                  )
                : undefined,
            );
          }

          switch (accepted?.type) {
            case 'connection-preview':
              nextPreviewEl = applyConnectionPreview(
                accepted,
                baselineSnapshot,
                projectionIndex.baselineNodes,
                acceptedPorts,
                projectionIndex.portsByNode,
                interactionLayer,
                nextPreviewEl,
                journal,
                edges?.previewPath,
                'INVALID_INTERACTION_PROJECTION',
              );
              break;
            case 'edge-reconnection':
              nextPreviewEl = applyEdgeReconnectionPreview(
                accepted,
                baselineSnapshot,
                projectionIndex.baselineNodes,
                acceptedPorts,
                projectionIndex.portsByNode,
                interactionLayer,
                nextPreviewEl,
                journal,
                acceptedEdgePresentations?.get(accepted.edgeId)?.path ?? edges?.previewPath,
                'INVALID_INTERACTION_PROJECTION',
              );
              break;
            case 'node-drag':
              nextAlignmentGuidesEl = applyAlignmentGuides(
                accepted.guides,
                interactionLayer,
                nextAlignmentGuidesEl,
                journal,
              );
              nextDropTargetEl = applyDropTargetHighlight(
                accepted.dropTarget,
                projectionIndex.getEffectiveNode,
                (id) => replacedDragEdges?.get(id) ?? projectionIndex.edgeElements.get(id),
                interactionLayer,
                nextDropTargetEl,
                journal,
              );
              break;
            case 'node-resize':
              if (createNodeContent) {
                nextResizePreviewEl = applyResizePreview(accepted, interactionLayer, nextResizePreviewEl, journal);
              }
              break;
            case 'box-selection':
              nextBoxEl = applyBoxSelection(accepted, interactionLayer, nextBoxEl, journal);
              break;
            case 'transient-overlay':
              nextTransientOverlayEl = applyTransientOverlay(
                accepted,
                interactionLayer,
                nextTransientOverlayEl,
                journal,
              );
              break;
          }
        } catch (error) {
          const rollbackErrors = journal.rollback();
          if (rollbackErrors.length > 0) {
            projectionOutOfSync = true;
            acceptedImmutableBaseline = undefined;
            throw new ProjectionRollbackError([error, ...rollbackErrors]);
          }
          throw error;
        }

        const hadInteraction = previous !== null;
        acceptedInteraction = accepted;
        if (replacedDragEdges) {
          for (const [id, element] of replacedDragEdges) projectionIndex.edgeElements.set(id, element);
        }
        projectionIndex.edgeEndpointElements = nextEdgeEndpoints;
        projectionIndex.edgeWaypointElements = nextEdgeWaypoints;
        projectionIndex.resizeHandleElements = nextResizeHandles;
        projectionIndex.connectionPreviewElement = nextPreviewEl;
        projectionIndex.boxSelectionElement = nextBoxEl;
        projectionIndex.transientOverlayElement = nextTransientOverlayEl;
        projectionIndex.alignmentGuidesElement = nextAlignmentGuidesEl;
        projectionIndex.dropTargetElement = nextDropTargetEl;
        projectionIndex.resizePreviewElement = nextResizePreviewEl;
        projectionIndex.reconnectingEdgeId = nextReconnectingEdgeId;
        if (worldChanged) {
          if (acceptedEdgeGeometries && dirtyEdgeGeometries) {
            for (const [id, geometry] of dirtyEdgeGeometries) acceptedEdgeGeometries.set(id, geometry);
          }
          projectionIndex.applyDragDelta(
            accepted?.type === 'node-drag' ||
              accepted?.type === 'node-resize' ||
              accepted?.type === 'edge-waypoint-drag'
              ? accepted
              : null,
            dirtyNodeIds,
            dirtyEdgeIds,
            acceptedPorts,
            acceptedEdgeGeometries,
            nextCullingBounds !== undefined
              ? {
                  domDelta: culledDragResult?.domDelta,
                  cullingBounds: nextCullingBounds,
                  nodeBounds: culledDragResult?.nextNodeBounds,
                  edgeBounds: culledDragResult?.nextEdgeBounds,
                }
              : undefined,
          );
        } else if (cullingSyncResult && nextCullingBounds) {
          projectionIndex.applyDomDelta(cullingSyncResult.domDelta, nextCullingBounds);
        }
        const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
        shouldNotify = hadInteraction || accepted !== null || snapshotChanged;
      } finally {
        updatingProjection = false;
      }
      if (shouldNotify) notifyProjectionListeners();
    },
    updateDecorations(snapshot: DecorationSnapshot): void {
      assertActive();
      assertNotUpdatingProjection();
      updatingProjection = true;
      try {
        assertNoObservedResizeError();
        assertProjectionSynchronized();
        const accepted = acceptDecorationSnapshot(snapshot);
        assertActive();
        const nextCompiled = compileDecorationState(accepted);
        const journal = new DomMutationJournal();
        try {
          const touchedNodeIds = new Set<NodeId>([...compiledDecorations.nodes.keys(), ...nextCompiled.nodes.keys()]);
          for (const id of touchedNodeIds) {
            const element = projectionIndex.nodeElements.get(id);
            if (!element) continue;
            syncNodeElementDecoration(element, compiledDecorations.nodes.get(id), nextCompiled.nodes.get(id), journal);
          }
          const touchedEdgeIds = new Set<EdgeId>([...compiledDecorations.edges.keys(), ...nextCompiled.edges.keys()]);
          for (const id of touchedEdgeIds) {
            const element = projectionIndex.edgeElements.get(id);
            if (!element) continue;
            syncEdgeElementDecoration(element, compiledDecorations.edges.get(id), nextCompiled.edges.get(id), journal);
          }
          syncDecorationsOverlayLayer({
            document,
            projection,
            decorationsLayer,
            interactionLayer,
            compiled: nextCompiled,
            getEffectiveNode: projectionIndex.getEffectiveNode,
            mountedNodeIds: projectionIndex.nodeElements,
            cullingEnabled: viewportCulling.enabled,
            cullingBounds: projectionIndex.lastCullingBounds,
            journal,
          });
        } catch (error) {
          const rollbackErrors = journal.rollback();
          if (rollbackErrors.length > 0) {
            projectionOutOfSync = true;
            acceptedImmutableBaseline = undefined;
            throw new ProjectionRollbackError([error, ...rollbackErrors]);
          }
          throw error;
        }
        compiledDecorations = nextCompiled;
      } finally {
        updatingProjection = false;
      }
    },
    getProjectionSnapshot(): RendererProjectionSnapshot {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      if (!baselineSnapshot || !acceptedPorts || !acceptedSession || !projectionSnapshot) {
        throw new RendererError(
          'INVALID_SESSION_SNAPSHOT',
          'SVG Renderer Projection Snapshot requires Document and Session state.',
          { issue: 'RENDERER_STATE_INCOMPLETE' },
        );
      }
      return projectionSnapshot;
    },
    subscribeProjection(listener: () => void): () => void {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      if (typeof listener !== 'function') {
        throw new RendererError(
          'INVALID_PROJECTION_SUBSCRIBER',
          'SVG Renderer Projection listener must be a function.',
        );
      }
      const subscription = { listener };
      projectionListeners.add(subscription);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        projectionListeners.delete(subscription);
      };
    },
    resolveOverlayGeometry(anchorTarget: OverlayAnchorTarget) {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      if (!baselineSnapshot || !acceptedPorts || !acceptedSession || !projectionSnapshot) {
        throw new RendererError(
          'INVALID_SESSION_SNAPSHOT',
          'SVG Renderer Overlay Geometry requires Document and Session state.',
          { issue: 'RENDERER_STATE_INCOMPLETE' },
        );
      }
      const acceptedTarget = captureOverlayAnchorTarget(anchorTarget);
      return resolveOverlayGeometryValue(
        acceptedTarget,
        {
          getNode: projectionIndex.getEffectiveNode,
          getEdge: projectionIndex.getEffectiveEdge,
          portsByNode: projectionIndex.portsByNode,
        },
        acceptedPorts,
        projectionSnapshot,
        acceptedEdgeGeometries,
      );
    },
    subscribeInput(listener: RendererInputListener, decideDisposition?: RendererInputDispositionListener): () => void {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      if (typeof listener !== 'function') {
        throw new RendererError('INVALID_INPUT_SUBSCRIBER', 'SVG Renderer Input listener must be a function.');
      }
      if (decideDisposition !== undefined && typeof decideDisposition !== 'function') {
        throw new RendererError('INVALID_INPUT_SUBSCRIBER', 'SVG Renderer disposition listener must be a function.');
      }
      const subscription = { listener, decideDisposition };
      inputListeners.add(subscription);
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        inputListeners.delete(subscription);
      };
    },
    hitTest(point: ScreenPoint) {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      if (!baselineSnapshot || !acceptedPorts || !acceptedSession) {
        throw new RendererError(
          'INVALID_SESSION_SNAPSHOT',
          'SVG Renderer Hit Test requires Document and Session state.',
          {
            issue: 'RENDERER_STATE_INCOMPLETE',
          },
        );
      }
      refreshProjectionMapping();
      return hitTestProjection(point, target, {
        getNode: projectionIndex.getEffectiveNode,
        getEdge: projectionIndex.getEffectiveEdge,
        nodeSpatial: projectionIndex.nodeSpatial,
        edgeSpatial: projectionIndex.edgeSpatial,
        portSnapshot: acceptedPorts,
        portsByNode: projectionIndex.portsByNode,
        sessionSnapshot: createEffectiveSession(acceptedSession, acceptedInteraction),
        selectedEdgeIdSet: projectionIndex.selectedEdgeIds,
        edgeHitTolerance,
        connectionAnchorHitTolerance,
        edgeGeometries: acceptedEdgeGeometries,
        includeEdgeEndpoints: showsEdgeEndpoints(acceptedInteraction),
        includeEdgeWaypoints: showsEdgeWaypoints(acceptedInteraction),
        includeResizeHandles: showsResizeHandles(acceptedInteraction),
        hierarchy: projectionIndex.hierarchy,
      });
    },
    capturePointer(pointerId: number): void {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      assertActivePointer(pointerId, activePointerIds);
      if (capturedPointerIds.has(pointerId)) return;
      target.setPointerCapture(pointerId);
      capturedPointerIds.add(pointerId);
    },
    releasePointer(pointerId: number): void {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      assertActivePointer(pointerId, activePointerIds);
      releaseNativePointerCapture(target, pointerId, capturedPointerIds);
    },
    focus(): void {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      readTargetMatrix(target, 'TARGET_UNAVAILABLE');
      target.focus({ preventScroll: true });
      if (!isTargetFocused(target)) {
        throw new SvgRendererError('TARGET_UNAVAILABLE', 'SVG Renderer Target could not receive Focus.');
      }
    },
    setCursor(cursor: RendererCursor): void {
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      assertValidRendererCursor(cursor);
      if (target.style.getPropertyValue('cursor') === cursor && target.style.getPropertyPriority('cursor') === '') {
        return;
      }
      target.style.setProperty('cursor', cursor);
      cursorModified = true;
    },
    dispose(): Promise<void> {
      if (disposePromise) return disposePromise;
      disposed = true;
      acceptedImmutableBaseline = undefined;
      inputQueue.length = 0;
      inputListeners.clear();
      projectionListeners.clear();
      disposePromise = Promise.resolve().then(() => {
        const cleanupErrors: unknown[] = [];
        for (const pointerId of Array.from(capturedPointerIds)) {
          attemptCleanup(cleanupErrors, () => releaseNativePointerCapture(target, pointerId, capturedPointerIds));
        }
        activePointerIds.clear();
        for (const removeListener of removeListeners) {
          attemptCleanup(cleanupErrors, removeListener);
        }
        attemptCleanup(cleanupErrors, () => activeResizeObserver.disconnect());
        if (statusLiveRegion) attemptCleanup(cleanupErrors, () => statusLiveRegion.wrapper.remove());
        attemptCleanup(cleanupErrors, () => projection.remove());
        rootAccessibility.restore(cleanupErrors);
        if (cursorModified) {
          attemptCleanup(cleanupErrors, () => {
            if (initialInlineCursor.length > 0) {
              target.style.setProperty('cursor', initialInlineCursor, initialInlineCursorPriority);
            } else {
              target.style.removeProperty('cursor');
              if (!hadInlineStyleAttribute && target.style.length === 0) {
                // Flush Blink's lazy inline style attribute sync before removing the empty attribute.
                target.getAttribute('style');
                target.removeAttribute('style');
              }
            }
          });
        }
        if (cleanupErrors.length > 0) throw new AggregateError(cleanupErrors, 'SVG Renderer cleanup failed.');
        targetReservations.delete(target);
      });
      return disposePromise;
    },
  });

  return renderer;
}

function collectDirtyDragNodeIds(
  previous: InteractionProjection | null,
  next: InteractionProjection | null,
): Set<NodeId> {
  const prevState = new Map<NodeId, Readonly<{ x: number; y: number; width?: number; height?: number }>>();
  if (previous?.type === 'node-drag') {
    for (const candidate of previous.nodes) {
      prevState.set(candidate.nodeId, { x: candidate.position.x, y: candidate.position.y });
    }
  } else if (previous?.type === 'node-resize') {
    prevState.set(previous.nodeId, {
      x: previous.position.x,
      y: previous.position.y,
      width: previous.size.width,
      height: previous.size.height,
    });
  }
  const nextState = new Map<NodeId, Readonly<{ x: number; y: number; width?: number; height?: number }>>();
  if (next?.type === 'node-drag') {
    for (const candidate of next.nodes) {
      nextState.set(candidate.nodeId, { x: candidate.position.x, y: candidate.position.y });
    }
  } else if (next?.type === 'node-resize') {
    nextState.set(next.nodeId, {
      x: next.position.x,
      y: next.position.y,
      width: next.size.width,
      height: next.size.height,
    });
  }
  const dirty = new Set<NodeId>();
  for (const [id, prev] of prevState) {
    const curr = nextState.get(id);
    if (!curr || prev.x !== curr.x || prev.y !== curr.y || prev.width !== curr.width || prev.height !== curr.height) {
      dirty.add(id);
    }
  }
  for (const [id, curr] of nextState) {
    const prev = prevState.get(id);
    if (!prev || prev.x !== curr.x || prev.y !== curr.y || prev.width !== curr.width || prev.height !== curr.height) {
      dirty.add(id);
    }
  }
  return dirty;
}

function firstLiveElement(layer: SVGGElement, ...candidates: readonly (Element | null)[]): Element | null {
  for (const candidate of candidates) {
    if (candidate?.parentNode === layer) return candidate;
  }
  return null;
}

function createOverlayLookup<Key, Value>(
  base: Readonly<{ get(key: Key): Value | undefined }>,
  overrides: ReadonlyMap<Key, Value>,
  deleted?: ReadonlySet<Key>,
): Readonly<{ get(key: Key): Value | undefined }> {
  return {
    get(key: Key) {
      if (deleted?.has(key)) return undefined;
      return overrides.get(key) ?? base.get(key);
    },
  };
}

function createEntityOverlayLookup<Key, Value>(
  base: ReadonlyEntityLookup<Key, Value>,
  overrides: ReadonlyMap<Key, Value>,
  deleted: ReadonlySet<Key>,
): ReadonlyEntityLookup<Key, Value> {
  return {
    get(key: Key) {
      if (deleted.has(key)) return undefined;
      return overrides.get(key) ?? base.get(key);
    },
    has(key: Key) {
      if (deleted.has(key)) return false;
      return overrides.has(key) || base.has(key);
    },
  };
}

function isTargetFocused(target: SVGSVGElement): boolean {
  const root = target.getRootNode();
  return 'activeElement' in root && (root as Document | ShadowRoot).activeElement === target;
}

function attemptCleanup(errors: unknown[], cleanup: () => void): void {
  try {
    cleanup();
  } catch (error) {
    errors.push(error);
  }
}

function isTargetUnavailableError(error: unknown): error is SvgRendererError {
  return error instanceof SvgRendererError && error.code === 'TARGET_UNAVAILABLE';
}

function isInputDisposition(value: unknown): value is InputDisposition {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === 1 && keys[0] === 'defaultAction' && Reflect.get(value, 'defaultAction') === 'prevent';
}

function hasSelectedDirtyEdge(
  selectedEdgeIds: readonly EdgeId[],
  selectedEdgeIdSet: ReadonlySet<EdgeId>,
  dirtyEdgeIds: ReadonlySet<EdgeId>,
): boolean {
  if (dirtyEdgeIds.size <= selectedEdgeIds.length) {
    for (const edgeId of dirtyEdgeIds) {
      if (selectedEdgeIdSet.has(edgeId)) return true;
    }
    return false;
  }
  return selectedEdgeIds.some((edgeId) => dirtyEdgeIds.has(edgeId));
}

function hasDirtyBadgedNode(dirtyNodeIds: ReadonlySet<NodeId>, compiled: CompiledDecorationState): boolean {
  if (compiled.badgedNodeIds.length === 0 || dirtyNodeIds.size === 0) return false;
  for (const id of dirtyNodeIds) {
    const dec = compiled.nodes.get(id);
    if (dec && dec.badges.length > 0) return true;
  }
  return false;
}

function createMountedNodeLookup(
  existingNodes: ReadonlyMap<NodeId, SVGElement>,
  delta?: Readonly<{
    readonly addedNodes: ReadonlyMap<NodeId, SVGElement>;
    readonly removedNodeIds: ReadonlySet<NodeId>;
  }>,
): Readonly<{ has(id: NodeId): boolean }> {
  if (!delta) return existingNodes;
  return {
    has(id: NodeId): boolean {
      if (delta.removedNodeIds.has(id)) return false;
      return delta.addedNodes.has(id) || existingNodes.has(id);
    },
  };
}

function createEffectiveSession(baseline: SessionSnapshot, interaction: InteractionProjection | null): SessionSnapshot {
  if (interaction?.type !== 'viewport-pan') return baseline;
  return {
    selection: baseline.selection,
    viewport: interaction.viewport,
  };
}
