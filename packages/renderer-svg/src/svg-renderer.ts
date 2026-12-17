import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasNode, CanvasSnapshot, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import {
  RendererError,
  type CanvasRenderer,
  type InputDisposition,
  type RendererDocumentUpdate,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import type { SvgRendererConfig } from './contracts';
import {
  createEdgeGeometries,
  createEdgeGeometriesForIds,
  resolveEdgePresentations,
  resolveIncrementalEdgePresentations,
  type EdgeGeometries,
  type EdgeGeometry,
  type EdgePresentations,
} from './edge-geometry';
import { applyRoutedEdgeElements, prepareRoutedEdgeElements } from './edge-projection';
import { hitTestProjection } from './hit-test';
import {
  applyDomEventPolicy,
  assertActivePointer,
  normalizeKeyboardInput,
  normalizePointerInput,
  normalizeWheelInput,
  releaseNativePointerCapture,
} from './input-normalization';
import { acceptInteractionProjection, isInteractionCompatibleWithDocument } from './interaction-projection';
import { createNodeContentBuilder } from './node-content';
import { buildPortsByNode } from './port-geometry';
import {
  collectIncidentEdgeIds,
  collectPortChangedNodeIds,
  planCommitLaneChanges,
  SvgProjectionIndex,
} from './projection-index';
import {
  acceptPortSnapshot,
  acceptRendererDocumentUpdate,
  acceptSessionSnapshot,
  validateSessionSnapshot,
} from './renderer-state';
import { normalizeInputPolicies, validateConfig } from './svg-config';
import {
  applyBoxSelection,
  applyCommit,
  applyConnectionPreview,
  applyDirtyNodeDragProjection,
  applyEdgeReconnectionPreview,
  applyTransientOverlay,
  clearBoxSelection,
  clearConnectionPreview,
  clearTransientOverlay,
  createSvgElement,
  DomMutationJournal,
  ProjectionRollbackError,
  renderReset,
  setElementAttribute,
  setReconnectingEdge,
  setSelected,
  showsEdgeEndpoints,
  syncEdgeEndpoints,
  updateDirtyDragConnectionTargets,
  validateCommitAgainstBaseline,
} from './svg-projection';
import { SvgRendererError } from './svg-renderer-error';
import { type AffineMatrix, formatSvgMatrix, readTargetMatrix } from './target-mapping';

const targetReservations = new WeakSet<SVGSVGElement>();
const emptyIdSet: ReadonlySet<string> = new Set();

export function createSvgRenderer(config: Readonly<SvgRendererConfig>): CanvasRenderer {
  const { target, edgeHitTolerance, connectionAnchorHitTolerance, createNodeContent, edges } = validateConfig(config);
  const nodeContent = createNodeContent === undefined ? undefined : createNodeContentBuilder(createNodeContent);
  const inputPolicies = normalizeInputPolicies(config.input);
  readTargetMatrix(target, 'INVALID_TARGET');
  if (targetReservations.has(target) || target.querySelector(':scope > [data-nodebraid-renderer-svg-root]')) {
    throw new SvgRendererError('TARGET_OCCUPIED', 'SVG Renderer Target is already reserved.');
  }

  const document = target.ownerDocument;
  const addedTabIndex = !target.hasAttribute('tabindex');
  if (addedTabIndex) target.setAttribute('tabindex', '-1');
  const projection = createSvgElement(document, 'g');
  projection.setAttribute('class', 'nodebraid-renderer-svg');
  projection.setAttribute('data-nodebraid-renderer-svg-root', '');
  const edgesLayer = createSvgElement(document, 'g');
  edgesLayer.setAttribute('class', 'nodebraid-renderer-svg__edges');
  const nodesLayer = createSvgElement(document, 'g');
  nodesLayer.setAttribute('class', 'nodebraid-renderer-svg__nodes');
  const interactionLayer = createSvgElement(document, 'g');
  interactionLayer.setAttribute('class', 'nodebraid-renderer-svg__interaction');
  projection.append(edgesLayer, nodesLayer, interactionLayer);

  targetReservations.add(target);
  try {
    target.append(projection);
  } catch (error) {
    targetReservations.delete(target);
    if (addedTabIndex) target.removeAttribute('tabindex');
    throw error;
  }

  const projectionIndex = new SvgProjectionIndex();
  let disposed = false;
  let acceptedSession: SessionSnapshot | undefined;
  let acceptedInteraction: InteractionProjection | null = null;
  let baselineSnapshot: CanvasSnapshot | undefined;
  let acceptedPorts: PortSnapshot | undefined;
  let acceptedEdgePresentations: EdgePresentations | undefined;
  let acceptedEdgeGeometries: Map<EdgeId, EdgeGeometry> | undefined;
  let projectionOutOfSync = false;
  let observedResizeError: unknown;
  let disposePromise: Promise<void> | undefined;
  const inputListeners = new Set<{
    readonly listener: RendererInputListener;
    readonly decideDisposition?: RendererInputDispositionListener;
  }>();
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

  const applyViewportTransform = (
    viewport: SessionSnapshot['viewport'],
    journal?: DomMutationJournal,
    acceptedTargetMatrix?: AffineMatrix,
  ): void => {
    const { x, y, zoom } = viewport;
    const localToUser = acceptedTargetMatrix ?? readTargetMatrix(target, 'TARGET_UNAVAILABLE');
    const matrix: AffineMatrix = {
      a: localToUser.a * zoom,
      b: localToUser.b * zoom,
      c: localToUser.c * zoom,
      d: localToUser.d * zoom,
      e: localToUser.a * x + localToUser.c * y + localToUser.e,
      f: localToUser.b * x + localToUser.d * y + localToUser.f,
    };
    setElementAttribute(projection, 'transform', formatSvgMatrix(matrix), journal);
  };

  const applySelectionDelta = (
    previousNodeIds: ReadonlySet<NodeId>,
    previousEdgeIds: ReadonlySet<EdgeId>,
    nextNodeIds: readonly NodeId[],
    nextEdgeIds: readonly EdgeId[],
    resolveNodeElement: (id: NodeId) => SVGElement | undefined,
    resolveEdgeElement: (id: EdgeId) => SVGElement | undefined,
    journal?: DomMutationJournal,
  ): void => {
    const nextNodes = new Set<NodeId>(nextNodeIds);
    const nextEdges = new Set<EdgeId>(nextEdgeIds);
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

  const refreshProjectionMapping = (): AffineMatrix => {
    assertProjectionSynchronized();
    const targetMatrix = readTargetMatrix(target, 'TARGET_UNAVAILABLE');
    if (!acceptedSession) return targetMatrix;
    const journal = new DomMutationJournal();
    try {
      applyViewportTransform(
        createEffectiveSession(acceptedSession, acceptedInteraction).viewport,
        journal,
        targetMatrix,
      );
      return targetMatrix;
    } catch (error) {
      const rollbackErrors = journal.rollback();
      if (rollbackErrors.length > 0) {
        projectionOutOfSync = true;
        throw new ProjectionRollbackError([error, ...rollbackErrors]);
      }
      throw error;
    }
  };

  const window = target.ownerDocument.defaultView;
  if (!window?.ResizeObserver) {
    projection.remove();
    targetReservations.delete(target);
    if (addedTabIndex) target.removeAttribute('tabindex');
    throw new SvgRendererError('INVALID_TARGET', 'SVG Renderer Target environment requires ResizeObserver.');
  }
  const resizeObserver = new window.ResizeObserver(() => {
    if (disposed || !acceptedSession || projectionOutOfSync) return;
    const journal = new DomMutationJournal();
    try {
      applyViewportTransform(createEffectiveSession(acceptedSession, acceptedInteraction).viewport, journal);
      if (isTargetUnavailableError(observedResizeError)) observedResizeError = undefined;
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
      if (rollbackErrors.length > 0) projectionOutOfSync = true;
    }
  });
  resizeObserver.observe(target);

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
    if (applyDisposition) {
      let immediateDisposition: InputDisposition | undefined;
      const immediateErrors: unknown[] = [];
      for (const subscription of Array.from(inputListeners)) {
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
          immediateErrors.push(error);
        }
      }
      if (immediateDisposition) applyDisposition(immediateDisposition);
      if (immediateErrors.length === 1) throw immediateErrors[0];
      if (immediateErrors.length > 1) {
        throw new AggregateError(immediateErrors, 'SVG Renderer Input disposition listeners failed.');
      }
    }
    inputQueue.push({ input, applyDisposition });
    if (inputDraining) return;
    inputDraining = true;
    const errors: unknown[] = [];
    try {
      while (inputQueue.length > 0) {
        const queued = inputQueue.shift();
        if (!queued) continue;
        let disposition: InputDisposition | undefined;
        for (const subscription of Array.from(inputListeners)) {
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
        if (disposition) queued.applyDisposition?.(disposition);
      }
    } finally {
      inputDraining = false;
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
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
    target.addEventListener(type, handlePointer);
  }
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
  target.addEventListener('lostpointercapture', handleLostPointerCapture);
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
    applyDomEventPolicy(event, inputPolicies.keyboard);
    if (target.ownerDocument.activeElement !== target) return;
    if (!baselineSnapshot || !acceptedSession) {
      throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Input requires Document and Session state.', {
        issue: 'RENDERER_STATE_INCOMPLETE',
      });
    }
    refreshProjectionMapping();
    emitInput(normalizeKeyboardInput(event), () => event.preventDefault());
  };
  const handleContextMenu = (event: MouseEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    applyDomEventPolicy(event, inputPolicies.contextMenu);
  };
  const handleFocus = (event: FocusEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    emitInput(Object.freeze({ type: event.type === 'focus' ? 'focus.gained' : 'focus.lost' }));
  };
  target.addEventListener('wheel', handleWheel, { passive: false });
  target.addEventListener('keydown', handleKeyboard);
  target.addEventListener('keyup', handleKeyboard);
  target.addEventListener('contextmenu', handleContextMenu);
  target.addEventListener('focus', handleFocus);
  target.addEventListener('blur', handleFocus);

  const renderer: CanvasRenderer = Object.freeze({
    updateDocument(update: RendererDocumentUpdate): void {
      assertActive();
      const acceptedUpdate = acceptRendererDocumentUpdate(update);
      assertNoObservedResizeError();
      if (acceptedUpdate.type === 'reset') {
        const nextBaseline = acceptedUpdate.snapshot;
        if (acceptedSession) validateSessionSnapshot(acceptedSession, nextBaseline);
        const targetMatrix = readTargetMatrix(target, 'TARGET_UNAVAILABLE');
        const nextPorts = acceptPortSnapshot(update.ports, nextBaseline);
        const nextPortsByNode = buildPortsByNode(nextPorts);
        const nextPresentations = edges ? resolveEdgePresentations(nextBaseline, edges) : undefined;
        const nextGeometries = nextPresentations
          ? createEdgeGeometries(nextBaseline, nextPorts, nextPresentations, nextPortsByNode)
          : undefined;
        const journal = new DomMutationJournal();
        let dom: ReturnType<typeof renderReset>;
        let nextEdgeEndpoints = new Map<string, SVGCircleElement>();
        try {
          dom = renderReset(
            nextBaseline,
            document,
            edgesLayer,
            nodesLayer,
            interactionLayer,
            nextPorts,
            nextPortsByNode,
            journal,
            nodeContent,
            nextGeometries,
          );
          if (acceptedSession) {
            applyViewportTransform(acceptedSession.viewport, journal, targetMatrix);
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
              const nextNodesById = new Map(nextBaseline.nodes.map((node) => [node.id, node]));
              const nextEdgesById = new Map(nextBaseline.edges.map((edge) => [edge.id, edge]));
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
              );
            }
          }
        } catch (error) {
          const rollbackErrors = journal.rollback();
          if (rollbackErrors.length > 0) {
            projectionOutOfSync = true;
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
          acceptedSession?.selection.nodeIds,
          acceptedSession?.selection.edgeIds,
          nextEdgeEndpoints,
        );
        projectionOutOfSync = false;
        observedResizeError = undefined;
      } else {
        const capturedCommit = acceptedUpdate.commit;
        if (projectionOutOfSync) throwProjectionOutOfSync(capturedCommit.before.revision);
        const targetMatrix = readTargetMatrix(target, 'TARGET_UNAVAILABLE');
        const session = acceptedSession;
        const nextBaseline = capturedCommit.after;
        const afterNodesById = new Map(nextBaseline.nodes.map((node) => [node.id, node]));
        const afterEdgesById = new Map(nextBaseline.edges.map((edge) => [edge.id, edge]));
        const nextPorts = acceptPortSnapshot(update.ports, nextBaseline, afterNodesById);
        const nextPortsByNode = buildPortsByNode(nextPorts);
        validateCommitAgainstBaseline(capturedCommit, baselineSnapshot, session, afterNodesById, afterEdgesById);
        const nextInteraction = isInteractionCompatibleWithDocument(acceptedInteraction, nextBaseline, nextPorts, {
          nodesById: afterNodesById,
          edgesById: afterEdgesById,
          portsByNode: nextPortsByNode,
        })
          ? acceptedInteraction
          : null;

        const changedNodeIds = new Set<NodeId>();
        const changedEdgeIds = new Set<EdgeId>();
        for (const change of acceptedUpdate.commit.changeSet.changes) {
          if (change.entity === 'node') changedNodeIds.add(change.id);
          else changedEdgeIds.add(change.id);
        }
        const portChangedNodeIds = collectPortChangedNodeIds(projectionIndex.portsByNode, nextPortsByNode);
        const restoredDragNodeIds = new Set<NodeId>();
        if (acceptedInteraction?.type === 'node-drag' && nextInteraction === null) {
          for (const candidate of acceptedInteraction.nodes) {
            if (!changedNodeIds.has(candidate.nodeId) && afterNodesById.has(candidate.nodeId)) {
              restoredDragNodeIds.add(candidate.nodeId);
            }
          }
        }
        const dirtyVisualNodeIds = new Set<NodeId>([...changedNodeIds, ...portChangedNodeIds, ...restoredDragNodeIds]);

        const nextDragPositions =
          nextInteraction?.type === 'node-drag'
            ? new Map<NodeId, Point>(nextInteraction.nodes.map((candidate) => [candidate.nodeId, candidate.position]))
            : undefined;
        const effectiveAfterNode = (id: NodeId): CanvasNode | undefined => {
          const base = afterNodesById.get(id);
          if (!base) return undefined;
          const dragged = nextDragPositions?.get(id);
          return dragged ? { ...base, position: dragged } : base;
        };

        const lanePlan = planCommitLaneChanges(projectionIndex, acceptedUpdate.commit.changeSet.changes);
        const dirtyEdgeIds = new Set<EdgeId>();
        for (const id of changedEdgeIds) {
          if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
        }
        for (const id of lanePlan.affectedEdgeIds) {
          if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
        }
        for (const id of collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyVisualNodeIds)) {
          if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
        }

        const nextPresentations =
          edges && baselineSnapshot && acceptedEdgePresentations
            ? resolveIncrementalEdgePresentations(
                acceptedEdgePresentations,
                acceptedUpdate.commit.changeSet.changes,
                edges,
              ).presentations
            : undefined;
        const combinedLanes = createOverlayLookup(
          projectionIndex.laneInfo,
          lanePlan.updatedLanes,
          lanePlan.removedEdgeIds,
        );

        const dirtyEdgeGeometries =
          nextPresentations && baselineSnapshot
            ? createEdgeGeometriesForIds(
                dirtyEdgeIds,
                (id) => afterEdgesById.get(id),
                effectiveAfterNode,
                nextPorts,
                nextPortsByNode,
                nextPresentations,
                combinedLanes,
              )
            : undefined;
        const geometriesOverlay: EdgeGeometries | undefined =
          dirtyEdgeGeometries && acceptedEdgeGeometries
            ? createOverlayLookup(acceptedEdgeGeometries, dirtyEdgeGeometries, lanePlan.removedEdgeIds)
            : dirtyEdgeGeometries;

        let domDelta: ReturnType<typeof applyCommit>;
        let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
        let nextPreviewEl = projectionIndex.connectionPreviewElement;
        let nextBoxEl = projectionIndex.boxSelectionElement;
        let nextTransientOverlayEl = projectionIndex.transientOverlayElement;
        try {
          domDelta = applyCommit({
            commit: capturedCommit,
            document,
            edgesLayer,
            nodesLayer,
            interactionLayer,
            ports: nextPorts,
            portsByNode: nextPortsByNode,
            projectionIndex,
            nodeContent,
            dirtyEdgeGeometries,
            dirtyEdgeIds,
            dirtyTargetNodeIds: dirtyVisualNodeIds,
            restoredDragNodeIds,
            effectiveAfterNode,
            afterEdgesById,
            completeProjection: (journal, delta) => {
              if (!session) return;
              const resolveNodeEl = (id: NodeId): SVGElement | undefined =>
                delta.addedNodes.get(id) ??
                (delta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id));
              const resolveEdgeEl = (id: EdgeId): SVGElement | undefined =>
                delta.addedEdges.get(id) ??
                (delta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id));
              applyViewportTransform(createEffectiveSession(session, nextInteraction).viewport, journal, targetMatrix);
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
              nextEdgeEndpoints = syncEdgeEndpoints(
                effectiveAfterNode,
                (id) => afterEdgesById.get(id),
                nextPorts,
                nextPortsByNode,
                session,
                nextInteraction,
                document,
                interactionLayer,
                nextEdgeEndpoints,
                firstLiveElement(interactionLayer, nextPreviewEl, nextBoxEl, nextTransientOverlayEl),
                journal,
                geometriesOverlay,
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
                  );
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
            },
          });
        } catch (error) {
          if (error instanceof ProjectionRollbackError) projectionOutOfSync = true;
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
        projectionIndex.connectionPreviewElement = nextPreviewEl;
        projectionIndex.boxSelectionElement = nextBoxEl;
        projectionIndex.transientOverlayElement = nextTransientOverlayEl;
        projectionIndex.reconnectingEdgeId =
          nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null;
        projectionIndex.applyCommitDelta(
          acceptedUpdate.commit.changeSet.changes,
          domDelta,
          lanePlan,
          nextPorts,
          nextPortsByNode,
          nextInteraction?.type === 'node-drag' ? nextInteraction : null,
          dirtyVisualNodeIds,
          dirtyEdgeIds,
          acceptedEdgeGeometries,
        );
      }
    },
    updateSession(snapshot: SessionSnapshot): void {
      assertActive();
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
      const nextInteraction =
        acceptedInteraction?.type === 'viewport-pan' &&
        (accepted.viewport.x !== acceptedInteraction.baseViewport.x ||
          accepted.viewport.y !== acceptedInteraction.baseViewport.y ||
          accepted.viewport.zoom !== acceptedInteraction.baseViewport.zoom)
          ? null
          : acceptedInteraction;
      const journal = new DomMutationJournal();
      let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
      try {
        applyViewportTransform(createEffectiveSession(accepted, nextInteraction).viewport, journal);
        applySelectionDelta(
          projectionIndex.selectedNodeIds,
          projectionIndex.selectedEdgeIds,
          accepted.selection.nodeIds,
          accepted.selection.edgeIds,
          (id) => projectionIndex.nodeElements.get(id),
          (id) => projectionIndex.edgeElements.get(id),
          journal,
        );
        nextEdgeEndpoints = syncEdgeEndpoints(
          projectionIndex.getEffectiveNode,
          (id) => projectionIndex.baselineEdges.get(id),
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
        );
      } catch (error) {
        const rollbackErrors = journal.rollback();
        if (rollbackErrors.length > 0) {
          projectionOutOfSync = true;
          throw new ProjectionRollbackError([error, ...rollbackErrors]);
        }
        throw error;
      }
      acceptedSession = accepted;
      acceptedInteraction = nextInteraction;
      projectionIndex.edgeEndpointElements = nextEdgeEndpoints;
      projectionIndex.setSelection(accepted.selection.nodeIds, accepted.selection.edgeIds);
    },
    updateInteraction(projection: InteractionProjection | null): void {
      assertActive();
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
      const previous = acceptedInteraction;
      const worldChanged = previous !== accepted && (previous?.type === 'node-drag' || accepted?.type === 'node-drag');

      const dirtyNodeIds = worldChanged
        ? collectDirtyDragNodeIds(previous, accepted, projectionIndex.baselineNodes)
        : new Set<NodeId>();
      const dirtyEdgeIds =
        dirtyNodeIds.size > 0 ? collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyNodeIds) : new Set<EdgeId>();

      const nextDragPositions =
        accepted?.type === 'node-drag'
          ? new Map<NodeId, Point>(accepted.nodes.map((candidate) => [candidate.nodeId, candidate.position]))
          : undefined;
      const nextEffectiveNode = (id: NodeId): CanvasNode | undefined => {
        const base = projectionIndex.baselineNodes.get(id);
        if (!base) return undefined;
        const dragged = nextDragPositions?.get(id);
        return dragged ? { ...base, position: dragged } : base;
      };

      const dirtyEdgeGeometries =
        worldChanged && acceptedEdgePresentations && dirtyEdgeIds.size > 0
          ? createEdgeGeometriesForIds(
              dirtyEdgeIds,
              (id) => projectionIndex.baselineEdges.get(id),
              nextEffectiveNode,
              acceptedPorts,
              projectionIndex.portsByNode,
              acceptedEdgePresentations,
              projectionIndex.laneInfo,
            )
          : undefined;
      const dirtyEdgeElements = dirtyEdgeGeometries
        ? prepareRoutedEdgeElements(document, dirtyEdgeGeometries)
        : undefined;
      const geometriesOverlay: EdgeGeometries | undefined =
        dirtyEdgeGeometries && acceptedEdgeGeometries
          ? createOverlayLookup(acceptedEdgeGeometries, dirtyEdgeGeometries)
          : acceptedEdgeGeometries;

      const journal = new DomMutationJournal();
      let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
      let nextPreviewEl = projectionIndex.connectionPreviewElement;
      let nextBoxEl = projectionIndex.boxSelectionElement;
      let nextTransientOverlayEl = projectionIndex.transientOverlayElement;
      try {
        applyViewportTransform(createEffectiveSession(acceptedSession, accepted).viewport, journal);
        if (worldChanged && dirtyNodeIds.size > 0) {
          updateDirtyDragConnectionTargets(
            dirtyNodeIds,
            nextEffectiveNode,
            document,
            acceptedPorts,
            projectionIndex.portsByNode,
            projectionIndex.connectionTargetElements,
            journal,
          );
          applyDirtyNodeDragProjection(
            dirtyNodeIds,
            dirtyEdgeIds,
            nextEffectiveNode,
            (id) => projectionIndex.baselineEdges.get(id),
            projectionIndex.nodeElements,
            projectionIndex.edgeElements,
            document,
            acceptedPorts,
            projectionIndex.portsByNode,
            journal,
            acceptedEdgePresentations !== undefined,
          );
          if (dirtyEdgeElements) {
            applyRoutedEdgeElements(dirtyEdgeElements, projectionIndex.edgeElements, journal);
          }
        }

        const hadPreview = previous?.type === 'connection-preview' || previous?.type === 'edge-reconnection';
        const hasNextPreview = accepted?.type === 'connection-preview' || accepted?.type === 'edge-reconnection';
        if (hadPreview && !hasNextPreview) {
          nextPreviewEl = clearConnectionPreview(nextPreviewEl, interactionLayer, journal);
        }
        if (previous?.type === 'edge-reconnection' || accepted?.type === 'edge-reconnection') {
          setReconnectingEdge(
            projectionIndex.reconnectingEdgeId,
            accepted?.type === 'edge-reconnection' ? accepted.edgeId : null,
            (id) => projectionIndex.edgeElements.get(id),
            journal,
          );
        }
        if (previous?.type === 'box-selection' && accepted?.type !== 'box-selection') {
          nextBoxEl = clearBoxSelection(nextBoxEl, interactionLayer, journal);
        }
        if (previous?.type === 'transient-overlay' && accepted?.type !== 'transient-overlay') {
          nextTransientOverlayEl = clearTransientOverlay(nextTransientOverlayEl, interactionLayer, journal);
        }

        const endpointsAffected =
          acceptedSession.selection.edgeIds.length > 0 &&
          (showsEdgeEndpoints(previous) !== showsEdgeEndpoints(accepted) ||
            (worldChanged && acceptedSession.selection.edgeIds.some((edgeId) => dirtyEdgeIds.has(edgeId))));
        if (endpointsAffected) {
          nextEdgeEndpoints = syncEdgeEndpoints(
            nextEffectiveNode,
            (id) => projectionIndex.baselineEdges.get(id),
            acceptedPorts,
            projectionIndex.portsByNode,
            acceptedSession,
            accepted,
            document,
            interactionLayer,
            nextEdgeEndpoints,
            firstLiveElement(interactionLayer, nextPreviewEl, nextBoxEl, nextTransientOverlayEl),
            journal,
            geometriesOverlay,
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
            );
            break;
          case 'box-selection':
            nextBoxEl = applyBoxSelection(accepted, interactionLayer, nextBoxEl, journal);
            break;
          case 'transient-overlay':
            nextTransientOverlayEl = applyTransientOverlay(accepted, interactionLayer, nextTransientOverlayEl, journal);
            break;
        }
      } catch (error) {
        const rollbackErrors = journal.rollback();
        if (rollbackErrors.length > 0) {
          projectionOutOfSync = true;
          throw new ProjectionRollbackError([error, ...rollbackErrors]);
        }
        throw error;
      }

      acceptedInteraction = accepted;
      projectionIndex.edgeEndpointElements = nextEdgeEndpoints;
      projectionIndex.connectionPreviewElement = nextPreviewEl;
      projectionIndex.boxSelectionElement = nextBoxEl;
      projectionIndex.transientOverlayElement = nextTransientOverlayEl;
      projectionIndex.reconnectingEdgeId = accepted?.type === 'edge-reconnection' ? accepted.edgeId : null;
      if (worldChanged) {
        if (acceptedEdgeGeometries && dirtyEdgeGeometries) {
          for (const [id, geometry] of dirtyEdgeGeometries) acceptedEdgeGeometries.set(id, geometry);
        }
        projectionIndex.applyDragDelta(
          accepted?.type === 'node-drag' ? accepted : null,
          dirtyNodeIds,
          dirtyEdgeIds,
          acceptedPorts,
          acceptedEdgeGeometries,
        );
      }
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
        getEdge: (id) => projectionIndex.baselineEdges.get(id),
        nodeSpatial: projectionIndex.nodeSpatial,
        edgeSpatial: projectionIndex.edgeSpatial,
        portSnapshot: acceptedPorts,
        portsByNode: projectionIndex.portsByNode,
        sessionSnapshot: createEffectiveSession(acceptedSession, acceptedInteraction),
        edgeHitTolerance,
        connectionAnchorHitTolerance,
        edgeGeometries: acceptedEdgeGeometries,
        includeEdgeEndpoints: showsEdgeEndpoints(acceptedInteraction),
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
      if (target.ownerDocument.activeElement !== target) {
        throw new SvgRendererError('TARGET_UNAVAILABLE', 'SVG Renderer Target could not receive Focus.');
      }
    },
    dispose(): Promise<void> {
      if (disposePromise) return disposePromise;
      disposed = true;
      inputQueue.length = 0;
      inputListeners.clear();
      disposePromise = Promise.resolve().then(() => {
        const cleanupErrors: unknown[] = [];
        for (const pointerId of Array.from(capturedPointerIds)) {
          attemptCleanup(cleanupErrors, () => releaseNativePointerCapture(target, pointerId, capturedPointerIds));
        }
        activePointerIds.clear();
        for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) {
          attemptCleanup(cleanupErrors, () => target.removeEventListener(type, handlePointer));
        }
        attemptCleanup(cleanupErrors, () => target.removeEventListener('lostpointercapture', handleLostPointerCapture));
        attemptCleanup(cleanupErrors, () => target.removeEventListener('wheel', handleWheel));
        attemptCleanup(cleanupErrors, () => target.removeEventListener('keydown', handleKeyboard));
        attemptCleanup(cleanupErrors, () => target.removeEventListener('keyup', handleKeyboard));
        attemptCleanup(cleanupErrors, () => target.removeEventListener('contextmenu', handleContextMenu));
        attemptCleanup(cleanupErrors, () => target.removeEventListener('focus', handleFocus));
        attemptCleanup(cleanupErrors, () => target.removeEventListener('blur', handleFocus));
        attemptCleanup(cleanupErrors, () => resizeObserver.disconnect());
        attemptCleanup(cleanupErrors, () => projection.remove());
        if (addedTabIndex) attemptCleanup(cleanupErrors, () => target.removeAttribute('tabindex'));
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
  baselineNodes: ReadonlyMap<NodeId, CanvasNode>,
): Set<NodeId> {
  const prevPositions = new Map<NodeId, Point>();
  if (previous?.type === 'node-drag') {
    for (const candidate of previous.nodes) prevPositions.set(candidate.nodeId, candidate.position);
  }
  const nextPositions = new Map<NodeId, Point>();
  if (next?.type === 'node-drag') {
    for (const candidate of next.nodes) nextPositions.set(candidate.nodeId, candidate.position);
  }
  const dirty = new Set<NodeId>();
  for (const [id, prevPos] of prevPositions) {
    const nextPos = nextPositions.get(id) ?? baselineNodes.get(id)?.position;
    if (!nextPos || prevPos.x !== nextPos.x || prevPos.y !== nextPos.y) dirty.add(id);
  }
  for (const [id, nextPos] of nextPositions) {
    const prevPos = prevPositions.get(id) ?? baselineNodes.get(id)?.position;
    if (!prevPos || prevPos.x !== nextPos.x || prevPos.y !== nextPos.y) dirty.add(id);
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

function createEffectiveSession(baseline: SessionSnapshot, interaction: InteractionProjection | null): SessionSnapshot {
  if (interaction?.type !== 'viewport-pan') return baseline;
  return {
    selection: baseline.selection,
    viewport: interaction.viewport,
  };
}
