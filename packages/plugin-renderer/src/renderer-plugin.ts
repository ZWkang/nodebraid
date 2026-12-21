import type { CanvasCommit, CanvasView } from '@nodebraid/kernel';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import { kernelService } from '@nodebraid/plugin-kernel';
import { portService } from '@nodebraid/plugin-port';
import { sessionService, type SessionSnapshot } from '@nodebraid/plugin-session';
import {
  RendererError,
  type DecorationLayerInput,
  type DecorationLayerSnapshot,
  type DecorationSnapshot,
  type OverlayAnchorTarget,
  type RendererCursor,
  type RendererFactory,
  type RendererInputDispositionListener,
  type RendererInputListener,
  type ScreenPoint,
} from '@nodebraid/renderer-api';
import { definePlugin, defineService } from '@nodebraid/runtime-cordis';

import type { DecorationLayerBinding, InteractionProjectionBinding, RendererService } from './contracts';
import {
  acceptDecorationLayerId,
  acceptDecorationLayerInput,
  decorationLayerSnapshotsEqual,
  EMPTY_DECORATION_SNAPSHOT,
} from './decorations';
import { rendererDiagnosticEvents } from './diagnostic-events';
import { RendererPluginError } from './renderer-plugin-error';

export const rendererService = defineService<RendererService>('renderer');

type PendingRendererUpdate =
  | { readonly type: 'commit'; readonly commit: CanvasCommit }
  | { readonly type: 'session'; readonly snapshot: SessionSnapshot }
  | { readonly type: 'ports' }
  | { readonly type: 'decorations' };

interface DecorationLayerEntry {
  readonly layerId: string;
  snapshot: DecorationLayerSnapshot | null;
  disposed: boolean;
}

interface DecorationSubscriptionEntry {
  readonly listener: () => void;
  active: boolean;
  notifiedRevision: number;
}

