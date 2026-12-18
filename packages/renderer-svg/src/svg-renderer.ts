import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasSnapshot } from '@nodebraid/kernel';
import type { PortSnapshot } from '@nodebraid/port-api';
import {
  RendererError,
  type CanvasRenderer,
  type InputDisposition,
  type RendererCursor,
  type RendererDocumentUpdate,
  type RendererInput,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type ScreenPoint,
} from '@nodebraid/renderer-api';
import type { SessionSnapshot } from '@nodebraid/session-api';

import type { SvgRendererConfig } from './contracts';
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
import {
  acceptPortSnapshot,
  acceptRendererDocumentUpdate,
  acceptSessionSnapshot,
  validateSessionSnapshot,
} from './renderer-state';
import { normalizeInputPolicies, validateConfig } from './svg-config';
import {
  applyCommit,
  applyBoxSelection,
  applyConnectionPreview,
  applyEdgeReconnectionPreview,
  applyNodeDragProjection,
  applyTransientOverlay,
  clearConnectionPreview,
  clearBoxSelection,
  clearTransientOverlay,
  createSvgElement,
  DomMutationJournal,
  ProjectionRollbackError,
  renderReset,
  setElementAttribute,
  setReconnectingEdge,
  setSelected,
  showsEdgeEndpoints,
  syncConnectionTargets,
  syncEdgeEndpoints,
  validateCommitPreflight,
} from './svg-projection';
import { acceptInteractionProjection, isInteractionCompatibleWithDocument } from './interaction-projection';
import { SvgRendererError } from './svg-renderer-error';
import { createNodeContentBuilder } from './node-content';
import { type AffineMatrix, formatSvgMatrix, readTargetMatrix } from './target-mapping';
import {
  createEdgeGeometries,
  resolveEdgePresentations,
  type EdgeGeometries,
  type EdgePresentations,
} from './edge-geometry';
import { applyRoutedEdgeElements, prepareRoutedEdgeElements } from './edge-projection';

