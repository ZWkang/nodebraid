import { describeNonFiniteNumber, type DiagnosticAttributes } from '@nodebraid/diagnostics';
import { kernelService } from '@nodebraid/plugin-kernel';
import { definePlugin, defineService } from '@nodebraid/runtime-cordis';
import { clampViewport } from '@nodebraid/session-api';

import type {
  SelectionInput,
  SelectionSnapshot,
  SessionConfig,
  SessionService,
  SessionSnapshot,
  Viewport,
  ViewportTransitionOptions,
} from './contracts';
import { sessionDiagnosticEvents } from './diagnostic-events';
import {
  captureSessionConfig,
  isPlainRecord,
  normalizeZero,
  resolveSessionConfig,
  viewportsEqual,
} from './session-config';
import { SessionError } from './session-error';
import {
  captureTransitionOptions,
  createViewportTransition,
  type ActiveViewportTransition,
} from './viewport-transition';

export const sessionService = defineService<SessionService>('session');

export const sessionPlugin = definePlugin({
  name: '@nodebraid/plugin-session',
  requires: { kernel: kernelService },
  provides: { session: sessionService },
  captureConfig(config: SessionConfig | undefined): SessionConfig | undefined {
    return captureSessionConfig(config);
  },
  setup(context, providedConfig: SessionConfig | undefined) {
    void context.services.kernel;
    const config = resolveSessionConfig(providedConfig);
    const emptySelection = createSelectionSnapshot({ nodeIds: [], edgeIds: [] });
    let snapshot: SessionSnapshot = createSessionSnapshot(emptySelection, config.initialViewport);
    const subscriptions: SubscriptionRegistration[] = [];
    const transitions: SessionTransition[] = [];
    const pendingDiscards = new Set<() => void>();
    let activeTransition: ActiveViewportTransition | undefined;
    let viewportMutationSeq = 0;
    let transitioning = false;
    let disposed = false;
    const isClosed = (): boolean => disposed || context.signal.aborted;
    const close = (): void => {
      if (disposed) return;
      disposed = true;
      for (const registration of subscriptions) registration.active = false;
      subscriptions.length = 0;
      transitions.length = 0;
      for (const discard of pendingDiscards) discard();
      pendingDiscards.clear();
    };
    const assertActive = (): void => {
      if (isClosed()) {
        throw new SessionError('SERVICE_DISPOSED', 'Session Service Activation has been disposed.');
      }
    };
    const cancelActiveTransition = (): void => {
      const current = activeTransition;
      activeTransition = undefined;
      current?.cancel();
    };
    const enqueueTransition = (transition: SessionTransition): void => {
      if (isClosed()) return;
      transitions.push(transition);
      if (transitioning) return;
      transitioning = true;
      let firstError: unknown;
      let hasError = false;
      try {
        for (const queuedTransition of transitions) {
          if (isClosed()) break;
          let nextSnapshot: SessionSnapshot | null;
          try {
            nextSnapshot = queuedTransition(snapshot);
          } catch (error) {
            if (!hasError) {
              firstError = error;
              hasError = true;
            }
            continue;
          }
          if (!nextSnapshot || isClosed()) continue;
          snapshot = nextSnapshot;
          for (const registration of Array.from(subscriptions)) {
            if (isClosed()) break;
            if (!registration.active) continue;
            try {
              registration.listener();
            } catch (error) {
              context.diagnostics.reportFault(error, {
                name: sessionDiagnosticEvents.subscriberFault,
              });
            }
          }
        }
      } finally {
        transitions.length = 0;
        transitioning = false;
      }
      if (hasError) throw firstError;
    };
    const resolveSelectionInput = (selection: SelectionInput): SelectionSnapshot => {
      assertActive();
      const captured = isPlainRecord(selection)
        ? { nodeIds: captureSelectionValues(selection.nodeIds), edgeIds: captureSelectionValues(selection.edgeIds) }
        : selection;
      assertActive();
      validateSelectionInput(captured);
      const normalized = createSelectionSnapshot(captured);
      const view = context.services.kernel.read();
      const missingNodeIds = Object.freeze(normalized.nodeIds.filter((id) => !view.query.getNode(id)));
      const missingEdgeIds = Object.freeze(normalized.edgeIds.filter((id) => !view.query.getEdge(id)));
      if (missingNodeIds.length > 0 || missingEdgeIds.length > 0) {
        throw new SessionError(
          'SELECTION_ENTITY_NOT_FOUND',
          'Selection contains entities that do not exist in the current Canvas View.',
          Object.freeze({ missingNodeIds, missingEdgeIds }),
        );
      }
      return normalized;
    };
    const updateSelection = (derive: (current: SelectionSnapshot) => SelectionSnapshot): void => {
      enqueueTransition((current) => {
        const nextSelection = derive(current.selection);
        return selectionsEqual(current.selection, nextSelection)
          ? null
          : createSessionSnapshot(nextSelection, current.viewport);
      });
    };
    const publishViewport = (viewport: Viewport): void => {
      enqueueTransition((current) =>
        viewportsEqual(current.viewport, viewport) ? null : createSessionSnapshot(current.selection, viewport),
      );
    };
    const resolveViewportInput = (viewport: Viewport): Viewport => {
      assertActive();
      const captured = isPlainRecord(viewport) ? { x: viewport.x, y: viewport.y, zoom: viewport.zoom } : viewport;
      assertActive();
      const issues = collectViewportIssues(captured);
      if (issues.length > 0) {
        throw new SessionError(
          'INVALID_VIEWPORT',
          'Viewport requires finite x and y values and a finite zoom greater than zero.',
          Object.freeze({ issues }),
        );
      }
      const normalized = Object.freeze({
        x: normalizeZero(captured.x),
        y: normalizeZero(captured.y),
        zoom: captured.zoom,
      });
      return config.constraints ? clampViewport(normalized, config.constraints) : normalized;
    };
    const service: SessionService = Object.freeze({
      getSnapshot(): SessionSnapshot {
        assertActive();
        return snapshot;
      },
      subscribe(listener: () => void): () => void {
        assertActive();
        if (typeof listener !== 'function') {
          throw new SessionError(
            'INVALID_SUBSCRIBER',
            'Session subscriber must be a function.',
            Object.freeze({ receivedType: describeReceivedType(listener) }),
          );
        }
        const registration: SubscriptionRegistration = { listener, active: true };
        subscriptions.push(registration);
        return () => {
          if (!registration.active) return;
          registration.active = false;
          const index = subscriptions.indexOf(registration);
          if (index >= 0) subscriptions.splice(index, 1);
        };
      },
      setSelection(selection: SelectionInput): void {
        const nextSelection = resolveSelectionInput(selection);
        updateSelection(() => nextSelection);
      },
      addToSelection(selection: SelectionInput): void {
        const added = resolveSelectionInput(selection);
        updateSelection((current) => mergeSelections(current, added));
      },
      removeFromSelection(selection: SelectionInput): void {
        const removed = resolveSelectionInput(selection);
        updateSelection((current) => subtractSelections(current, removed));
      },
      toggleSelection(selection: SelectionInput): void {
        const toggled = resolveSelectionInput(selection);
        updateSelection((current) => toggleSelections(current, toggled));
      },
      clearSelection(): void {
        assertActive();
        updateSelection(() => emptySelection);
      },
      setViewport(viewport: Viewport): void {
        const nextViewport = resolveViewportInput(viewport);
        const mutationSeq = ++viewportMutationSeq;
        try {
          cancelActiveTransition();
        } catch (error) {
          if (!isClosed() && viewportMutationSeq === mutationSeq) publishViewport(nextViewport);
          throw error;
        }
        assertActive();
        if (viewportMutationSeq !== mutationSeq) return;
        publishViewport(nextViewport);
      },
      async transitionViewport(target: Viewport, options?: ViewportTransitionOptions): Promise<boolean> {
        const nextTarget = resolveViewportInput(target);
        const resolvedOptions = captureTransitionOptions(options);
        assertActive();
        const mutationSeq = ++viewportMutationSeq;
        cancelActiveTransition();
        assertActive();
        if (viewportMutationSeq !== mutationSeq) return false;
        if (resolvedOptions.signal?.target.aborted) return false;
        assertActive();
        if (viewportMutationSeq !== mutationSeq) return false;
        if (resolvedOptions.durationMs === 0) {
          if (!transitioning) {
            publishViewport(nextTarget);
            return true;
          }
          let resolveImmediate!: (completed: boolean) => void;
          let rejectImmediate!: (error: unknown) => void;
          const completion = new Promise<boolean>((resolve, reject) => {
            resolveImmediate = resolve;
            rejectImmediate = reject;
          });
          const discard = (): void => resolveImmediate(false);
          pendingDiscards.add(discard);
          enqueueTransition((current) => {
            pendingDiscards.delete(discard);
            if (isClosed()) {
              resolveImmediate(false);
              return null;
            }
            let aborted = false;
            try {
              aborted = Boolean(resolvedOptions.signal?.target.aborted);
            } catch (error) {
              rejectImmediate(error);
              return null;
            }
            if (aborted || isClosed()) {
              resolveImmediate(false);
              return null;
            }
            resolveImmediate(true);
            return viewportsEqual(current.viewport, nextTarget)
              ? null
              : createSessionSnapshot(current.selection, nextTarget);
          });
          return completion;
        }
        const transition = createViewportTransition({
          target: nextTarget,
          options: resolvedOptions,
          constraints: config.constraints,
          isDisposed: isClosed,
          getViewportMutationSeq: () => viewportMutationSeq,
          publishViewport,
          onClear: (self) => {
            if (activeTransition === self) activeTransition = undefined;
          },
        });
        activeTransition = transition;
        if (transitioning) {
          const discardStart = (): void => {
            if (activeTransition === transition) transition.start(snapshot.viewport);
          };
          pendingDiscards.add(discardStart);
          enqueueTransition((current) => {
            pendingDiscards.delete(discardStart);
            if (activeTransition === transition) {
              transition.start(current.viewport);
            }
            return null;
          });
        } else {
          transition.start(snapshot.viewport);
        }
        return transition.completion;
      },
    });
    if (context.signal.aborted) {
      close();
    } else {
      context.signal.addEventListener('abort', close, { once: true });
    }
    const stopObservingCommits = context.services.kernel.observeCommits((commit) => {
      const reentrantCommit = context.services.kernel.read() !== commit.after;
      let hasNodeRemoval = reentrantCommit;
      let hasEdgeRemoval = reentrantCommit;
      if (!reentrantCommit) {
        for (const change of commit.changeSet.changes) {
          if (change.after !== null) continue;
          if (change.entity === 'node') hasNodeRemoval = true;
          else hasEdgeRemoval = true;
          if (hasNodeRemoval && hasEdgeRemoval) break;
        }
      }
      if (!hasNodeRemoval && !hasEdgeRemoval) return;
      enqueueTransition((current) => {
        const selection = current.selection;
        const nodeIds =
          hasNodeRemoval && selection.nodeIds.length > 0
            ? selection.nodeIds.filter((id) => commit.after.query.getNode(id))
            : selection.nodeIds;
        const edgeIds =
          hasEdgeRemoval && selection.edgeIds.length > 0
            ? selection.edgeIds.filter((id) => commit.after.query.getEdge(id))
            : selection.edgeIds;
        if (nodeIds.length === selection.nodeIds.length && edgeIds.length === selection.edgeIds.length) return null;
        return createSessionSnapshot(
          Object.freeze({
            nodeIds: nodeIds === selection.nodeIds ? selection.nodeIds : Object.freeze(nodeIds),
            edgeIds: edgeIds === selection.edgeIds ? selection.edgeIds : Object.freeze(edgeIds),
          }),
          current.viewport,
        );
      });
    });
    context.own(stopObservingCommits);
    context.own(() => {
      context.signal.removeEventListener('abort', close);
      try {
        cancelActiveTransition();
      } finally {
        close();
      }
    });
    return { session: service };
  },
});

