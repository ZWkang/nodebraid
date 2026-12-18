import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Point } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import {
  RendererError,
  type CanvasRenderer,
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
import {
  buildProjectionSnapshot,
  captureOverlayAnchorTarget,
  projectionSnapshotsEqual,
  resolveOverlayGeometryValue,
  sessionSnapshotsEqual,
} from './overlay-geometry';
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
  translateEdgeForDrag,
  updateDirtyDragConnectionTargets,
  validateCommitAgainstBaseline,
} from './svg-projection';
import { SvgRendererError } from './svg-renderer-error';
import { type AffineMatrix, formatSvgMatrix, readTargetMatrix, readTargetMetrics } from './target-mapping';

const targetReservations = new WeakSet<SVGSVGElement>();
const emptyIdSet: ReadonlySet<string> = new Set();

export function createSvgRenderer(config: Readonly<SvgRendererConfig>): CanvasRenderer {
  const { target, edgeHitTolerance, connectionAnchorHitTolerance, createNodeContent, edges } = validateConfig(config);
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

  const addedTabIndex = !target.hasAttribute('tabindex');
  const hadInlineStyleAttribute = target.hasAttribute('style');
  const initialInlineCursor = target.style.getPropertyValue('cursor');
  const initialInlineCursorPriority = target.style.getPropertyPriority('cursor');
  let cursorModified = false;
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

  const projectionIndex = new SvgProjectionIndex();
  let disposed = false;
  let updatingProjection = false;
  let acceptedSession: SessionSnapshot | undefined;
  let acceptedInteraction: InteractionProjection | null = null;
  let baselineSnapshot: CanvasSnapshot | undefined;
  let acceptedPorts: PortSnapshot | undefined;
  let acceptedEdgePresentations: EdgePresentations | undefined;
  let acceptedEdgeGeometries: Map<EdgeId, EdgeGeometry> | undefined;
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
    const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
    if (!acceptedSession || !baselineSnapshot) return targetMetrics.matrix;
    const nextSnapshot = buildProjectionSnapshot(
      baselineSnapshot,
      acceptedSession,
      acceptedInteraction,
      targetMetrics.size,
    );
    const journal = new DomMutationJournal();
    try {
      applyViewportTransform(
        createEffectiveSession(acceptedSession, acceptedInteraction).viewport,
        journal,
        targetMetrics.matrix,
      );
    } catch (error) {
      const rollbackErrors = journal.rollback();
      if (rollbackErrors.length > 0) {
        projectionOutOfSync = true;
        throw new ProjectionRollbackError([error, ...rollbackErrors]);
      }
      throw error;
    }
    if (commitProjectionSnapshot(nextSnapshot)) notifyProjectionListeners();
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

  let tabIndexApplied = false;
  let projectionAppended = false;
  let resizeObserver: ResizeObserver | undefined;
  targetReservations.add(target);
  try {
    if (addedTabIndex) {
      target.setAttribute('tabindex', '-1');
      tabIndexApplied = true;
    }
    target.append(projection);
    projectionAppended = true;
    resizeObserver = new window.ResizeObserver(() => {
      if (disposed || !acceptedSession || !baselineSnapshot || projectionOutOfSync) return;
      const journal = new DomMutationJournal();
      let snapshotChanged = false;
      try {
        const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
        const nextSnapshot = buildProjectionSnapshot(
          baselineSnapshot,
          acceptedSession,
          acceptedInteraction,
          targetMetrics.size,
        );
        applyViewportTransform(
          createEffectiveSession(acceptedSession, acceptedInteraction).viewport,
          journal,
          targetMetrics.matrix,
        );
        if (isTargetUnavailableError(observedResizeError)) observedResizeError = undefined;
        snapshotChanged = commitProjectionSnapshot(nextSnapshot);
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
    if (projectionAppended) attemptCleanup(rollbackErrors, () => projection.remove());
    if (tabIndexApplied) attemptCleanup(rollbackErrors, () => target.removeAttribute('tabindex'));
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
        const acceptedUpdate = acceptRendererDocumentUpdate(update);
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
          const nextSnapshot = acceptedSession
            ? buildProjectionSnapshot(nextBaseline, acceptedSession, null, targetMetrics.size)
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
              applyViewportTransform(acceptedSession.viewport, journal, targetMetrics.matrix);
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
            nextPresentations,
            acceptedSession?.selection.nodeIds,
            acceptedSession?.selection.edgeIds,
            nextEdgeEndpoints,
          );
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
          const afterNodesById = new Map(nextBaseline.nodes.map((node) => [node.id, node]));
          const afterEdgesById = new Map(nextBaseline.edges.map((edge) => [edge.id, edge]));
          validateCommitAgainstBaseline(capturedCommit, baselineSnapshot, session, afterNodesById, afterEdgesById);
          const targetMetrics = readTargetMetrics(target, 'TARGET_UNAVAILABLE');
          const nextPorts = acceptPortSnapshot(update.ports, nextBaseline, afterNodesById);
          assertActive();
          const nextPortsByNode = buildPortsByNode(nextPorts);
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
          const dirtyVisualNodeIds = new Set<NodeId>([
            ...changedNodeIds,
            ...portChangedNodeIds,
            ...restoredDragNodeIds,
          ]);

          const nextDragCandidates =
            nextInteraction?.type === 'node-drag'
              ? new Map(nextInteraction.nodes.map((candidate) => [candidate.nodeId, candidate]))
              : undefined;
          const effectiveAfterNode = (id: NodeId): CanvasNode | undefined => {
            const base = afterNodesById.get(id);
            if (!base) return undefined;
            const dragged = nextDragCandidates?.get(id);
            return dragged ? { ...base, position: dragged.position } : base;
          };
          const effectiveAfterEdge = (id: EdgeId): CanvasEdge | undefined => {
            const base = afterEdgesById.get(id);
            if (!base) return undefined;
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
          for (const id of lanePlan.affectedEdgeIds) {
            if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          }
          for (const id of collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyVisualNodeIds)) {
            if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          }
          if (dirtyVisualNodeIds.size > 0 && projectionIndex.orthogonalAvoidEdgeIds.size > 0) {
            for (const id of projectionIndex.orthogonalAvoidEdgeIds) {
              if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
            }
          }

          const combinedLanes = createOverlayLookup(
            projectionIndex.laneInfo,
            lanePlan.updatedLanes,
            lanePlan.removedEdgeIds,
          );
          const getEffectiveAfterNodes = function* (): Iterable<CanvasNode> {
            for (const node of nextBaseline.nodes) {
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
              effectiveAfterEdge,
              completeProjection: (journal, delta) => {
                if (!session) return;
                const resolveNodeEl = (id: NodeId): SVGElement | undefined =>
                  delta.addedNodes.get(id) ??
                  (delta.removedNodeIds.has(id) ? undefined : projectionIndex.nodeElements.get(id));
                const resolveEdgeEl = (id: EdgeId): SVGElement | undefined =>
                  delta.replacedEdges.get(id) ??
                  delta.addedEdges.get(id) ??
                  (delta.removedEdgeIds.has(id) ? undefined : projectionIndex.edgeElements.get(id));
                applyViewportTransform(
                  createEffectiveSession(session, nextInteraction).viewport,
                  journal,
                  targetMetrics.matrix,
                );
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
                  acceptedInteraction?.type === 'connection-preview' ||
                  acceptedInteraction?.type === 'edge-reconnection';
                const hasNextPreview =
                  nextInteraction?.type === 'connection-preview' || nextInteraction?.type === 'edge-reconnection';
                if (hadPreview && !hasNextPreview) {
                  nextPreviewEl = clearConnectionPreview(nextPreviewEl, interactionLayer, journal);
                }
                if (
                  acceptedInteraction?.type === 'edge-reconnection' ||
                  nextInteraction?.type === 'edge-reconnection'
                ) {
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
                if (
                  acceptedInteraction?.type === 'transient-overlay' &&
                  nextInteraction?.type !== 'transient-overlay'
                ) {
                  nextTransientOverlayEl = clearTransientOverlay(nextTransientOverlayEl, interactionLayer, journal);
                }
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
            nextPresentations,
          );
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
        const journal = new DomMutationJournal();
        let nextEdgeEndpoints = projectionIndex.edgeEndpointElements;
        try {
          applyViewportTransform(
            createEffectiveSession(accepted, nextInteraction).viewport,
            journal,
            targetMetrics.matrix,
          );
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
          );
        } catch (error) {
          const rollbackErrors = journal.rollback();
          if (rollbackErrors.length > 0) {
            projectionOutOfSync = true;
            throw new ProjectionRollbackError([error, ...rollbackErrors]);
          }
          throw error;
        }
        const sessionChanged = !sessionSnapshotsEqual(acceptedSession, accepted);
        const interactionChanged = acceptedInteraction !== nextInteraction;
        acceptedSession = accepted;
        acceptedInteraction = nextInteraction;
        projectionIndex.edgeEndpointElements = nextEdgeEndpoints;
        projectionIndex.setSelection(accepted.selection.nodeIds, accepted.selection.edgeIds);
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
          previous !== accepted && (previous?.type === 'node-drag' || accepted?.type === 'node-drag');

        const dirtyNodeIds = worldChanged ? collectDirtyDragNodeIds(previous, accepted) : new Set<NodeId>();
        const dirtyEdgeIds =
          dirtyNodeIds.size > 0
            ? collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyNodeIds)
            : new Set<EdgeId>();
        if (dirtyNodeIds.size > 0 && projectionIndex.orthogonalAvoidEdgeIds.size > 0) {
          for (const id of projectionIndex.orthogonalAvoidEdgeIds) dirtyEdgeIds.add(id);
        }

        const nextDragCandidates =
          accepted?.type === 'node-drag'
            ? new Map(accepted.nodes.map((candidate) => [candidate.nodeId, candidate]))
            : undefined;
        const nextEffectiveNode = (id: NodeId): CanvasNode | undefined => {
          const base = projectionIndex.baselineNodes.get(id);
          if (!base) return undefined;
          const dragged = nextDragCandidates?.get(id);
          return dragged ? { ...base, position: dragged.position } : base;
        };
        const nextEffectiveEdge = (id: EdgeId): CanvasEdge | undefined => {
          const base = projectionIndex.baselineEdges.get(id);
          if (!base) return undefined;
          return nextDragCandidates ? translateEdgeForDrag(base, nextDragCandidates) : base;
        };
        const getEffectiveNodes = function* (): Iterable<CanvasNode> {
          for (const node of baselineSnapshot!.nodes) {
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
        let replacedDragEdges: Map<EdgeId, SVGElement> | undefined;
        try {
          applyViewportTransform(
            createEffectiveSession(acceptedSession, accepted).viewport,
            journal,
            targetMetrics.matrix,
          );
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
              (id) => replacedDragEdges?.get(id) ?? projectionIndex.edgeElements.get(id),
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
              nextEffectiveEdge,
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
        const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
        shouldNotify = hadInteraction || accepted !== null || snapshotChanged;
      } finally {
        updatingProjection = false;
      }
      if (shouldNotify) notifyProjectionListeners();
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
        attemptCleanup(cleanupErrors, () => projection.remove());
        if (addedTabIndex) attemptCleanup(cleanupErrors, () => target.removeAttribute('tabindex'));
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
    const nextPos = nextPositions.get(id);
    if (!nextPos || prevPos.x !== nextPos.x || prevPos.y !== nextPos.y) dirty.add(id);
  }
  for (const [id, nextPos] of nextPositions) {
    const prevPos = prevPositions.get(id);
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

function createEffectiveSession(baseline: SessionSnapshot, interaction: InteractionProjection | null): SessionSnapshot {
  if (interaction?.type !== 'viewport-pan') return baseline;
  return {
    selection: baseline.selection,
    viewport: interaction.viewport,
  };
}