const targetReservations = new WeakSet<SVGSVGElement>();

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

  let disposed = false;
  let updatingProjection = false;
  let acceptedSession: SessionSnapshot | undefined;
  let acceptedInteraction: InteractionProjection | null = null;
  let baselineSnapshot: CanvasSnapshot | undefined;
  let acceptedPorts: PortSnapshot | undefined;
  let acceptedEdgePresentations: EdgePresentations | undefined;
  let acceptedEdgeGeometries: EdgeGeometries | undefined;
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

  const applySession = (
    snapshot: SessionSnapshot,
    journal?: DomMutationJournal,
    acceptedTargetMatrix?: AffineMatrix,
  ): void => {
    const { x, y, zoom } = snapshot.viewport;
    const localToUser = acceptedTargetMatrix ?? readTargetMatrix(target, 'TARGET_UNAVAILABLE');
    const selectedNodeIds = new Set<string>(snapshot.selection.nodeIds);
    const selectedEdgeIds = new Set<string>(snapshot.selection.edgeIds);
    for (const node of nodesLayer.children) {
      setSelected(node as SVGElement, selectedNodeIds.has(node.getAttribute('data-nodebraid-node-id') ?? ''), journal);
    }
    for (const edge of edgesLayer.querySelectorAll<SVGLineElement>('[data-nodebraid-edge-id]')) {
      setSelected(edge, selectedEdgeIds.has(edge.getAttribute('data-nodebraid-edge-id') ?? ''), journal);
    }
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

  const applyInteractionProjection = (
    previous: InteractionProjection | null,
    next: InteractionProjection | null,
    baseline: CanvasSnapshot,
    ports: PortSnapshot,
    session: SessionSnapshot,
    journal: DomMutationJournal,
    targetMatrix?: AffineMatrix,
    presentations = acceptedEdgePresentations,
    preparedGeometries?: EdgeGeometries,
    afterCommit = false,
  ): EdgeGeometries | undefined => {
    const geometryErrorCode = afterCommit ? 'INVALID_DOCUMENT_UPDATE' : 'INVALID_INTERACTION_PROJECTION';
    const worldChanged = previous !== next && (previous?.type === 'node-drag' || next?.type === 'node-drag');
    const recompute = presentations !== undefined && preparedGeometries === undefined && worldChanged;
    const effective = createEffectiveSnapshot(baseline, next);
    const geometries =
      preparedGeometries ??
      (recompute ? createEdgeGeometries(effective, ports, presentations!, geometryErrorCode) : acceptedEdgeGeometries);
    const edgeElements = recompute ? prepareRoutedEdgeElements(document, geometries!) : undefined;
    applySession(session, journal, targetMatrix);
    if (previous?.type === 'node-drag') {
      applyNodeDragProjection(
        {
          type: 'node-drag',
          nodes: baseline.nodes.map((node) => ({
            nodeId: node.id,
            basePosition: node.position,
            position: node.position,
          })),
        },
        baseline,
        edgesLayer,
        nodesLayer,
        ports,
        journal,
        presentations !== undefined,
      );
    }
    const hadPreview = previous?.type === 'connection-preview' || previous?.type === 'edge-reconnection';
    const hasNextPreview = next?.type === 'connection-preview' || next?.type === 'edge-reconnection';
    if (hadPreview && !hasNextPreview) {
      clearConnectionPreview(interactionLayer);
    }
    if (previous?.type === 'edge-reconnection' || next?.type === 'edge-reconnection') {
      setReconnectingEdge(edgesLayer, next?.type === 'edge-reconnection' ? next.edgeId : null, journal);
    }
    if (previous?.type === 'box-selection' && next?.type !== 'box-selection') {
      clearBoxSelection(interactionLayer);
    }
    if (previous?.type === 'transient-overlay' && next?.type !== 'transient-overlay') {
      clearTransientOverlay(interactionLayer);
    }
    if (worldChanged || (afterCommit && next?.type === 'node-drag')) {
      syncConnectionTargets(effective.nodes, document, interactionLayer, ports, journal);
    }
    syncEdgeEndpoints(effective, ports, session, next, document, interactionLayer, journal, geometries);
    switch (next?.type) {
      case 'node-drag':
        applyNodeDragProjection(next, baseline, edgesLayer, nodesLayer, ports, journal, presentations !== undefined);
        break;
      case 'viewport-pan':
        applySession({ selection: session.selection, viewport: next.viewport }, journal, targetMatrix);
        break;
      case 'connection-preview':
        applyConnectionPreview(next, baseline, ports, interactionLayer, journal, edges?.previewPath, geometryErrorCode);
        break;
      case 'edge-reconnection':
        applyEdgeReconnectionPreview(
          next,
          baseline,
          ports,
          interactionLayer,
          journal,
          presentations?.get(next.edgeId)?.path ?? edges?.previewPath,
          geometryErrorCode,
        );
        break;
      case 'box-selection':
        applyBoxSelection(next, interactionLayer, journal);
        break;
      case 'transient-overlay':
        applyTransientOverlay(next, interactionLayer, journal);
        break;
    }
    if (edgeElements) applyRoutedEdgeElements(edgeElements, edgesLayer, journal);
    return geometries;
  };

  const refreshProjectionMapping = (): AffineMatrix => {
    assertProjectionSynchronized();
    const targetMatrix = readTargetMatrix(target, 'TARGET_UNAVAILABLE');
    if (!acceptedSession) return targetMatrix;
    const journal = new DomMutationJournal(edgesLayer, nodesLayer);
    try {
      applySession(createEffectiveSession(acceptedSession, acceptedInteraction), journal, targetMatrix);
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
      if (disposed || !acceptedSession || projectionOutOfSync) return;
      const journal = new DomMutationJournal(edgesLayer, nodesLayer);
      try {
        applySession(createEffectiveSession(acceptedSession, acceptedInteraction), journal);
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
      try {
        const acceptedUpdate = acceptRendererDocumentUpdate(update);
        assertActive();
        assertNoObservedResizeError();
        if (acceptedUpdate.type === 'reset') {
          const nextBaseline = acceptedUpdate.snapshot;
          if (acceptedSession) validateSessionSnapshot(acceptedSession, nextBaseline);
          const targetMatrix = readTargetMatrix(target, 'TARGET_UNAVAILABLE');
          const nextPorts = acceptPortSnapshot(update.ports, nextBaseline);
          assertActive();
          const nextPresentations = edges ? resolveEdgePresentations(nextBaseline, edges, assertActive) : undefined;
          const nextGeometries = nextPresentations
            ? createEdgeGeometries(nextBaseline, nextPorts, nextPresentations)
            : undefined;
          try {
            renderReset(
              nextBaseline,
              document,
              edgesLayer,
              nodesLayer,
              interactionLayer,
              nextPorts,
              nodeContent,
              nextGeometries,
              (journal) => {
                if (acceptedSession) {
                  applySession(acceptedSession, journal, targetMatrix);
                  syncEdgeEndpoints(
                    nextBaseline,
                    nextPorts,
                    acceptedSession,
                    null,
                    document,
                    interactionLayer,
                    journal,
                    nextGeometries,
                  );
                }
              },
            );
          } catch (error) {
            if (error instanceof ProjectionRollbackError) projectionOutOfSync = true;
            throw error;
          }
          baselineSnapshot = nextBaseline;
          acceptedPorts = nextPorts;
          acceptedEdgePresentations = nextPresentations;
          acceptedEdgeGeometries = nextGeometries;
          acceptedInteraction = null;
          projectionOutOfSync = false;
          observedResizeError = undefined;
        } else {
          const capturedCommit = acceptedUpdate.commit;
          if (projectionOutOfSync) throwProjectionOutOfSync(capturedCommit.before.revision);
          const session = acceptedSession;
          validateCommitPreflight(capturedCommit, baselineSnapshot, session);
          const targetMatrix = readTargetMatrix(target, 'TARGET_UNAVAILABLE');
          const nextBaseline = capturedCommit.after;
          const nextPorts = acceptPortSnapshot(update.ports, nextBaseline);
          assertActive();
          const nextPresentations = edges ? resolveEdgePresentations(nextBaseline, edges, assertActive) : undefined;
          const nextInteraction = isInteractionCompatibleWithDocument(acceptedInteraction, nextBaseline, nextPorts)
            ? acceptedInteraction
            : null;
          const nextGeometries = nextPresentations
            ? createEdgeGeometries(createEffectiveSnapshot(nextBaseline, nextInteraction), nextPorts, nextPresentations)
            : undefined;
          try {
            applyCommit(
              capturedCommit,
              baselineSnapshot,
              document,
              edgesLayer,
              nodesLayer,
              interactionLayer,
              nextPorts,
              nodeContent,
              nextGeometries,
              (journal) => {
                if (session) {
                  applyInteractionProjection(
                    acceptedInteraction,
                    nextInteraction,
                    nextBaseline,
                    nextPorts,
                    session,
                    journal,
                    targetMatrix,
                    nextPresentations,
                    nextGeometries,
                    true,
                  );
                }
              },
            );
          } catch (error) {
            if (error instanceof ProjectionRollbackError) projectionOutOfSync = true;
            throw error;
          }
          baselineSnapshot = nextBaseline;
          acceptedPorts = nextPorts;
          acceptedEdgePresentations = nextPresentations;
          acceptedEdgeGeometries = nextGeometries;
          acceptedInteraction = nextInteraction;
        }
      } finally {
        updatingProjection = false;
      }
    },
    updateSession(snapshot: SessionSnapshot): void {
      assertActive();
      assertNotUpdatingProjection();
      updatingProjection = true;
      try {
        assertNoObservedResizeError();
        assertProjectionSynchronized();
        if (!baselineSnapshot || !acceptedPorts) {
          throw new RendererError('INVALID_SESSION_SNAPSHOT', 'SVG Renderer Session requires a Document Baseline.', {
            issue: 'DOCUMENT_BASELINE_MISSING',
          });
        }
        const accepted = acceptSessionSnapshot(snapshot, baselineSnapshot);
        assertActive();
        const nextInteraction =
          acceptedInteraction?.type === 'viewport-pan' &&
          (accepted.viewport.x !== acceptedInteraction.baseViewport.x ||
            accepted.viewport.y !== acceptedInteraction.baseViewport.y ||
            accepted.viewport.zoom !== acceptedInteraction.baseViewport.zoom)
            ? null
            : acceptedInteraction;
        const journal = new DomMutationJournal(edgesLayer, nodesLayer, interactionLayer);
        let nextGeometries: EdgeGeometries | undefined;
        try {
          nextGeometries = applyInteractionProjection(
            acceptedInteraction,
            nextInteraction,
            baselineSnapshot,
            acceptedPorts,
            accepted,
            journal,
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
        acceptedEdgeGeometries = nextGeometries;
      } finally {
        updatingProjection = false;
      }
    },
    updateInteraction(projection: InteractionProjection | null): void {
      assertActive();
      assertNotUpdatingProjection();
      updatingProjection = true;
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
            : acceptInteractionProjection(projection, baselineSnapshot, acceptedPorts, acceptedSession);
        assertActive();
        const journal = new DomMutationJournal(edgesLayer, nodesLayer, interactionLayer);
        let nextGeometries: EdgeGeometries | undefined;
        try {
          nextGeometries = applyInteractionProjection(
            acceptedInteraction,
            accepted,
            baselineSnapshot,
            acceptedPorts,
            acceptedSession,
            journal,
          );
        } catch (error) {
          const rollbackErrors = journal.rollback();
          if (rollbackErrors.length > 0) {
            projectionOutOfSync = true;
            throw new ProjectionRollbackError([error, ...rollbackErrors]);
          }
          throw error;
        }
        acceptedInteraction = accepted;
        acceptedEdgeGeometries = nextGeometries;
      } finally {
        updatingProjection = false;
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
      return hitTestProjection(
        point,
        target,
        createEffectiveSnapshot(baselineSnapshot, acceptedInteraction),
        acceptedPorts,
        createEffectiveSession(acceptedSession, acceptedInteraction),
        edgeHitTolerance,
        connectionAnchorHitTolerance,
        acceptedEdgeGeometries,
        showsEdgeEndpoints(acceptedInteraction),
      );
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

function createEffectiveSnapshot(baseline: CanvasSnapshot, interaction: InteractionProjection | null): CanvasSnapshot {
  if (interaction?.type !== 'node-drag') return baseline;
  const candidates = new Map(interaction.nodes.map((candidate) => [candidate.nodeId, candidate.position]));
  return {
    revision: baseline.revision,
    nodes: baseline.nodes.map((node) => {
      const position = candidates.get(node.id);
      return position ? { ...node, position } : node;
    }),
    edges: baseline.edges,
  };
}

function createEffectiveSession(session: SessionSnapshot, interaction: InteractionProjection | null): SessionSnapshot {
  return interaction?.type === 'viewport-pan'
    ? { selection: session.selection, viewport: interaction.viewport }
    : session;
}