type SessionTransition = (current: SessionSnapshot) => SessionSnapshot | null;

interface SubscriptionRegistration {
  readonly listener: () => void;
  active: boolean;
}

function captureSelectionValues(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  const captured: unknown[] = [];
  const length = +value.length;
  // Traverse owned indices lazily so allocation cannot hide an incoming read failure.
  for (const index of Array.prototype.keys.call({ length })) captured.push(value[index]);
  return captured;
}

function createSelectionSnapshot(selection: SelectionInput): SelectionSnapshot {
  const nodeIds = Object.freeze([...new Set(selection.nodeIds)].sort(compareIds));
  const edgeIds = Object.freeze([...new Set(selection.edgeIds)].sort(compareIds));
  return Object.freeze({ nodeIds, edgeIds });
}

function mergeSelections(current: SelectionSnapshot, added: SelectionSnapshot): SelectionSnapshot {
  if (added.nodeIds.length === 0 && added.edgeIds.length === 0) return current;
  return createSelectionSnapshot({
    nodeIds: [...current.nodeIds, ...added.nodeIds],
    edgeIds: [...current.edgeIds, ...added.edgeIds],
  });
}

function subtractSelections(current: SelectionSnapshot, removed: SelectionSnapshot): SelectionSnapshot {
  if (removed.nodeIds.length === 0 && removed.edgeIds.length === 0) return current;
  const removedNodes = new Set(removed.nodeIds);
  const removedEdges = new Set(removed.edgeIds);
  const nodeIds = current.nodeIds.filter((id) => !removedNodes.has(id));
  const edgeIds = current.edgeIds.filter((id) => !removedEdges.has(id));
  if (nodeIds.length === current.nodeIds.length && edgeIds.length === current.edgeIds.length) return current;
  return Object.freeze({ nodeIds: Object.freeze(nodeIds), edgeIds: Object.freeze(edgeIds) });
}