export function createRendererPlugin<Config>(factory: RendererFactory<Config>) {
  if (typeof factory !== 'function') throw new TypeError('Renderer Factory must be a function.');

  return definePlugin({
    name: '@nodebraid/plugin-renderer',
    requires: { kernel: kernelService, ports: portService, session: sessionService },
    provides: { renderer: rendererService },
    async setup(context, config: Config) {
      const kernel = context.services.kernel;
      const ports = context.services.ports;
      const session = context.services.session;
      const renderer = await factory(config);
      context.own(() => renderer.dispose());
      context.signal.throwIfAborted();

      let disposed = false;
      let syncFailure: RendererPluginError | undefined;
      let draining = false;
      let deliveredView: CanvasView | undefined;
      let deliveredSession: SessionSnapshot | undefined;
      // A reset may jump ahead of Commit callbacks already queued by Kernel dispatch.
      let resetThroughRevision: number | undefined;
      const pendingUpdates: PendingRendererUpdate[] = [];
      const inputSubscriptions = new Set<() => void>();
      const projectionSubscriptions = new Set<() => void>();
      const decorationLayers = new Map<string, DecorationLayerEntry>();
      const decorationSubscriptions = new Set<DecorationSubscriptionEntry>();
      let nextDecorationLayerSeq = 1;
      let decorationSnapshot: DecorationSnapshot = EMPTY_DECORATION_SNAPSHOT;
      let deliveredDecorationRevision = 0;
      let deliveredDecorationLayerCount = 0;
      let shouldNotifyDecorations = false;
      let notifyingDecorations = false;
      let pendingDecorationNotification = false;
      let interactionBindingActive = false;
      let stopKernel = (): void => undefined;
      let stopSession = (): void => undefined;
      let stopPorts = (): void => undefined;
      const isClosing = (): boolean => disposed || context.signal.aborted;
      const onAbort = (): void => {
        pendingUpdates.length = 0;
      };

      const assertActive = (): void => {
        if (disposed) {
          throw new RendererPluginError('SERVICE_DISPOSED', 'Renderer Service Activation has been disposed.');
        }
      };

      const assertOperational = (): void => {
        assertActive();
        if (syncFailure) throw syncFailure;
      };

      const reportSyncFault = (error: unknown): void => {
        context.diagnostics.reportFault(error, { name: rendererDiagnosticEvents.syncFault });
      };

      const deliverSession = (snapshot: SessionSnapshot): void => {
        renderer.updateSession(snapshot);
        deliveredSession = snapshot;
      };

      const bridgeSessionForView = (targetView: CanvasView): void => {
        if (!deliveredSession || isSessionResolvable(deliveredSession, targetView)) return;
        const bridgedSession: SessionSnapshot = Object.freeze({
          selection: Object.freeze({
            nodeIds: Object.freeze(
              deliveredSession.selection.nodeIds.filter((id) => targetView.query.getNode(id) !== undefined),
            ),
            edgeIds: Object.freeze(
              deliveredSession.selection.edgeIds.filter((id) => targetView.query.getEdge(id) !== undefined),
            ),
          }),
          viewport: deliveredSession.viewport,
        });
        deliverSession(bridgedSession);
      };

      const hasQueuedSessionDroppingRemovedEntities = (
        currentSession: SessionSnapshot,
        targetView: CanvasView,
      ): boolean =>
        pendingUpdates.some((update) => {
          if (update.type !== 'session') return false;
          const nextNodeIds = new Set(update.snapshot.selection.nodeIds);
          const nextEdgeIds = new Set(update.snapshot.selection.edgeIds);
          return (
            currentSession.selection.nodeIds.every(
              (id) => targetView.query.getNode(id) !== undefined || !nextNodeIds.has(id),
            ) &&
            currentSession.selection.edgeIds.every(
              (id) => targetView.query.getEdge(id) !== undefined || !nextEdgeIds.has(id),
            )
          );
        });

      const deliverDecorationSnapshotToRenderer = (): void => {
        const snapshot = decorationSnapshot;
        renderer.updateDecorations?.(snapshot);
        deliveredDecorationRevision = snapshot.revision;
        deliveredDecorationLayerCount = snapshot.layers.length;
        shouldNotifyDecorations = true;
      };

      const resetToCurrentState = (subsumesQueuedCommits = false): void => {
        const view = kernel.read();
        if (isClosing()) return;
        const snapshot = session.getSnapshot();
        if (isClosing()) return;
        assertSessionResolvable(snapshot, view);
        const portSnapshot = ports.snapshot(view.snapshot);
        if (isClosing()) return;
        bridgeSessionForView(view);
        if (isClosing()) return;
        renderer.updateDocument({ type: 'reset', view, ports: portSnapshot });
        if (isClosing()) return;
        deliverSession(snapshot);
        if (isClosing()) return;
        if (decorationSnapshot.revision > 0) {
          deliverDecorationSnapshotToRenderer();
          if (isClosing()) return;
        }
        deliveredView = view;
        resetThroughRevision = subsumesQueuedCommits ? view.snapshot.revision : undefined;
      };

      const rebuildDecorationSnapshot = (): void => {
        const activeLayers: DecorationLayerSnapshot[] = [];
        for (const entry of decorationLayers.values()) {
          if (entry.snapshot !== null) activeLayers.push(entry.snapshot);
        }
        decorationSnapshot = Object.freeze({
          revision: decorationSnapshot.revision + 1,
          layers: Object.freeze(activeLayers),
        });
      };

      const notifyDecorationListeners = (): void => {
        if (isClosing() || syncFailure) return;
        pendingDecorationNotification = true;
        if (notifyingDecorations) return;
        notifyingDecorations = true;
        try {
          while (pendingDecorationNotification && !isClosing() && !syncFailure) {
            pendingDecorationNotification = false;
            for (const registration of Array.from(decorationSubscriptions)) {
              if (!registration.active || isClosing() || syncFailure) continue;
              if (registration.notifiedRevision >= decorationSnapshot.revision) continue;
              registration.notifiedRevision = decorationSnapshot.revision;
              try {
                registration.listener();
              } catch (error) {
                context.diagnostics.reportFault(error, {
                  name: rendererDiagnosticEvents.decorationListenerFault,
                });
              }
            }
          }
        } finally {
          pendingDecorationNotification = false;
          notifyingDecorations = false;
        }
      };

      const isCommitSubsumed = (commit: CanvasCommit): boolean =>
        resetThroughRevision !== undefined && commit.after.snapshot.revision <= resetThroughRevision;

      const deliverCommit = (commit: CanvasCommit): void => {
        const currentView = deliveredView;
        if (!currentView) throw new Error('Renderer Document Baseline has not been established.');
        const expectedRevision = currentView.snapshot.revision;
        if (resetThroughRevision !== undefined) {
          if (commit.after.snapshot.revision <= resetThroughRevision) return;
          resetThroughRevision = undefined;
        }
        const receivedRevision = commit.before.snapshot.revision;
        if (receivedRevision !== expectedRevision) {
          throw new RendererError('DOCUMENT_OUT_OF_SYNC', 'Renderer Commit is not contiguous with its Baseline.', {
            expectedRevision,
            receivedRevision,
          });
        }
        const portSnapshot = ports.snapshot(commit.after.snapshot);
        if (isClosing()) return;
        renderer.updateDocument({ type: 'commit', commit, ports: portSnapshot });
        deliveredView = commit.after;
      };

      const findResolvableSessionForBlockedCommit = (): number => {
        // A deleting Commit waits until Selection no longer references the entity it removes.
        // Multiple Commits may queue ahead of Session reconciliation during reentrant listeners.
        const view = deliveredView;
        if (!view) return -1;
        for (let index = 1; index < pendingUpdates.length; index += 1) {
          const update = pendingUpdates[index]!;
          if (update.type !== 'session') continue;
          if (isSessionResolvable(update.snapshot, view)) return index;
        }
        return -1;
      };

      const findFirstQueuedCommit = (): number => {
        for (let index = 1; index < pendingUpdates.length; index += 1) {
          if (pendingUpdates[index]?.type === 'commit') return index;
        }
        return -1;
      };

      const isSupersededSession = (currentView: CanvasView): boolean =>
        pendingUpdates.some(
          (update, index) =>
            index > 0 && update.type === 'session' && isSessionResolvable(update.snapshot, currentView),
        );

      const deliverNextUpdate = (): boolean => {
        const currentView = deliveredView;
        const currentSession = deliveredSession;
        const first = pendingUpdates[0];
        if (!first || !currentView || !currentSession) return false;

        if (first.type === 'decorations') {
          pendingUpdates.shift();
          if (deliveredDecorationRevision < decorationSnapshot.revision) {
            deliverDecorationSnapshotToRenderer();
          }
          return true;
        }

        if (first.type === 'ports') {
          const snapshot = session.getSnapshot();
          if (isClosing()) return false;
          const view = kernel.read();
          if (isClosing()) return false;
          if (!isSessionResolvable(snapshot, view)) {
            return false;
          }
          pendingUpdates.length = 0;
          resetToCurrentState(true);
          return true;
        }

        if (first.type === 'session') {
          if (isSessionResolvable(first.snapshot, currentView)) {
            pendingUpdates.shift();
            deliverSession(first.snapshot);
            return true;
          }
          const commitIndex = findFirstQueuedCommit();
          const queuedCommit = commitIndex >= 0 ? pendingUpdates[commitIndex] : undefined;
          if (
            queuedCommit?.type === 'commit' &&
            (isCommitSubsumed(queuedCommit.commit) || isSessionResolvable(currentSession, queuedCommit.commit.after))
          ) {
            pendingUpdates.splice(commitIndex, 1);
            deliverCommit(queuedCommit.commit);
            return true;
          }
          if (isSupersededSession(currentView)) {
            pendingUpdates.shift();
            return true;
          }
          if (
            queuedCommit?.type === 'commit' &&
            hasQueuedSessionDroppingRemovedEntities(currentSession, queuedCommit.commit.after)
          ) {
            bridgeSessionForView(queuedCommit.commit.after);
            if (isClosing()) return false;
            pendingUpdates.splice(commitIndex, 1);
            deliverCommit(queuedCommit.commit);
            return true;
          }
          return false;
        }

        if (isCommitSubsumed(first.commit)) {
          pendingUpdates.shift();
          return true;
        }

        if (isSessionResolvable(currentSession, first.commit.after)) {
          pendingUpdates.shift();
          deliverCommit(first.commit);
          return true;
        }
        const sessionIndex = findResolvableSessionForBlockedCommit();
        if (sessionIndex >= 0) {
          const [sessionUpdate] = pendingUpdates.splice(sessionIndex, 1);
          if (!sessionUpdate || sessionUpdate.type !== 'session') return false;
          for (let index = sessionIndex - 1; index >= 0; index -= 1) {
            if (pendingUpdates[index]?.type === 'session') {
              pendingUpdates.splice(index, 1);
            }
          }
          deliverSession(sessionUpdate.snapshot);
          return true;
        }
        if (hasQueuedSessionDroppingRemovedEntities(currentSession, first.commit.after)) {
          bridgeSessionForView(first.commit.after);
          if (isClosing()) return false;
          pendingUpdates.shift();
          deliverCommit(first.commit);
          return true;
        }
        return false;
      };

      const recoverFromSyncError = (error: unknown): void => {
        pendingUpdates.length = 0;
        reportSyncFault(error);
        if (isClosing()) return;
        pendingUpdates.length = 0;
        try {
          resetToCurrentState(true);
        } catch (recoveryError) {
          if (isClosing()) return;
          pendingUpdates.length = 0;
          syncFailure = new RendererPluginError(
            'SYNC_FAILED',
            'Renderer synchronization and its single full recovery both failed.',
            {},
            {
              cause: new AggregateError([error, recoveryError], 'Renderer synchronization and recovery both failed.'),
            },
          );
          reportSyncFault(syncFailure);
        }
      };

      const flushDecorationNotifications = (): void => {
        if (!shouldNotifyDecorations || isClosing() || syncFailure) {
          shouldNotifyDecorations = false;
          return;
        }
        shouldNotifyDecorations = false;
        notifyDecorationListeners();
      };

      const drainUpdates = (): void => {
        if (draining || isClosing() || syncFailure) return;
        draining = true;
        try {
          while (!isClosing() && !syncFailure) {
            try {
              if (!deliverNextUpdate()) break;
            } catch (error) {
              shouldNotifyDecorations = false;
              recoverFromSyncError(error);
            }
          }
        } finally {
          draining = false;
        }
        flushDecorationNotifications();
      };

      const deliverDecorations = (): void => {
        if (isClosing() || syncFailure) return;
        if (draining) {
          if (!pendingUpdates.some((update) => update.type === 'decorations')) {
            pendingUpdates.push({ type: 'decorations' });
          }
          return;
        }
        draining = true;
        try {
          deliverDecorationSnapshotToRenderer();
        } catch (error) {
          shouldNotifyDecorations = false;
          recoverFromSyncError(error);
        } finally {
          draining = false;
        }
        if (pendingUpdates.length > 0) drainUpdates();
        flushDecorationNotifications();
      };

      const enqueueUpdate = (update: PendingRendererUpdate): void => {
        if (isClosing() || syncFailure) return;
        pendingUpdates.push(update);
        drainUpdates();
      };

      context.signal.addEventListener('abort', onAbort, { once: true });
      context.own(() => {
        context.signal.removeEventListener('abort', onAbort);
        if (disposed) return;
        disposed = true;
        interactionBindingActive = false;
        pendingUpdates.length = 0;
        shouldNotifyDecorations = false;
        pendingDecorationNotification = false;
        for (const registration of decorationSubscriptions) {
          registration.active = false;
        }
        decorationSubscriptions.clear();
        for (const entry of decorationLayers.values()) {
          entry.disposed = true;
        }
        decorationLayers.clear();
        const cleanupErrors: unknown[] = [];
        if ((decorationSnapshot.layers.length > 0 || deliveredDecorationLayerCount > 0) && !syncFailure) {
          if (decorationSnapshot.layers.length > 0) {
            decorationSnapshot = Object.freeze({
              revision: decorationSnapshot.revision + 1,
              layers: Object.freeze([]),
            });
          }
          try {
            renderer.updateDecorations?.(decorationSnapshot);
            deliveredDecorationLayerCount = 0;
          } catch (error) {
            cleanupErrors.push(error);
          }
        }
        for (const stop of [stopPorts, stopSession, stopKernel, ...inputSubscriptions, ...projectionSubscriptions]) {
          try {
            stop();
          } catch (error) {
            cleanupErrors.push(error);
          }
        }
        inputSubscriptions.clear();
        projectionSubscriptions.clear();
        if (cleanupErrors.length > 0) {
          throw new AggregateError(cleanupErrors, 'Renderer Runtime subscription cleanup failed.');
        }
      });

      if (!isClosing()) {
        stopKernel = kernel.observeCommits((commit) => {
          if (!isClosing()) enqueueUpdate({ type: 'commit', commit });
        });
      }
      if (!isClosing()) {
        stopSession = session.subscribe(() => {
          if (!isClosing()) enqueueUpdate({ type: 'session', snapshot: session.getSnapshot() });
        });
      }
      if (!isClosing()) {
        stopPorts = ports.subscribe(() => {
          if (!isClosing()) enqueueUpdate({ type: 'ports' });
        });
      }

      if (!isClosing()) {
        draining = true;
        try {
          resetToCurrentState();
        } finally {
          draining = false;
        }
        if (pendingUpdates.length > 0) drainUpdates();
        flushDecorationNotifications();
      }

      const service: RendererService = Object.freeze({
        bindInteractionProjection(): InteractionProjectionBinding {
          assertOperational();
          if (interactionBindingActive) {
            throw new RendererPluginError(
              'INTERACTION_ALREADY_BOUND',
              'Renderer Service already has an Interaction Projection Binding.',
            );
          }
          interactionBindingActive = true;
          let bindingDisposed = false;
          return Object.freeze({
            update(projection: InteractionProjection | null): void {
              assertOperational();
              if (bindingDisposed) {
                throw new RendererPluginError(
                  'INTERACTION_BINDING_DISPOSED',
                  'Interaction Projection Binding has been disposed.',
                );
              }
              renderer.updateInteraction(projection);
            },
            dispose(): void {
              if (bindingDisposed) return;
              bindingDisposed = true;
              if (disposed || syncFailure) {
                interactionBindingActive = false;
                return;
              }
              renderer.updateInteraction(null);
              interactionBindingActive = false;
            },
          });
        },
        registerDecorationLayer(requestedLayerId?: string): DecorationLayerBinding {
          assertOperational();
          const acceptedLayerId = acceptDecorationLayerId(requestedLayerId);
          assertOperational();
          let layerId: string;
          if (acceptedLayerId !== undefined) {
            if (decorationLayers.has(acceptedLayerId)) {
              throw new RendererPluginError('INVALID_DECORATION', 'Decoration layer ID is already registered.', {
                layerId: acceptedLayerId,
              });
            }
            layerId = acceptedLayerId;
          } else {
            do {
              layerId = `decoration-layer-${nextDecorationLayerSeq}`;
              nextDecorationLayerSeq += 1;
            } while (decorationLayers.has(layerId));
          }
          const entry: DecorationLayerEntry = {
            layerId,
            snapshot: null,
            disposed: false,
          };
          decorationLayers.set(layerId, entry);
          return Object.freeze({
            layerId,
            update(input: DecorationLayerInput | null): void {
              assertOperational();
              if (entry.disposed) {
                throw new RendererPluginError('SERVICE_DISPOSED', 'Decoration layer binding has been disposed.', {
                  layerId,
                });
              }
              const nextLayer = acceptDecorationLayerInput(layerId, input);
              assertOperational();
              if (entry.disposed) {
                throw new RendererPluginError('SERVICE_DISPOSED', 'Decoration layer binding has been disposed.', {
                  layerId,
                });
              }
              if (decorationLayerSnapshotsEqual(entry.snapshot, nextLayer)) return;
              entry.snapshot = nextLayer;
              rebuildDecorationSnapshot();
              deliverDecorations();
            },
            dispose(): void {
              if (entry.disposed) return;
              entry.disposed = true;
              const hadActiveDecorations = entry.snapshot !== null;
              entry.snapshot = null;
              if (decorationLayers.get(layerId) === entry) {
                decorationLayers.delete(layerId);
              }
              if (!hadActiveDecorations || isClosing() || syncFailure) return;
              rebuildDecorationSnapshot();
              deliverDecorations();
            },
          });
        },
        getDecorationSnapshot(): DecorationSnapshot {
          assertOperational();
          return decorationSnapshot;
        },
        subscribeDecorations(listener: () => void): () => void {
          assertOperational();
          if (typeof listener !== 'function') {
            throw new RendererPluginError('INVALID_DECORATION', 'Decoration listener must be a function.', {
              receivedType: describeReceivedType(listener),
            });
          }
          const registration: DecorationSubscriptionEntry = {
            listener,
            active: true,
            notifiedRevision: decorationSnapshot.revision,
          };
          decorationSubscriptions.add(registration);
          return (): void => {
            if (!registration.active) return;
            registration.active = false;
            decorationSubscriptions.delete(registration);
          };
        },
        getProjectionSnapshot() {
          assertOperational();
          return renderer.getProjectionSnapshot();
        },
        subscribeProjection(listener: () => void): () => void {
          assertOperational();
          if (typeof listener !== 'function') {
            throw new RendererError(
              'INVALID_PROJECTION_SUBSCRIBER',
              'Renderer Projection listener must be a function.',
              { receivedType: describeReceivedType(listener) },
            );
          }
          let active = true;
          const stopRenderer = renderer.subscribeProjection(() => {
            if (!active || isClosing() || syncFailure) return;
            try {
              listener();
            } catch (error) {
              context.diagnostics.reportFault(error, {
                name: rendererDiagnosticEvents.projectionListenerFault,
              });
            }
          });
          const stop = (): void => {
            if (!active) return;
            active = false;
            projectionSubscriptions.delete(stop);
            stopRenderer();
          };
          projectionSubscriptions.add(stop);
          return stop;
        },
        resolveOverlayGeometry(target: OverlayAnchorTarget) {
          assertOperational();
          return renderer.resolveOverlayGeometry(target);
        },
        subscribeInput(
          listener: RendererInputListener,
          decideDisposition?: RendererInputDispositionListener,
        ): () => void {
          assertOperational();
          if (typeof listener !== 'function') {
            throw new RendererError('INVALID_INPUT_SUBSCRIBER', 'Renderer Input listener must be a function.', {
              receivedType: describeReceivedType(listener),
            });
          }
          if (decideDisposition !== undefined && typeof decideDisposition !== 'function') {
            throw new RendererError(
              'INVALID_INPUT_SUBSCRIBER',
              'Renderer Input disposition listener must be a function.',
              {
                receivedType: describeReceivedType(decideDisposition),
              },
            );
          }
          let active = true;
          const stopRenderer = renderer.subscribeInput(
            (input) => {
              if (!active || isClosing() || syncFailure) return;
              try {
                return listener(input);
              } catch (error) {
                context.diagnostics.reportFault(error, {
                  name: rendererDiagnosticEvents.inputListenerFault,
                  attributes: { inputType: input.type },
                });
              }
            },
            decideDisposition === undefined
              ? undefined
              : (input) => {
                  if (!active || isClosing() || syncFailure) return undefined;
                  try {
                    return decideDisposition(input);
                  } catch (error) {
                    context.diagnostics.reportFault(error, {
                      name: rendererDiagnosticEvents.inputListenerFault,
                      attributes: { inputType: input.type },
                    });
                    return undefined;
                  }
                },
          );
          const stop = (): void => {
            if (!active) return;
            active = false;
            inputSubscriptions.delete(stop);
            stopRenderer();
          };
          inputSubscriptions.add(stop);
          return stop;
        },
        hitTest(point: ScreenPoint) {
          assertOperational();
          return renderer.hitTest(point);
        },
        capturePointer(pointerId: number) {
          assertOperational();
          renderer.capturePointer(pointerId);
        },
        releasePointer(pointerId: number) {
          assertOperational();
          renderer.releasePointer(pointerId);
        },
        focus() {
          assertOperational();
          renderer.focus();
        },
        setCursor(cursor: RendererCursor) {
          assertOperational();
          assertValidRendererCursor(cursor);
          renderer.setCursor?.(cursor);
        },
      });

      return { renderer: service };
    },
  });
}

