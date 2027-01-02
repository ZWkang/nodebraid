import { iterateSnapshotNodes, iterateSnapshotEdges } from '@nodebraid/kernel/internal';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CanvasEdge, CanvasNode, CanvasSnapshot, EdgeId, NodeId, Point, Size } from '@nodebraid/kernel';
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
import { commitChangesHierarchy, computeNodeHierarchy } from '@nodebraid/renderer-api/internal';
import type { SessionSnapshot } from '@nodebraid/session-api';
import type { WorldBounds } from '@nodebraid/spatial-index';

import { validateConfig } from './canvas2d-config';
import {
  Canvas2dLayerCompositor,
  computeEdgePaintBounds,
  computeNodePaintBounds,
  type Canvas2dFrameMetrics,
} from './canvas2d-layers';
import { type Canvas2dPaintScene, type Canvas2dSurfaceMetrics } from './canvas2d-paint';
import { Canvas2dRendererError } from './canvas2d-renderer-error';
import type { Canvas2dRendererConfig } from './contracts';
import {
  collectAffectedAvoidEdgeIds,
  computeRoutedEdgeBounds,
  createEdgeGeometries,
  createEdgeGeometriesForIds,
  resolveEdgePresentations,
  resolveIncrementalEdgePresentations,
  resolveInteractionPreview,
  type EdgeGeometry,
  type EdgePresentations,
} from './edge-geometry';
import { captureScreenPoint, hitTestProjection } from './hit-test';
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
import {
  buildProjectionSnapshot,
  captureOverlayAnchorTarget,
  projectionSnapshotsEqual,
  resolveOverlayGeometryValue,
  sessionSnapshotsEqual,
} from './overlay-geometry';
import { buildPortsByNode, type PortsByNode } from './port-geometry';
import {
  boundsIntersect,
  Canvas2dProjectionIndex,
  collectIncidentEdgeIds,
  compareIds,
  computeNodeBounds,
  computeStraightEdgeBounds,
  diffPortSnapshots,
  planCommitLaneChanges,
  preflightResetSpatialEntries,
} from './projection-index';
import {
  acceptPortSnapshot,
  acceptRendererDocumentUpdate,
  acceptSessionSnapshot,
  showsEdgeEndpoints,
  showsEdgeWaypoints,
  showsResizeHandles,
  translateEdgeForDrag,
  validateCommitAgainstBaseline,
  validateNodeGeometry,
  validateSessionSnapshot,
  type AcceptedImmutableBaseline,
  type ReadonlyEntityLookup,
} from './renderer-state';

interface Canvas2dRendererInternals {
  readonly getLastFrameMetrics: () => Canvas2dFrameMetrics | undefined;
  readonly setForceDirectFull: (force: boolean) => void;
}

const targetReservations = new WeakSet<HTMLElement>();
const rendererInternals = new WeakMap<CanvasRenderer, Canvas2dRendererInternals>();

/** @internal */
export function getLastCanvas2dFrameMetrics(renderer: CanvasRenderer): Canvas2dFrameMetrics | undefined {
  return rendererInternals.get(renderer)?.getLastFrameMetrics();
}

/** @internal */
export function setCanvas2dForceDirectFullRepaint(renderer: CanvasRenderer, force: boolean): void {
  rendererInternals.get(renderer)?.setForceDirectFull(force);
}