function toggleSelections(current: SelectionSnapshot, toggled: SelectionSnapshot): SelectionSnapshot {
  if (toggled.nodeIds.length === 0 && toggled.edgeIds.length === 0) return current;
  const nodeIds = new Set(current.nodeIds);
  for (const id of toggled.nodeIds) {
    if (nodeIds.has(id)) nodeIds.delete(id);
    else nodeIds.add(id);
  }
  const edgeIds = new Set(current.edgeIds);
  for (const id of toggled.edgeIds) {
    if (edgeIds.has(id)) edgeIds.delete(id);
    else edgeIds.add(id);
  }
  return createSelectionSnapshot({ nodeIds: [...nodeIds], edgeIds: [...edgeIds] });
}

function createSessionSnapshot(selection: SelectionSnapshot, viewport: Viewport): SessionSnapshot {
  return Object.freeze({ selection, viewport });
}

function selectionsEqual(left: SelectionSnapshot, right: SelectionSnapshot): boolean {
  return arraysEqual(left.nodeIds, right.nodeIds) && arraysEqual(left.edgeIds, right.edgeIds);
}

function arraysEqual<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

type ViewportIssue = DiagnosticAttributes;

function collectViewportIssues(viewport: unknown): readonly ViewportIssue[] {
  if (!isPlainRecord(viewport)) {
    const issue: ViewportIssue = Object.freeze({
      field: 'viewport',
      code: 'EXPECTED_OBJECT',
      receivedType: describeReceivedType(viewport),
    });
    return Object.freeze([issue]);
  }
  const issues: ViewportIssue[] = [];
  const x = Reflect.get(viewport, 'x');
  const y = Reflect.get(viewport, 'y');
  const zoom = Reflect.get(viewport, 'zoom');
  if (typeof x !== 'number' || !Number.isFinite(x)) issues.push(describeInvalidViewportNumber('x', x));
  if (typeof y !== 'number' || !Number.isFinite(y)) issues.push(describeInvalidViewportNumber('y', y));
  if (typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom <= 0) {
    issues.push(describeInvalidViewportNumber('zoom', zoom));
  }
  return Object.freeze(issues);
}