function isSessionResolvable(snapshot: SessionSnapshot, view: CanvasView): boolean {
  return (
    snapshot.selection.nodeIds.every((id) => view.query.getNode(id) !== undefined) &&
    snapshot.selection.edgeIds.every((id) => view.query.getEdge(id) !== undefined)
  );
}

function assertSessionResolvable(snapshot: SessionSnapshot, view: CanvasView): void {
  if (isSessionResolvable(snapshot, view)) return;
  throw new RendererError(
    'INVALID_SESSION_SNAPSHOT',
    'Renderer Session Snapshot references entities outside the current Document.',
    { documentRevision: view.snapshot.revision },
  );
}

function describeReceivedType(value: unknown): string {
  return value === null ? 'null' : typeof value;
}

const VALID_RENDERER_CURSORS: Readonly<Record<RendererCursor, true>> = {
  default: true,
  pointer: true,
  grab: true,
  grabbing: true,
  crosshair: true,
  move: true,
  'not-allowed': true,
};

function assertValidRendererCursor(cursor: unknown): asserts cursor is RendererCursor {
  if (typeof cursor === 'string' && Object.hasOwn(VALID_RENDERER_CURSORS, cursor)) return;
  throw new RendererError('INVALID_CURSOR', 'Renderer cursor must be a supported RendererCursor.', {
    receivedType: describeReceivedType(cursor),
    ...(typeof cursor === 'string' ? { cursor } : {}),
  });
}