export function createCanvas2dRenderer(config: Readonly<Canvas2dRendererConfig>): CanvasRenderer {
  const {
    target,
    edgeHitTolerance,
    connectionAnchorHitTolerance,
    devicePixelRatio: configuredDpr,
    maxDevicePixelRatio,
    frameBatching,
    overscan,
    inputPolicies,
    renderNode,
    edges,
    onContextLost,
    onContextRestored,
  } = validateConfig(config);

  if (targetReservations.has(target) || target.querySelector(':scope > [data-nodebraid-renderer-canvas2d-root]')) {
    throw new Canvas2dRendererError('TARGET_OCCUPIED', 'Canvas 2D Renderer Target is already reserved.');
  }

  const document = target.ownerDocument;
  const window = document.defaultView;
  if (!window?.ResizeObserver) {
    throw new Canvas2dRendererError('INVALID_TARGET', 'Canvas 2D Renderer Target environment requires ResizeObserver.');
  }

  readLogicalTargetSize(target, 'INVALID_TARGET');

  const canvas = document.createElement('canvas');
  canvas.setAttribute('class', 'nodebraid-renderer-canvas2d');
  canvas.setAttribute('data-nodebraid-renderer-canvas2d-root', '');
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.minWidth = '0';
  canvas.style.minHeight = '0';

  const initialContext = canvas.getContext('2d');
  if (!initialContext) {
    throw new Canvas2dRendererError('CONTEXT_UNAVAILABLE', 'Canvas 2D Renderer could not acquire a 2D context.');
  }
  let activeCtx: CanvasRenderingContext2D = initialContext;

  const addedTabIndex = !target.hasAttribute('tabindex');
  const hadInlineStyleAttribute = target.hasAttribute('style');
  const initialInlineCursor = target.style.getPropertyValue('cursor');
  const initialInlineCursorPriority = target.style.getPropertyPriority('cursor');
  let cursorModified = false;

  const projectionIndex = new Canvas2dProjectionIndex();
  const compositor = new Canvas2dLayerCompositor(() => document.createElement('canvas'));
  let lastFrameMetrics: Canvas2dFrameMetrics | undefined;
  let disposed = false;
  let updatingProjection = false;
  let acceptedSession: SessionSnapshot | undefined;
  let acceptedInteraction: InteractionProjection | null = null;
  let baselineSnapshot: CanvasSnapshot | undefined;
  let acceptedImmutableBaseline: AcceptedImmutableBaseline | undefined;
  let acceptedPorts: PortSnapshot | undefined;
  let acceptedEdgePresentations: EdgePresentations | undefined;
  let acceptedEdgeGeometries: Map<EdgeId, EdgeGeometry> | undefined;
  let projectionSnapshot: RendererProjectionSnapshot | undefined;
  let projectionOutOfSync = false;
  let observedResizeError: unknown;
  let disposePromise: Promise<void> | undefined;
  let pendingRafId: number | null = null;
  let needsRepaint = false;
  let contextLost = false;
  let contextLostCount = 0;
  let contextRestoredCount = 0;
  let lastSyncedDpr = resolveEffectiveDpr(window, configuredDpr, maxDevicePixelRatio);
  let lastBackingWidth = 0;
  let lastBackingHeight = 0;
  let pinnedCssWidth = false;
  let pinnedCssHeight = false;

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
    if (disposed) throw new RendererError('RENDERER_DISPOSED', 'Canvas 2D Renderer Instance has been disposed.');
  };

  const assertNotUpdatingProjection = (): void => {
    if (updatingProjection) {
      throw new RendererError(
        'DOCUMENT_OUT_OF_SYNC',
        'Canvas 2D Renderer does not allow reentrant projection updates.',
        { issue: 'REENTRANT_PROJECTION_UPDATE' },
      );
    }
  };

  const throwProjectionOutOfSync = (receivedRevision?: number): never => {
    throw new RendererError(
      'DOCUMENT_OUT_OF_SYNC',
      'Canvas 2D Renderer requires reset after projection rollback failure.',
      {
        issue: 'PROJECTION_ROLLBACK_FAILED',
        expectedRevision: baselineSnapshot?.revision ?? null,
        ...(receivedRevision === undefined ? {} : { receivedRevision }),
      },
    );
  };

  const assertProjectionSynchronized = (): void => {
    if (projectionOutOfSync) throwProjectionOutOfSync();
  };

  const cancelScheduledPaint = (): void => {
    if (pendingRafId !== null) {
      window.cancelAnimationFrame(pendingRafId);
      pendingRafId = null;
    }
  };

  const hasPendingSurfaceChange = (targetSize: Size): boolean => {
    const dpr = resolveEffectiveDpr(window, configuredDpr, maxDevicePixelRatio);
    return (
      dpr !== lastSyncedDpr ||
      projectionSnapshot === undefined ||
      projectionSnapshot.targetSize.width !== targetSize.width ||
      projectionSnapshot.targetSize.height !== targetSize.height
    );
  };

  const syncSurfaceMetrics = (
    code: 'INVALID_TARGET' | 'TARGET_UNAVAILABLE',
  ): {
    readonly surface: Canvas2dSurfaceMetrics;
    readonly surfaceChanged: boolean;
  } => {
    const prevStyleWidth = canvas.style.width;
    const prevStyleHeight = canvas.style.height;
    let targetBounds: DOMRect;
    let contentSize: Size;
    try {
      if (pinnedCssWidth) canvas.style.width = '0px';
      if (pinnedCssHeight) canvas.style.height = '0px';
      targetBounds = readTargetRect(target, code);
      contentSize = readTargetContentSize(window, target, targetBounds);
    } catch (error) {
      if (pinnedCssWidth) canvas.style.width = prevStyleWidth;
      if (pinnedCssHeight) canvas.style.height = prevStyleHeight;
      throw error;
    }

    if (pinnedCssWidth) canvas.style.width = `${contentSize.width}px`;
    if (pinnedCssHeight) canvas.style.height = `${contentSize.height}px`;

    let canvasBounds = canvas.getBoundingClientRect();
    let adjustedInlineSize = false;
    if (target.children.length === 1) {
      if (!pinnedCssWidth && contentSize.width > 0 && Math.abs(canvasBounds.width - contentSize.width) > 1) {
        pinnedCssWidth = true;
        canvas.style.width = `${contentSize.width}px`;
        adjustedInlineSize = true;
      }
      if (!pinnedCssHeight && contentSize.height > 0 && Math.abs(canvasBounds.height - contentSize.height) > 1) {
        pinnedCssHeight = true;
        canvas.style.height = `${contentSize.height}px`;
        adjustedInlineSize = true;
      }
    }
    if (adjustedInlineSize) {
      canvasBounds = canvas.getBoundingClientRect();
    }

    const hasCanvasLayout =
      Number.isFinite(canvasBounds.width) &&
      Number.isFinite(canvasBounds.height) &&
      canvasBounds.width > 0 &&
      canvasBounds.height > 0;
    const canvasCssWidth = hasCanvasLayout ? canvasBounds.width : targetBounds.width;
    const canvasCssHeight = hasCanvasLayout ? canvasBounds.height : targetBounds.height;
    const offsetX = hasCanvasLayout ? targetBounds.left - canvasBounds.left : 0;
    const offsetY = hasCanvasLayout ? targetBounds.top - canvasBounds.top : 0;
    const dpr = resolveEffectiveDpr(window, configuredDpr, maxDevicePixelRatio);
    const backingWidth = computeBackingDimension(canvasCssWidth, dpr);
    const backingHeight = computeBackingDimension(canvasCssHeight, dpr);

    let surfaceChanged = false;
    if (canvas.width !== backingWidth || canvas.height !== backingHeight) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
      surfaceChanged = true;
      if (hasCanvasLayout) {
        const afterBounds = canvas.getBoundingClientRect();
        if (Math.abs(afterBounds.width - canvasCssWidth) > 1) {
          pinnedCssWidth = true;
          canvas.style.width = `${canvasCssWidth}px`;
        }
        if (Math.abs(afterBounds.height - canvasCssHeight) > 1) {
          pinnedCssHeight = true;
          canvas.style.height = `${canvasCssHeight}px`;
        }
      }
    }
    if (dpr !== lastSyncedDpr || backingWidth !== lastBackingWidth || backingHeight !== lastBackingHeight) {
      lastSyncedDpr = dpr;
      lastBackingWidth = backingWidth;
      lastBackingHeight = backingHeight;
      surfaceChanged = true;
    }

    if (surfaceChanged) {
      compositor.invalidateSurface();
      if (baselineSnapshot && acceptedPorts && acceptedSession) {
        needsRepaint = true;
      }
    }

    return {
      surface: {
        targetSize: Object.freeze({ width: targetBounds.width, height: targetBounds.height }),
        backingSize: { width: backingWidth, height: backingHeight },
        offsetX,
        offsetY,
        dpr,
      },
      surfaceChanged,
    };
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
    if (errors.length > 1) throw new AggregateError(errors, 'Canvas 2D Renderer Projection listeners failed.');
  };

  const createPaintScene = (
    parts: Omit<Canvas2dPaintScene, 'edgeConfig' | 'renderNode' | 'isDisposed' | 'isContextLost'>,
  ): Canvas2dPaintScene => {
    const startLostCount = contextLostCount;
    return {
      ...parts,
      edgeConfig: edges,
      renderNode,
      isDisposed: () => disposed,
      isContextLost: () => isContextCurrentlyLost() || contextLostCount !== startLostCount,
    };
  };

  const createCommittedPaintScene = (): Canvas2dPaintScene =>
    createPaintScene({
      baseline: baselineSnapshot!,
      ports: acceptedPorts!,
      portsByNode: projectionIndex.portsByNode,
      session: acceptedSession!,
      interaction: acceptedInteraction,
      getEffectiveNode: projectionIndex.getEffectiveNode,
      getEffectiveEdge: projectionIndex.getEffectiveEdge,
      getAllEffectiveNodes: projectionIndex.getAllEffectiveNodes,
      queryVisibleNodes: projectionIndex.queryVisibleNodes,
      queryVisibleEdges: projectionIndex.queryVisibleEdges,
      selectedNodeIds: projectionIndex.selectedNodeIds,
      selectedEdgeIds: projectionIndex.selectedEdgeIds,
      reconnectingEdgeId: projectionIndex.reconnectingEdgeId,
      edgeGeometries: acceptedEdgeGeometries,
      edgePresentations: acceptedEdgePresentations,
      hierarchy: projectionIndex.hierarchy,
    });

  const isContextCurrentlyLost = (): boolean => contextLost || Boolean(activeCtx.isContextLost?.());

  const paintCommittedNow = (providedSurface?: Canvas2dSurfaceMetrics): boolean => {
    if (
      disposed ||
      updatingProjection ||
      projectionOutOfSync ||
      !baselineSnapshot ||
      !acceptedPorts ||
      !acceptedSession
    ) {
      return false;
    }
    if (isContextCurrentlyLost()) {
      needsRepaint = true;
      return false;
    }
    const surface = providedSurface ?? syncSurfaceMetrics('TARGET_UNAVAILABLE').surface;
    const lostCountBeforePaint = contextLostCount;
    updatingProjection = true;
    try {
      lastFrameMetrics = compositor.paint(activeCtx, createCommittedPaintScene(), surface, overscan);
    } finally {
      updatingProjection = false;
    }
    if (disposed || isContextCurrentlyLost() || contextLostCount !== lostCountBeforePaint) {
      needsRepaint = true;
      return false;
    }
    needsRepaint = false;
    return true;
  };

  const schedulePaint = (): void => {
    if (disposed || projectionOutOfSync || !baselineSnapshot || !acceptedPorts || !acceptedSession) return;
    needsRepaint = true;
    if (isContextCurrentlyLost()) return;
    if (pendingRafId !== null) return;
    pendingRafId = window.requestAnimationFrame(() => {
      pendingRafId = null;
      if (disposed || projectionOutOfSync || !baselineSnapshot || !acceptedPorts || !acceptedSession) return;
      if (isContextCurrentlyLost()) return;
      let surface: Canvas2dSurfaceMetrics;
      try {
        surface = syncSurfaceMetrics('TARGET_UNAVAILABLE').surface;
      } catch (error) {
        if (isTargetUnavailableError(error)) {
          if (observedResizeError === undefined || isTargetUnavailableError(observedResizeError)) {
            observedResizeError = error;
          }
          return;
        }
        throw error;
      }
      paintCommittedNow(surface);
    });
  };

  const paintCandidateWithRollback = (candidateScene: Canvas2dPaintScene, surface: Canvas2dSurfaceMetrics): void => {
    if (isContextCurrentlyLost()) {
      needsRepaint = true;
      return;
    }
    const lostCountBeforePaint = contextLostCount;
    try {
      lastFrameMetrics = compositor.paint(activeCtx, candidateScene, surface, overscan);
    } catch (error) {
      compositor.invalidateSurface();
      if (disposed) throw error;
      if (isContextCurrentlyLost()) {
        needsRepaint = true;
        throw error;
      }
      if (baselineSnapshot && acceptedPorts && acceptedSession) {
        const rollbackLostCount = contextLostCount;
        try {
          lastFrameMetrics = compositor.paint(activeCtx, createCommittedPaintScene(), surface, overscan);
        } catch (rollbackError) {
          if (disposed || isContextCurrentlyLost()) {
            needsRepaint = true;
            throw error;
          }
          projectionOutOfSync = true;
          acceptedImmutableBaseline = undefined;
          throw new AggregateError(
            [error, rollbackError],
            'Canvas 2D Renderer Projection update and rollback both failed.',
          );
        }
        needsRepaint = disposed || isContextCurrentlyLost() || contextLostCount !== rollbackLostCount;
      } else {
        activeCtx.setTransform(1, 0, 0, 1, 0, 0);
        activeCtx.clearRect(0, 0, surface.backingSize.width, surface.backingSize.height);
        needsRepaint = false;
      }
      throw error;
    }
    needsRepaint = disposed || isContextCurrentlyLost() || contextLostCount !== lostCountBeforePaint;
  };

  const assertNoObservedResizeError = (): void => {
    if (observedResizeError === undefined) return;
    const error = observedResizeError;
    if (isTargetUnavailableError(error)) {
      try {
        readLogicalTargetSize(target, 'TARGET_UNAVAILABLE');
      } catch {
        throw error;
      }
      observedResizeError = undefined;
      return;
    }
    observedResizeError = undefined;
    throw error;
  };

  const refreshTargetMetrics = (): Size => {
    assertProjectionSynchronized();
    const { surface, surfaceChanged } = syncSurfaceMetrics('TARGET_UNAVAILABLE');
    if (updatingProjection || !acceptedSession || !baselineSnapshot || !acceptedPorts) return surface.targetSize;
    const nextSnapshot = buildProjectionSnapshot(
      baselineSnapshot,
      acceptedSession,
      acceptedInteraction,
      surface.targetSize,
    );
    const willChangeSnapshot = !projectionSnapshotsEqual(projectionSnapshot, nextSnapshot);
    if (surfaceChanged || willChangeSnapshot || needsRepaint) {
      needsRepaint = true;
      if (frameBatching) {
        schedulePaint();
      } else {
        paintCommittedNow(surface);
        if (disposed) return surface.targetSize;
      }
    }
    const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
    if (!disposed && snapshotChanged) notifyProjectionListeners();
    return surface.targetSize;
  };

  const handleSurfaceResize = (): void => {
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
    let snapshotChanged = false;
    try {
      const { surface, surfaceChanged } = syncSurfaceMetrics('TARGET_UNAVAILABLE');
      const nextSnapshot = buildProjectionSnapshot(
        baselineSnapshot,
        acceptedSession,
        acceptedInteraction,
        surface.targetSize,
      );
      const willChangeSnapshot = !projectionSnapshotsEqual(projectionSnapshot, nextSnapshot);
      if (surfaceChanged || willChangeSnapshot || needsRepaint) {
        needsRepaint = true;
        if (frameBatching) {
          schedulePaint();
        } else {
          paintCommittedNow(surface);
          if (disposed) return;
        }
      }
      if (isTargetUnavailableError(observedResizeError)) observedResizeError = undefined;
      snapshotChanged = commitProjectionSnapshot(nextSnapshot);
    } catch (error) {
      observedResizeError =
        observedResizeError === undefined || isTargetUnavailableError(observedResizeError)
          ? error
          : new AggregateError(
              [observedResizeError, error],
              'Multiple Canvas 2D Renderer ResizeObserver updates failed.',
            );
    }
    if (!disposed && snapshotChanged) notifyProjectionListeners();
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
    if (errors.length > 1) throw new AggregateError(errors, 'Canvas 2D Renderer Input listeners failed.');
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
        throw new RendererError(
          'INVALID_SESSION_SNAPSHOT',
          'Canvas 2D Renderer Input requires Document and Session state.',
          {
            issue: 'RENDERER_STATE_INCOMPLETE',
          },
        );
      }
      refreshTargetMetrics();
      if (disposed) return;
      assertNoObservedResizeError();
      assertProjectionSynchronized();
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
      throw new AggregateError(
        [handlingError, cleanupError],
        'Canvas 2D Renderer Pointer handling and cleanup both failed.',
      );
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
        throw new RendererError(
          'INVALID_SESSION_SNAPSHOT',
          'Canvas 2D Renderer Input requires Document and Session state.',
          {
            issue: 'RENDERER_STATE_INCOMPLETE',
          },
        );
      }
      refreshTargetMetrics();
      if (disposed) return;
      assertNoObservedResizeError();
      assertProjectionSynchronized();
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
      throw new RendererError(
        'INVALID_SESSION_SNAPSHOT',
        'Canvas 2D Renderer Input requires Document and Session state.',
        {
          issue: 'RENDERER_STATE_INCOMPLETE',
        },
      );
    }
    refreshTargetMetrics();
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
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
      throw new RendererError(
        'INVALID_SESSION_SNAPSHOT',
        'Canvas 2D Renderer Input requires Document and Session state.',
        {
          issue: 'RENDERER_STATE_INCOMPLETE',
        },
      );
    }
    refreshTargetMetrics();
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    emitInput(normalizeKeyboardInput(event), () => event.preventDefault());
  };

  const handleDoubleClick = (event: MouseEvent): void => {
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
    if (!baselineSnapshot || !acceptedSession) {
      throw new RendererError(
        'INVALID_SESSION_SNAPSHOT',
        'Canvas 2D Renderer Input requires Document and Session state.',
        {
          issue: 'RENDERER_STATE_INCOMPLETE',
        },
      );
    }
    refreshTargetMetrics();
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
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
      throw new RendererError(
        'INVALID_SESSION_SNAPSHOT',
        'Canvas 2D Renderer Input requires Document and Session state.',
        {
          issue: 'RENDERER_STATE_INCOMPLETE',
        },
      );
    }
    refreshTargetMetrics();
    if (disposed) return;
    assertNoObservedResizeError();
    assertProjectionSynchronized();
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

  const handleContextLost = (event: Event): void => {
    if (disposed) return;
    event.preventDefault();
    contextLost = true;
    contextLostCount += 1;
    compositor.invalidateSurface();
    if (baselineSnapshot && acceptedPorts && acceptedSession) {
      needsRepaint = true;
    }
    cancelScheduledPaint();
    onContextLost?.(
      Object.freeze({
        lostCount: contextLostCount,
        restoredCount: contextRestoredCount,
        documentRevision: baselineSnapshot?.revision ?? null,
      }),
    );
  };

  const handleContextRestored = (): void => {
    if (disposed) return;
    const refreshed = canvas.getContext('2d');
    if (!refreshed || refreshed.isContextLost?.() === true) {
      contextLost = true;
      if (baselineSnapshot && acceptedPorts && acceptedSession) {
        needsRepaint = true;
      }
      return;
    }
    activeCtx = refreshed;
    contextLost = false;
    compositor.invalidateSurface();
    if (baselineSnapshot && acceptedPorts && acceptedSession && !projectionOutOfSync) {
      needsRepaint = true;
      if (updatingProjection) {
        schedulePaint();
      } else {
        let surface: Canvas2dSurfaceMetrics;
        try {
          surface = syncSurfaceMetrics('TARGET_UNAVAILABLE').surface;
        } catch (error) {
          if (isTargetUnavailableError(error)) {
            if (observedResizeError === undefined || isTargetUnavailableError(observedResizeError)) {
              observedResizeError = error;
            }
            return;
          }
          throw error;
        }
        const nextSnapshot = buildProjectionSnapshot(
          baselineSnapshot,
          acceptedSession,
          acceptedInteraction,
          surface.targetSize,
        );
        const painted = paintCommittedNow(surface);
        if (disposed) return;
        if (isTargetUnavailableError(observedResizeError)) observedResizeError = undefined;
        const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
        if (snapshotChanged) notifyProjectionListeners();
        if (!painted || disposed || isContextCurrentlyLost()) return;
      }
    }
    if (disposed || isContextCurrentlyLost()) return;
    contextRestoredCount += 1;
    onContextRestored?.(
      Object.freeze({
        lostCount: contextLostCount,
        restoredCount: contextRestoredCount,
        documentRevision: baselineSnapshot?.revision ?? null,
      }),
    );
  };

  const removeListeners: Array<() => void> = [];
  const addTargetListener = <K extends keyof HTMLElementEventMap>(
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void => {
    target.addEventListener(type, listener, options);
    removeListeners.push(() => target.removeEventListener(type, listener));
  };

  let tabIndexApplied = false;
  let canvasAppended = false;
  let resizeObserver: ResizeObserver | undefined;
  targetReservations.add(target);
  try {
    if (addedTabIndex) {
      target.setAttribute('tabindex', '-1');
      tabIndexApplied = true;
    }
    target.append(canvas);
    canvasAppended = true;
    syncSurfaceMetrics('INVALID_TARGET');

    resizeObserver = new window.ResizeObserver(handleSurfaceResize);
    resizeObserver.observe(target);

    window.addEventListener('resize', handleSurfaceResize);
    removeListeners.push(() => window.removeEventListener('resize', handleSurfaceResize));

    canvas.addEventListener('contextlost', handleContextLost);
    removeListeners.push(() => canvas.removeEventListener('contextlost', handleContextLost));
    canvas.addEventListener('contextrestored', handleContextRestored);
    removeListeners.push(() => canvas.removeEventListener('contextrestored', handleContextRestored));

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
    if (canvasAppended) attemptCleanup(rollbackErrors, () => canvas.remove());
    if (tabIndexApplied) attemptCleanup(rollbackErrors, () => target.removeAttribute('tabindex'));
    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [error, ...rollbackErrors],
        'Canvas 2D Renderer initialization and cleanup both failed.',
      );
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
          const preflightTargetSize = readLogicalTargetSize(target, 'TARGET_UNAVAILABLE');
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
          const resetSpatialEntries = preflightResetSpatialEntries(
            nextBaseline,
            nextNodesById,
            nextPorts,
            nextPortsByNode,
            nextGeometries,
          );
          const nextHierarchy = computeNodeHierarchy(nextBaseline.nodes, nextNodesById);
          let resolvedTargetSize = preflightTargetSize;

          if (!frameBatching && acceptedSession) {
            const { surface } = syncSurfaceMetrics('TARGET_UNAVAILABLE');
            resolvedTargetSize = surface.targetSize;
            const candidateScene = createPaintScene({
              baseline: nextBaseline,
              ports: nextPorts,
              portsByNode: nextPortsByNode,
              session: acceptedSession,
              interaction: null,
              getEffectiveNode: (id) => nextNodesById.get(id),
              getEffectiveEdge: (id) => nextEdgesById.get(id),
              getAllEffectiveNodes: () => iterateSnapshotNodes(nextBaseline),
              queryVisibleNodes: (bounds) =>
                resetSpatialEntries.nodeEntries
                  .filter((entry) => boundsIntersect(entry.bounds, bounds))
                  .map((entry) => entry.id),
              queryVisibleEdges: (bounds) =>
                resetSpatialEntries.edgeEntries
                  .filter((entry) => boundsIntersect(entry.bounds, bounds))
                  .map((entry) => entry.id),
              selectedNodeIds: new Set(acceptedSession.selection.nodeIds),
              selectedEdgeIds: new Set(acceptedSession.selection.edgeIds),
              reconnectingEdgeId: null,
              edgeGeometries: nextGeometries,
              edgePresentations: nextPresentations,
              hierarchy: nextHierarchy,
            });
            compositor.markFullDirty();
            paintCandidateWithRollback(candidateScene, surface);
            assertActive();
          }

          const nextSnapshot = acceptedSession
            ? buildProjectionSnapshot(nextBaseline, acceptedSession, null, resolvedTargetSize)
            : undefined;

          baselineSnapshot = nextBaseline;
          acceptedPorts = nextPorts;
          acceptedEdgePresentations = nextPresentations;
          acceptedEdgeGeometries = nextGeometries;
          acceptedInteraction = null;
          projectionIndex.reset(
            nextBaseline,
            nextPorts,
            resetSpatialEntries,
            nextPresentations,
            acceptedSession?.selection.nodeIds,
            acceptedSession?.selection.edgeIds,
          );
          if (frameBatching || !acceptedSession) {
            compositor.markFullDirty();
          }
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
          if (frameBatching && acceptedSession) schedulePaint();
        } else {
          const capturedCommit = acceptedUpdate.commit;
          if (projectionOutOfSync) throwProjectionOutOfSync(capturedCommit.before.revision);
          const session = acceptedSession;
          const nextBaseline = capturedCommit.after;
          const changedNodeIds = new Set<NodeId>();
          const removedNodeIds = new Set<NodeId>();
          const changedAfterNodes = new Map<NodeId, CanvasNode>();
          const changedEdgeIds = new Set<EdgeId>();
          const removedEdgeIds = new Set<EdgeId>();
          const changedAfterEdges = new Map<EdgeId, CanvasEdge>();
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
          const preflightTargetSize = readLogicalTargetSize(target, 'TARGET_UNAVAILABLE');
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
              : createEntityOverlayLookup(projectionIndex.portsByNode, portDelta.updated, portDelta.removed);
          const nextInteraction = isInteractionCompatibleWithDocument(acceptedInteraction, nextBaseline, nextPorts, {
            nodesById: afterNodesById,
            edgesById: afterEdgesById,
            portsByNode: nextPortsByNode,
          })
            ? acceptedInteraction
            : null;

          for (const node of changedAfterNodes.values()) {
            validateNodeGeometry(node);
          }

          const portChangedNodeIds = portDelta.changedNodeIds;
          const restoredDragNodeIds = new Set<NodeId>();
          if (acceptedInteraction?.type === 'node-drag' && nextInteraction?.type !== 'node-drag') {
            for (const candidate of acceptedInteraction.nodes) {
              if (afterNodesById.has(candidate.nodeId)) restoredDragNodeIds.add(candidate.nodeId);
            }
          } else if (acceptedInteraction?.type === 'node-resize' && nextInteraction?.type !== 'node-resize') {
            if (afterNodesById.has(acceptedInteraction.nodeId)) restoredDragNodeIds.add(acceptedInteraction.nodeId);
          }

          const dragNodeOverrides = new Map<NodeId, CanvasNode>();
          const dragEdgeOverrides = new Map<EdgeId, CanvasEdge>();
          if (nextInteraction?.type === 'node-drag') {
            const dragCandidates = new Map<NodeId, Readonly<{ basePosition: Point; position: Point }>>();
            for (const candidate of nextInteraction.nodes) {
              dragCandidates.set(candidate.nodeId, candidate);
              const base = afterNodesById.get(candidate.nodeId);
              if (base) dragNodeOverrides.set(candidate.nodeId, { ...base, position: candidate.position });
            }
            for (const edge of iterateSnapshotEdges(nextBaseline)) {
              if (edge.waypoints === undefined || edge.waypoints.length === 0) continue;
              const translated = translateEdgeForDrag(edge, dragCandidates);
              if (translated !== edge) dragEdgeOverrides.set(edge.id, translated);
            }
          } else if (nextInteraction?.type === 'node-resize') {
            const base = afterNodesById.get(nextInteraction.nodeId);
            if (base) {
              dragNodeOverrides.set(nextInteraction.nodeId, {
                ...base,
                position: nextInteraction.position,
                size: nextInteraction.size,
              });
            }
          } else if (nextInteraction?.type === 'edge-waypoint-drag') {
            const base = afterEdgesById.get(nextInteraction.edgeId);
            if (base) {
              dragEdgeOverrides.set(
                nextInteraction.edgeId,
                nextInteraction.waypoints.length > 0
                  ? { ...base, waypoints: nextInteraction.waypoints }
                  : { id: base.id, type: base.type, source: base.source, target: base.target, data: base.data },
              );
            }
          }

          const effectiveAfterNode = (id: NodeId): CanvasNode | undefined =>
            dragNodeOverrides.get(id) ?? afterNodesById.get(id);
          const effectiveAfterEdge = (id: EdgeId): CanvasEdge | undefined =>
            dragEdgeOverrides.get(id) ?? afterEdgesById.get(id);

          const lanePlan = planCommitLaneChanges(projectionIndex, capturedCommit.changeSet.changes);
          const presentationResult =
            edges && acceptedEdgePresentations
              ? resolveIncrementalEdgePresentations(
                  acceptedEdgePresentations,
                  capturedCommit.changeSet.changes,
                  edges,
                  assertActive,
                )
              : undefined;
          const nextPresentations = presentationResult?.presentations;

          const dirtyVisualNodeIds = new Set<NodeId>();
          for (const id of changedNodeIds) if (afterNodesById.has(id)) dirtyVisualNodeIds.add(id);
          for (const id of portChangedNodeIds) if (afterNodesById.has(id)) dirtyVisualNodeIds.add(id);
          for (const id of restoredDragNodeIds) dirtyVisualNodeIds.add(id);

          const dirtyEdgeIds = new Set<EdgeId>();
          for (const id of changedEdgeIds) if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          if (acceptedInteraction?.type === 'edge-waypoint-drag' && nextInteraction === null) {
            if (afterEdgesById.has(acceptedInteraction.edgeId)) dirtyEdgeIds.add(acceptedInteraction.edgeId);
          }
          if (nextInteraction?.type === 'edge-waypoint-drag' && afterEdgesById.has(nextInteraction.edgeId)) {
            dirtyEdgeIds.add(nextInteraction.edgeId);
          }
          for (const id of lanePlan.affectedEdgeIds) if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          for (const id of collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyVisualNodeIds)) {
            if (afterEdgesById.has(id)) dirtyEdgeIds.add(id);
          }
          if (
            (changedNodeIds.size > 0 || restoredDragNodeIds.size > 0) &&
            projectionIndex.orthogonalAvoidEdgeIds.size > 0
          ) {
            const candidateObstacleNodeIds =
              restoredDragNodeIds.size === 0
                ? changedNodeIds
                : changedNodeIds.size === 0
                  ? restoredDragNodeIds
                  : [...changedNodeIds, ...restoredDragNodeIds];
            for (const id of collectAffectedAvoidEdgeIds(
              projectionIndex.orthogonalAvoidEdgeIds,
              dirtyEdgeIds,
              candidateObstacleNodeIds,
              projectionIndex.getEffectiveNode,
              effectiveAfterNode,
              acceptedEdgeGeometries,
              (edgeId) => afterEdgesById.has(edgeId),
            )) {
              dirtyEdgeIds.add(id);
            }
            if (presentationResult && nextPresentations) {
              for (const id of presentationResult.changedPresentationIds) {
                if (nextPresentations.get(id)?.path === 'orthogonal-avoid') dirtyEdgeIds.add(id);
              }
            }
          }

          const effectiveLanes = createOverlayLookup(
            projectionIndex.laneInfo,
            lanePlan.updatedLanes,
            lanePlan.removedEdgeIds,
          );
          const dirtyEdgeGeometries =
            edges && nextPresentations
              ? createEdgeGeometriesForIds(
                  dirtyEdgeIds,
                  effectiveAfterEdge,
                  effectiveAfterNode,
                  nextPorts,
                  nextPortsByNode,
                  nextPresentations,
                  effectiveLanes,
                  () => nodesWithOverrides(nextBaseline, dragNodeOverrides),
                  'INVALID_DOCUMENT_UPDATE',
                )
              : undefined;

          // Preflight bounds for every dirty node and edge before mutating projectionIndex.
          const nextNodeBounds = new Map<NodeId, WorldBounds>();
          for (const nodeId of dirtyVisualNodeIds) {
            const node = effectiveAfterNode(nodeId);
            if (!node) continue;
            validateNodeGeometry(node);
            nextNodeBounds.set(nodeId, computeNodeBounds(node));
          }
          const nextEdgeBounds = new Map<EdgeId, WorldBounds>();
          for (const edgeId of dirtyEdgeIds) {
            const edge = effectiveAfterEdge(edgeId);
            if (!edge) continue;
            const geometry = dirtyEdgeGeometries?.get(edgeId);
            nextEdgeBounds.set(
              edgeId,
              geometry
                ? computeRoutedEdgeBounds(geometry)
                : computeStraightEdgeBounds(
                    edge,
                    effectiveAfterNode,
                    nextPorts,
                    nextPortsByNode,
                    'INVALID_DOCUMENT_UPDATE',
                  ),
            );
          }

          const effectiveEdgeGeometries =
            acceptedEdgeGeometries && dirtyEdgeGeometries
              ? createOverlayLookup(acceptedEdgeGeometries, dirtyEdgeGeometries, lanePlan.removedEdgeIds)
              : (dirtyEdgeGeometries ?? acceptedEdgeGeometries);

          if (
            edges &&
            (nextInteraction?.type === 'connection-preview' || nextInteraction?.type === 'edge-reconnection')
          ) {
            resolveInteractionPreview(
              nextInteraction,
              nextBaseline,
              nextPorts,
              nextPortsByNode,
              effectiveAfterNode,
              () => iterateSnapshotNodes(nextBaseline),
              nextInteraction.type === 'edge-reconnection'
                ? (nextPresentations?.get(nextInteraction.edgeId)?.path ?? edges.previewPath)
                : edges.previewPath,
              'INVALID_DOCUMENT_UPDATE',
            );
          }

          const hierarchyChanged = commitChangesHierarchy(capturedCommit.changeSet.changes);
          const nextHierarchy = hierarchyChanged
            ? computeNodeHierarchy(iterateSnapshotNodes(nextBaseline), afterNodesById)
            : projectionIndex.hierarchy;
          const prevReconnectingEdgeId = projectionIndex.reconnectingEdgeId;
          const nextReconnectingEdgeId = nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null;
          const markCommitStaticDirty = (): void => {
            if (hierarchyChanged || !session) {
              compositor.markFullDirty();
              return;
            }
            for (const nodeId of dirtyVisualNodeIds) {
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(
                  projectionIndex.getEffectiveNode(nodeId),
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(effectiveAfterNode(nodeId), nextPorts, nextPortsByNode, compositor),
              );
            }
            for (const nodeId of removedNodeIds) {
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(
                  projectionIndex.getEffectiveNode(nodeId),
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
            }
            const affectedPaintEdges = new Set<EdgeId>(dirtyEdgeIds);
            for (const edgeId of removedEdgeIds) affectedPaintEdges.add(edgeId);
            if (prevReconnectingEdgeId !== nextReconnectingEdgeId) {
              if (prevReconnectingEdgeId !== null) affectedPaintEdges.add(prevReconnectingEdgeId);
              if (nextReconnectingEdgeId !== null) affectedPaintEdges.add(nextReconnectingEdgeId);
            }
            for (const edgeId of affectedPaintEdges) {
              compositor.markDirtyWorldBounds(
                computeEdgePaintBounds(
                  projectionIndex.getEffectiveEdge(edgeId),
                  acceptedEdgeGeometries?.get(edgeId),
                  projectionIndex.getEffectiveNode,
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
              compositor.markDirtyWorldBounds(
                computeEdgePaintBounds(
                  effectiveAfterEdge(edgeId),
                  effectiveEdgeGeometries?.get(edgeId),
                  effectiveAfterNode,
                  nextPorts,
                  nextPortsByNode,
                  compositor,
                ),
              );
            }
          };

          let resolvedTargetSize = preflightTargetSize;
          if (!frameBatching && session) {
            const { surface } = syncSurfaceMetrics('TARGET_UNAVAILABLE');
            resolvedTargetSize = surface.targetSize;
            const candidateScene = createPaintScene({
              baseline: nextBaseline,
              ports: nextPorts,
              portsByNode: nextPortsByNode,
              session,
              interaction: nextInteraction,
              getEffectiveNode: effectiveAfterNode,
              getEffectiveEdge: effectiveAfterEdge,
              getAllEffectiveNodes: () => nodesWithOverrides(nextBaseline, dragNodeOverrides),
              queryVisibleNodes: (bounds) =>
                mergeCandidateSpatialQuery(
                  projectionIndex.queryVisibleNodes(bounds),
                  removedNodeIds,
                  nextNodeBounds,
                  bounds,
                ),
              queryVisibleEdges: (bounds) =>
                mergeCandidateSpatialQuery(
                  projectionIndex.queryVisibleEdges(bounds),
                  removedEdgeIds,
                  nextEdgeBounds,
                  bounds,
                ),
              selectedNodeIds: projectionIndex.selectedNodeIds,
              selectedEdgeIds: projectionIndex.selectedEdgeIds,
              reconnectingEdgeId: nextReconnectingEdgeId,
              edgeGeometries: effectiveEdgeGeometries,
              edgePresentations: nextPresentations,
              hierarchy: nextHierarchy,
            });
            markCommitStaticDirty();
            paintCandidateWithRollback(candidateScene, surface);
            assertActive();
          } else {
            markCommitStaticDirty();
          }

          const nextSnapshot = session
            ? buildProjectionSnapshot(nextBaseline, session, nextInteraction, resolvedTargetSize)
            : undefined;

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
          projectionIndex.reconnectingEdgeId =
            nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null;
          projectionIndex.applyCommitDelta(
            capturedCommit.changeSet.changes,
            lanePlan,
            portDelta,
            nextInteraction?.type === 'node-drag' ||
              nextInteraction?.type === 'node-resize' ||
              nextInteraction?.type === 'edge-waypoint-drag'
              ? nextInteraction
              : null,
            dirtyVisualNodeIds,
            dirtyEdgeIds,
            nextNodeBounds,
            nextEdgeBounds,
            nextPresentations,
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
          if (frameBatching && session) schedulePaint();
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
          throw new RendererError(
            'INVALID_SESSION_SNAPSHOT',
            'Canvas 2D Renderer Session requires a Document Baseline.',
            { issue: 'DOCUMENT_BASELINE_MISSING' },
          );
        }
        const accepted = acceptSessionSnapshot(
          snapshot,
          baselineSnapshot,
          projectionIndex.baselineNodes,
          projectionIndex.baselineEdges,
        );
        assertActive();
        let resolvedTargetSize = readLogicalTargetSize(target, 'TARGET_UNAVAILABLE');
        const nextInteraction =
          acceptedInteraction?.type === 'viewport-pan' &&
          (accepted.viewport.x !== acceptedInteraction.baseViewport.x ||
            accepted.viewport.y !== acceptedInteraction.baseViewport.y ||
            accepted.viewport.zoom !== acceptedInteraction.baseViewport.zoom)
            ? null
            : acceptedInteraction;
        const nextSelectedNodeIds = new Set<NodeId>(accepted.selection.nodeIds);
        const nextSelectedEdgeIds = new Set<EdgeId>(accepted.selection.edgeIds);
        const prevEffectiveViewport = acceptedSession
          ? acceptedInteraction?.type === 'viewport-pan'
            ? acceptedInteraction.viewport
            : acceptedSession.viewport
          : undefined;
        const nextEffectiveViewport =
          nextInteraction?.type === 'viewport-pan' ? nextInteraction.viewport : accepted.viewport;
        const prevReconnectingEdgeId = projectionIndex.reconnectingEdgeId;
        const nextReconnectingEdgeId = nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null;
        const markSessionStaticDirty = (): void => {
          if (
            !prevEffectiveViewport ||
            prevEffectiveViewport.x !== nextEffectiveViewport.x ||
            prevEffectiveViewport.y !== nextEffectiveViewport.y ||
            prevEffectiveViewport.zoom !== nextEffectiveViewport.zoom
          ) {
            compositor.markFullDirty();
            return;
          }
          for (const nodeId of projectionIndex.selectedNodeIds) {
            if (!nextSelectedNodeIds.has(nodeId)) {
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(
                  projectionIndex.getEffectiveNode(nodeId),
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
            }
          }
          for (const nodeId of nextSelectedNodeIds) {
            if (!projectionIndex.selectedNodeIds.has(nodeId)) {
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(
                  projectionIndex.getEffectiveNode(nodeId),
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
            }
          }
          const toggledEdges = new Set<EdgeId>();
          for (const edgeId of projectionIndex.selectedEdgeIds) {
            if (!nextSelectedEdgeIds.has(edgeId)) toggledEdges.add(edgeId);
          }
          for (const edgeId of nextSelectedEdgeIds) {
            if (!projectionIndex.selectedEdgeIds.has(edgeId)) toggledEdges.add(edgeId);
          }
          if (prevReconnectingEdgeId !== nextReconnectingEdgeId) {
            if (prevReconnectingEdgeId !== null) toggledEdges.add(prevReconnectingEdgeId);
            if (nextReconnectingEdgeId !== null) toggledEdges.add(nextReconnectingEdgeId);
          }
          for (const edgeId of toggledEdges) {
            compositor.markDirtyWorldBounds(
              computeEdgePaintBounds(
                projectionIndex.getEffectiveEdge(edgeId),
                acceptedEdgeGeometries?.get(edgeId),
                projectionIndex.getEffectiveNode,
                acceptedPorts!,
                projectionIndex.portsByNode,
                compositor,
              ),
            );
          }
        };

        if (!frameBatching) {
          const { surface } = syncSurfaceMetrics('TARGET_UNAVAILABLE');
          resolvedTargetSize = surface.targetSize;
          const candidateScene = createPaintScene({
            baseline: baselineSnapshot,
            ports: acceptedPorts,
            portsByNode: projectionIndex.portsByNode,
            session: accepted,
            interaction: nextInteraction,
            getEffectiveNode: projectionIndex.getEffectiveNode,
            getEffectiveEdge: projectionIndex.getEffectiveEdge,
            getAllEffectiveNodes: projectionIndex.getAllEffectiveNodes,
            queryVisibleNodes: projectionIndex.queryVisibleNodes,
            queryVisibleEdges: projectionIndex.queryVisibleEdges,
            selectedNodeIds: nextSelectedNodeIds,
            selectedEdgeIds: nextSelectedEdgeIds,
            reconnectingEdgeId: nextReconnectingEdgeId,
            edgeGeometries: acceptedEdgeGeometries,
            edgePresentations: acceptedEdgePresentations,
            hierarchy: projectionIndex.hierarchy,
          });
          markSessionStaticDirty();
          paintCandidateWithRollback(candidateScene, surface);
          assertActive();
        } else {
          markSessionStaticDirty();
        }

        const nextSnapshot = buildProjectionSnapshot(baselineSnapshot, accepted, nextInteraction, resolvedTargetSize);
        const sessionChanged = !sessionSnapshotsEqual(acceptedSession, accepted);
        const interactionChanged = acceptedInteraction !== nextInteraction;
        const surfacePending = hasPendingSurfaceChange(resolvedTargetSize);
        acceptedSession = accepted;
        acceptedInteraction = nextInteraction;
        projectionIndex.reconnectingEdgeId =
          nextInteraction?.type === 'edge-reconnection' ? nextInteraction.edgeId : null;
        projectionIndex.setSelection(nextSelectedNodeIds, nextSelectedEdgeIds);
        const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
        shouldNotify = sessionChanged || interactionChanged || snapshotChanged;
        if (frameBatching && (shouldNotify || surfacePending || needsRepaint)) schedulePaint();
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
            'Canvas 2D Renderer Interaction Projection requires Document and Session state.',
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
        let resolvedTargetSize = readLogicalTargetSize(target, 'TARGET_UNAVAILABLE');

        const previous = acceptedInteraction;
        const dirtyNodeIds = collectDirtyDragNodeIds(previous, accepted);
        const waypointDragChanged =
          previous !== accepted && (previous?.type === 'edge-waypoint-drag' || accepted?.type === 'edge-waypoint-drag');
        const worldChanged = dirtyNodeIds.size > 0 || waypointDragChanged;

        const nextDragNodes = new Map<NodeId, CanvasNode>();
        const nextDragEdges = new Map<EdgeId, CanvasEdge>();
        if (accepted?.type === 'node-drag') {
          const candidates = new Map<NodeId, Readonly<{ basePosition: Point; position: Point }>>();
          for (const candidate of accepted.nodes) {
            candidates.set(candidate.nodeId, candidate);
            const base = projectionIndex.baselineNodes.get(candidate.nodeId);
            if (base) nextDragNodes.set(candidate.nodeId, { ...base, position: candidate.position });
          }
          for (const edgeId of collectIncidentEdgeIds(projectionIndex.incidentEdges, candidates.keys())) {
            const baseEdge = projectionIndex.baselineEdges.get(edgeId);
            if (!baseEdge || baseEdge.waypoints === undefined || baseEdge.waypoints.length === 0) continue;
            const translated = translateEdgeForDrag(baseEdge, candidates);
            if (translated !== baseEdge) nextDragEdges.set(edgeId, translated);
          }
        } else if (accepted?.type === 'node-resize') {
          const base = projectionIndex.baselineNodes.get(accepted.nodeId);
          if (base) {
            nextDragNodes.set(accepted.nodeId, { ...base, position: accepted.position, size: accepted.size });
          }
        } else if (accepted?.type === 'edge-waypoint-drag') {
          const base = projectionIndex.baselineEdges.get(accepted.edgeId);
          if (base) {
            nextDragEdges.set(
              accepted.edgeId,
              accepted.waypoints.length > 0
                ? { ...base, waypoints: accepted.waypoints }
                : { id: base.id, type: base.type, source: base.source, target: base.target, data: base.data },
            );
          }
        }

        const effectiveNextNode = (id: NodeId): CanvasNode | undefined =>
          nextDragNodes.get(id) ?? projectionIndex.baselineNodes.get(id);
        const effectiveNextEdge = (id: EdgeId): CanvasEdge | undefined =>
          nextDragEdges.get(id) ?? projectionIndex.baselineEdges.get(id);

        const dirtyEdgeIds = new Set<EdgeId>();
        let dirtyEdgeGeometries: Map<EdgeId, EdgeGeometry> | undefined;
        const nextNodeBounds = new Map<NodeId, WorldBounds>();
        const nextEdgeBounds = new Map<EdgeId, WorldBounds>();

        if (worldChanged) {
          for (const edgeId of collectIncidentEdgeIds(projectionIndex.incidentEdges, dirtyNodeIds)) {
            dirtyEdgeIds.add(edgeId);
          }
          if (previous?.type === 'edge-waypoint-drag') dirtyEdgeIds.add(previous.edgeId);
          if (accepted?.type === 'edge-waypoint-drag') dirtyEdgeIds.add(accepted.edgeId);
          if (dirtyNodeIds.size > 0 && projectionIndex.orthogonalAvoidEdgeIds.size > 0) {
            for (const edgeId of collectAffectedAvoidEdgeIds(
              projectionIndex.orthogonalAvoidEdgeIds,
              dirtyEdgeIds,
              dirtyNodeIds,
              projectionIndex.getEffectiveNode,
              effectiveNextNode,
              acceptedEdgeGeometries,
            )) {
              dirtyEdgeIds.add(edgeId);
            }
          }
          if (edges && acceptedEdgePresentations && dirtyEdgeIds.size > 0) {
            dirtyEdgeGeometries = createEdgeGeometriesForIds(
              dirtyEdgeIds,
              effectiveNextEdge,
              effectiveNextNode,
              acceptedPorts,
              projectionIndex.portsByNode,
              acceptedEdgePresentations,
              projectionIndex.laneInfo,
              () =>
                nextDragNodes.size === 0
                  ? projectionIndex.baselineNodes.values()
                  : nodesWithOverrides(baselineSnapshot!, nextDragNodes),
              'INVALID_INTERACTION_PROJECTION',
            );
          }
          for (const nodeId of dirtyNodeIds) {
            const node = effectiveNextNode(nodeId);
            if (node?.size) nextNodeBounds.set(nodeId, computeNodeBounds(node));
          }
          for (const edgeId of dirtyEdgeIds) {
            const edge = effectiveNextEdge(edgeId);
            if (!edge) continue;
            const geometry = dirtyEdgeGeometries?.get(edgeId);
            nextEdgeBounds.set(
              edgeId,
              geometry
                ? computeRoutedEdgeBounds(geometry)
                : computeStraightEdgeBounds(
                    edge,
                    effectiveNextNode,
                    acceptedPorts,
                    projectionIndex.portsByNode,
                    'INVALID_INTERACTION_PROJECTION',
                  ),
            );
          }
        }

        if (edges && (accepted?.type === 'connection-preview' || accepted?.type === 'edge-reconnection')) {
          resolveInteractionPreview(
            accepted,
            baselineSnapshot,
            acceptedPorts,
            projectionIndex.portsByNode,
            effectiveNextNode,
            () => projectionIndex.baselineNodes.values(),
            accepted.type === 'edge-reconnection'
              ? (acceptedEdgePresentations?.get(accepted.edgeId)?.path ?? edges.previewPath)
              : edges.previewPath,
            'INVALID_INTERACTION_PROJECTION',
          );
        }

        const effectiveEdgeGeometries =
          acceptedEdgeGeometries && dirtyEdgeGeometries
            ? createOverlayLookup(acceptedEdgeGeometries, dirtyEdgeGeometries)
            : acceptedEdgeGeometries;

        const prevEffectiveViewport = previous?.type === 'viewport-pan' ? previous.viewport : acceptedSession.viewport;
        const nextEffectiveViewport = accepted?.type === 'viewport-pan' ? accepted.viewport : acceptedSession.viewport;
        const prevReconnectingEdgeId = projectionIndex.reconnectingEdgeId;
        const nextReconnectingEdgeId = accepted?.type === 'edge-reconnection' ? accepted.edgeId : null;
        const markInteractionStaticDirty = (): void => {
          if (
            prevEffectiveViewport.x !== nextEffectiveViewport.x ||
            prevEffectiveViewport.y !== nextEffectiveViewport.y ||
            prevEffectiveViewport.zoom !== nextEffectiveViewport.zoom
          ) {
            compositor.markFullDirty();
            return;
          }
          if (worldChanged) {
            for (const nodeId of dirtyNodeIds) {
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(
                  projectionIndex.getEffectiveNode(nodeId),
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
              compositor.markDirtyWorldBounds(
                computeNodePaintBounds(
                  effectiveNextNode(nodeId),
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
            }
            for (const edgeId of dirtyEdgeIds) {
              compositor.markDirtyWorldBounds(
                computeEdgePaintBounds(
                  projectionIndex.getEffectiveEdge(edgeId),
                  acceptedEdgeGeometries?.get(edgeId),
                  projectionIndex.getEffectiveNode,
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
              compositor.markDirtyWorldBounds(
                computeEdgePaintBounds(
                  effectiveNextEdge(edgeId),
                  effectiveEdgeGeometries?.get(edgeId),
                  effectiveNextNode,
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
            }
          }
          if (prevReconnectingEdgeId !== nextReconnectingEdgeId) {
            for (const edgeId of [prevReconnectingEdgeId, nextReconnectingEdgeId]) {
              if (edgeId === null) continue;
              compositor.markDirtyWorldBounds(
                computeEdgePaintBounds(
                  projectionIndex.getEffectiveEdge(edgeId),
                  acceptedEdgeGeometries?.get(edgeId),
                  projectionIndex.getEffectiveNode,
                  acceptedPorts!,
                  projectionIndex.portsByNode,
                  compositor,
                ),
              );
            }
          }
        };

        if (!frameBatching) {
          const { surface } = syncSurfaceMetrics('TARGET_UNAVAILABLE');
          resolvedTargetSize = surface.targetSize;
          const emptyRemovedNodes = new Set<NodeId>();
          const emptyRemovedEdges = new Set<EdgeId>();
          const candidateScene = createPaintScene({
            baseline: baselineSnapshot,
            ports: acceptedPorts,
            portsByNode: projectionIndex.portsByNode,
            session: acceptedSession,
            interaction: accepted,
            getEffectiveNode: worldChanged ? effectiveNextNode : projectionIndex.getEffectiveNode,
            getEffectiveEdge: worldChanged ? effectiveNextEdge : projectionIndex.getEffectiveEdge,
            getAllEffectiveNodes: worldChanged
              ? () =>
                  nextDragNodes.size === 0
                    ? projectionIndex.baselineNodes.values()
                    : nodesWithOverrides(baselineSnapshot!, nextDragNodes)
              : projectionIndex.getAllEffectiveNodes,
            queryVisibleNodes: worldChanged
              ? (bounds) =>
                  mergeCandidateSpatialQuery(
                    projectionIndex.queryVisibleNodes(bounds),
                    emptyRemovedNodes,
                    nextNodeBounds,
                    bounds,
                  )
              : projectionIndex.queryVisibleNodes,
            queryVisibleEdges: worldChanged
              ? (bounds) =>
                  mergeCandidateSpatialQuery(
                    projectionIndex.queryVisibleEdges(bounds),
                    emptyRemovedEdges,
                    nextEdgeBounds,
                    bounds,
                  )
              : projectionIndex.queryVisibleEdges,
            selectedNodeIds: projectionIndex.selectedNodeIds,
            selectedEdgeIds: projectionIndex.selectedEdgeIds,
            reconnectingEdgeId: nextReconnectingEdgeId,
            edgeGeometries: effectiveEdgeGeometries,
            edgePresentations: acceptedEdgePresentations,
            hierarchy: projectionIndex.hierarchy,
          });
          markInteractionStaticDirty();
          paintCandidateWithRollback(candidateScene, surface);
          assertActive();
        } else {
          markInteractionStaticDirty();
        }

        const nextSnapshot = buildProjectionSnapshot(baselineSnapshot, acceptedSession, accepted, resolvedTargetSize);

        const hadInteraction = previous !== null;
        acceptedInteraction = accepted;
        projectionIndex.reconnectingEdgeId = accepted?.type === 'edge-reconnection' ? accepted.edgeId : null;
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
            nextNodeBounds,
            nextEdgeBounds,
          );
        }
        const snapshotChanged = commitProjectionSnapshot(nextSnapshot);
        shouldNotify = hadInteraction || accepted !== null || snapshotChanged;
        if (frameBatching) schedulePaint();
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
          'Canvas 2D Renderer Projection Snapshot requires Document and Session state.',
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
          'Canvas 2D Renderer Projection listener must be a function.',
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
          'Canvas 2D Renderer Overlay Geometry requires Document and Session state.',
          { issue: 'RENDERER_STATE_INCOMPLETE' },
        );
      }
      const captured = captureOverlayAnchorTarget(anchorTarget);
      return resolveOverlayGeometryValue(
        captured,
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
        throw new RendererError('INVALID_INPUT_SUBSCRIBER', 'Canvas 2D Renderer Input listener must be a function.');
      }
      if (decideDisposition !== undefined && typeof decideDisposition !== 'function') {
        throw new RendererError(
          'INVALID_INPUT_SUBSCRIBER',
          'Canvas 2D Renderer disposition listener must be a function.',
        );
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
          'Canvas 2D Renderer Hit Test requires Document and Session state.',
          { issue: 'RENDERER_STATE_INCOMPLETE' },
        );
      }
      const capturedPoint = captureScreenPoint(point);
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      const targetSize = refreshTargetMetrics();
      assertActive();
      assertNoObservedResizeError();
      assertProjectionSynchronized();
      return hitTestProjection(capturedPoint, projectionSnapshot?.targetSize ?? targetSize, {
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
      readLogicalTargetSize(target, 'TARGET_UNAVAILABLE');
      target.focus({ preventScroll: true });
      if (!isTargetFocused(target)) {
        throw new Canvas2dRendererError('TARGET_UNAVAILABLE', 'Canvas 2D Renderer Target could not receive Focus.');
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
      cancelScheduledPaint();
      compositor.dispose();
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
        attemptCleanup(cleanupErrors, () => canvas.remove());
        if (addedTabIndex) attemptCleanup(cleanupErrors, () => target.removeAttribute('tabindex'));
        if (cursorModified) {
          attemptCleanup(cleanupErrors, () => {
            if (initialInlineCursor.length > 0) {
              target.style.setProperty('cursor', initialInlineCursor, initialInlineCursorPriority);
            } else {
              target.style.removeProperty('cursor');
              if (!hadInlineStyleAttribute && target.style.length === 0) {
                target.getAttribute('style');
                target.removeAttribute('style');
              }
            }
          });
        }
        if (cleanupErrors.length > 0) {
          throw new AggregateError(cleanupErrors, 'Canvas 2D Renderer cleanup failed.');
        }
        targetReservations.delete(target);
      });
      return disposePromise;
    },
  });

  rendererInternals.set(renderer, {
    getLastFrameMetrics: () => lastFrameMetrics,
    setForceDirectFull: (force) => compositor.setForceDirectFull(force),
  });

  return renderer;
}

function readTargetRect(target: HTMLElement, code: 'INVALID_TARGET' | 'TARGET_UNAVAILABLE'): DOMRect {
  const bounds = target.getBoundingClientRect();
  if (
    !target.isConnected ||
    !Number.isFinite(bounds.width) ||
    !Number.isFinite(bounds.height) ||
    bounds.width <= 0 ||
    bounds.height <= 0
  ) {
    throw new Canvas2dRendererError(code, 'Canvas 2D Renderer Target must be connected and have positive size.');
  }
  return bounds;
}

function readLogicalTargetSize(target: HTMLElement, code: 'INVALID_TARGET' | 'TARGET_UNAVAILABLE'): Size {
  const bounds = readTargetRect(target, code);
  return Object.freeze({ width: bounds.width, height: bounds.height });
}

function readTargetContentSize(window: Window, target: HTMLElement, bounds: DOMRect): Size {
  const style = window.getComputedStyle(target);
  const horizontalChrome =
    parseCssPixels(style.paddingLeft) +
    parseCssPixels(style.paddingRight) +
    parseCssPixels(style.borderLeftWidth) +
    parseCssPixels(style.borderRightWidth);
  const verticalChrome =
    parseCssPixels(style.paddingTop) +
    parseCssPixels(style.paddingBottom) +
    parseCssPixels(style.borderTopWidth) +
    parseCssPixels(style.borderBottomWidth);
  const width = bounds.width - horizontalChrome;
  const height = bounds.height - verticalChrome;
  return {
    width: Number.isFinite(width) && width > 0 ? width : bounds.width,
    height: Number.isFinite(height) && height > 0 ? height : bounds.height,
  };
}

function parseCssPixels(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const MAX_CANVAS_BACKING_DIMENSION = 0x7fffffff;

function computeBackingDimension(cssSize: number, dpr: number): number {
  const raw = cssSize * dpr;
  if (!Number.isFinite(raw)) return MAX_CANVAS_BACKING_DIMENSION;
  return Math.min(MAX_CANVAS_BACKING_DIMENSION, Math.max(1, Math.round(raw)));
}

function resolveEffectiveDpr(
  window: Window,
  configuredDpr: number | undefined,
  maxDevicePixelRatio: number | undefined,
): number {
  const raw =
    configuredDpr ??
    (Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1);
  return maxDevicePixelRatio !== undefined ? Math.min(raw, maxDevicePixelRatio) : raw;
}

function mergeCandidateSpatialQuery<Id extends string>(
  existingVisible: readonly Id[],
  removedIds: ReadonlySet<Id>,
  updatedBounds: ReadonlyMap<Id, WorldBounds>,
  queryBounds: WorldBounds,
): Id[] {
  const result = new Set<Id>();
  for (const id of existingVisible) {
    if (!removedIds.has(id) && !updatedBounds.has(id)) result.add(id);
  }
  for (const [id, bounds] of updatedBounds) {
    if (boundsIntersect(bounds, queryBounds)) result.add(id);
  }
  return [...result].sort(compareIds);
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

function createEntityOverlayLookup<Key, Value>(
  base: ReadonlyEntityLookup<Key, Value>,
  overrides: ReadonlyMap<Key, Value>,
  deleted: ReadonlySet<Key>,
): ReadonlyEntityLookup<Key, Value> {
  return {
    get(key: Key): Value | undefined {
      if (deleted.has(key)) return undefined;
      return overrides.get(key) ?? base.get(key);
    },
    has(key: Key): boolean {
      if (deleted.has(key)) return false;
      return overrides.has(key) || base.has(key);
    },
  };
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

function isTargetFocused(target: HTMLElement): boolean {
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

function isTargetUnavailableError(error: unknown): error is Canvas2dRendererError {
  return error instanceof Canvas2dRendererError && error.code === 'TARGET_UNAVAILABLE';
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

function* nodesWithOverrides(
  snapshot: CanvasSnapshot,
  overrides: ReadonlyMap<NodeId, CanvasNode>,
): Iterable<CanvasNode> {
  for (const node of iterateSnapshotNodes(snapshot)) yield overrides.get(node.id) ?? node;
}