function describeInvalidViewportNumber(field: keyof Viewport, value: unknown): ViewportIssue {
  const code = field === 'zoom' ? 'EXPECTED_POSITIVE_NUMBER' : 'EXPECTED_FINITE_NUMBER';
  if (typeof value !== 'number') {
    return Object.freeze({ field, code, receivedType: describeReceivedType(value) });
  }
  if (!Number.isFinite(value)) {
    return Object.freeze({ field, code, receivedNumber: describeNonFiniteNumber(value) });
  }
  return Object.freeze({ field, code, value });
}

function describeReceivedType(value: unknown): string {
  return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
}

type SelectionInputIssue = DiagnosticAttributes;

function validateSelectionInput(selection: unknown): asserts selection is SelectionInput {
  const issues: SelectionInputIssue[] = [];
  if (!isPlainRecord(selection)) {
    issues.push(
      Object.freeze({
        field: 'selection',
        code: 'EXPECTED_OBJECT',
        receivedType: describeReceivedType(selection),
      }),
    );
  } else {
    collectSelectionFieldIssues('nodeIds', Reflect.get(selection, 'nodeIds'), issues);
    collectSelectionFieldIssues('edgeIds', Reflect.get(selection, 'edgeIds'), issues);
  }
  if (issues.length > 0) {
    throw new SessionError(
      'INVALID_SELECTION',
      'Selection requires NodeId and EdgeId arrays containing non-empty string identifiers.',
      Object.freeze({ issues: Object.freeze(issues) }),
    );
  }
}

function collectSelectionFieldIssues(
  field: 'nodeIds' | 'edgeIds',
  value: unknown,
  issues: SelectionInputIssue[],
): void {
  if (!Array.isArray(value)) {
    issues.push(Object.freeze({ field, code: 'EXPECTED_ARRAY', receivedType: describeReceivedType(value) }));
    return;
  }
  for (let index = 0; index < value.length; index += 1) {
    const id = value[index];
    if (typeof id !== 'string' || id.length === 0) {
      issues.push(
        Object.freeze({
          field,
          code: 'INVALID_ID',
          index,
          ...(typeof id === 'string' ? { value: id } : { receivedType: describeReceivedType(id) }),
        }),
      );
    }
  }
}
