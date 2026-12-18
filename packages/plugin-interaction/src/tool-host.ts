import {
  DiagnosticsError,
  DiagnosticValueError,
  normalizeDiagnosticAttributes,
  type DiagnosticAttributes,
  type DiagnosticEventInput,
  type PluginDiagnostics,
} from '@nodebraid/diagnostics';
import type { InteractionProjection } from '@nodebraid/interaction-api';
import type { CommandService } from '@nodebraid/plugin-command';
import type { KernelService } from '@nodebraid/plugin-kernel';
import type { PortService } from '@nodebraid/plugin-port';
import type { InteractionProjectionBinding, RendererService } from '@nodebraid/plugin-renderer';
import type { SessionService } from '@nodebraid/plugin-session';
import type { HitResult, InputDisposition, RendererInput, ScreenPoint } from '@nodebraid/renderer-api';

import { interactionDiagnosticEvents } from './diagnostic-events';
import { InteractionError } from './interaction-error';
import { captureInteractionProjection } from './projection-capture';
import type {
  InteractionTool,
  InteractionToolCancelReason,
  InteractionToolContext,
  InteractionToolRegistration,
  InteractionToolService,
  InteractionToolSnapshot,
} from './tool-contracts';

export const DEFAULT_INTERACTION_TOOL_ID = 'select';

const PREVENT_DISPOSITION: InputDisposition = Object.freeze({ defaultAction: 'prevent' });

interface CapturedTool {
  readonly id: string;
  readonly onActivate?: (context: InteractionToolContext) => void;
  readonly onDeactivate?: () => void;
  readonly onInput?: (input: RendererInput, context: InteractionToolContext) => void | InputDisposition;
  readonly decideDisposition?: (input: RendererInput) => void | InputDisposition;
  readonly onCancel?: (reason: InteractionToolCancelReason) => void;
}

interface RegisteredToolEntry {
  readonly tool: CapturedTool;
  disposed: boolean;
}

interface ActiveToolActivation {
  readonly entry: RegisteredToolEntry;
  readonly context: InteractionToolContext;
  readonly capturedPointerIds: Set<number>;
  revoked: boolean;
  currentProjection: InteractionProjection | null;
  projectionGeneration: number;
}

export interface InteractionToolHostOptions {
  readonly projection: InteractionProjectionBinding;
  readonly renderer: RendererService;
  readonly kernel: KernelService;
  readonly session: SessionService;
  readonly commands: CommandService;
  readonly ports: PortService;
  readonly diagnostics: PluginDiagnostics;
  readonly signal: AbortSignal;
  readonly onBeforeLeaveSelect: () => void;
  readonly onActiveGesture?: () => void;
}

export interface InteractionToolHost {
  readonly service: InteractionToolService;
  isCustomToolActive(): boolean;
  hasActiveGesture(): boolean;
  getActiveGestureType(): string | undefined;
  handleInput(input: RendererInput): void | InputDisposition;
  decideDisposition(input: RendererInput): void | InputDisposition;
  cancelActiveTool(reason: InteractionToolCancelReason): void;
  reapplyProjection(): void;
  dispose(options: { readonly clearProjection: boolean }): readonly unknown[];
}

/** @internal */
export function createInteractionToolHost(options: InteractionToolHostOptions): InteractionToolHost {
  const {
    projection,
    renderer,
    kernel,
    session,
    commands,
    ports,
    diagnostics,
    signal,
    onBeforeLeaveSelect,
    onActiveGesture,
  } = options;
  const registeredTools = new Map<string, RegisteredToolEntry>();
  const listeners = new Set<() => void>();
  const pendingNotifications: InteractionToolSnapshot[] = [];
  let activeToolId = DEFAULT_INTERACTION_TOOL_ID;
  let activeActivation: ActiveToolActivation | undefined;
  let snapshot: InteractionToolSnapshot = createToolSnapshot(activeToolId, registeredTools);
  let lastQueuedSnapshot: InteractionToolSnapshot = snapshot;
  let notifying = false;
  let transitionDepth = 0;
  let disposed = false;
  let transitionGeneration = 0;

  const isEnded = (): boolean => disposed || signal.aborted;

  const assertActiveService = (): void => {
    if (isEnded()) {
      throw new InteractionError('TOOL_DISPOSED', 'Interaction Tool Service Activation has ended.');
    }
  };

  signal.addEventListener('abort', () => {
    listeners.clear();
    pendingNotifications.length = 0;
  });

  const syncSnapshot = (): InteractionToolSnapshot => {
    const next = createToolSnapshot(activeToolId, registeredTools);
    if (!snapshotsEqual(snapshot, next)) snapshot = next;
    return snapshot;
  };

  const notifySnapshot = (): void => {
    if (isEnded()) return;
    const current = syncSnapshot();
    if (transitionDepth > 0) return;
    if (snapshotsEqual(lastQueuedSnapshot, current)) return;
    lastQueuedSnapshot = current;
    pendingNotifications.push(current);
    if (notifying) return;
    notifying = true;
    try {
      while (pendingNotifications.length > 0 && !isEnded()) {
        pendingNotifications.shift();
        for (const listener of Array.from(listeners)) {
          if (!listeners.has(listener)) continue;
          try {
            listener();
          } catch (error) {
            diagnostics.reportFault(error, { name: interactionDiagnosticEvents.toolFault });
          }
        }
      }
    } finally {
      notifying = false;
    }
  };

  const withTransition = <Result>(operation: () => Result): Result => {
    transitionDepth += 1;
    try {
      return operation();
    } finally {
      transitionDepth -= 1;
      if (transitionDepth === 0) {
        notifySnapshot();
      }
    }
  };

  const createActivation = (entry: RegisteredToolEntry): ActiveToolActivation => {
    const capturedPointerIds = new Set<number>();
    const assertWritable = (): void => {
      if (isEnded() || entry.disposed) {
        throw new InteractionError('TOOL_DISPOSED', 'Interaction Tool registration or Activation has been disposed.', {
          toolId: entry.tool.id,
        });
      }
      if (activation.revoked || activeActivation !== activation) {
        throw new InteractionError(
          'TOOL_INACTIVE',
          'Only the active Interaction Tool can use its Interaction context.',
          {
            toolId: entry.tool.id,
          },
        );
      }
    };
    const toolDiagnostics: PluginDiagnostics = Object.freeze({
      emit(input: DiagnosticEventInput): void {
        assertWritable();
        if ((typeof input !== 'object' && typeof input !== 'function') || input === null) {
          diagnostics.emit(input);
          return;
        }
        diagnostics.emit({
          get name() {
            return Reflect.get(input, 'name') as DiagnosticEventInput['name'];
          },
          get level() {
            return Reflect.get(input, 'level') as DiagnosticEventInput['level'];
          },
          get attributes() {
            return tagToolAttributes(Reflect.get(input, 'attributes'), entry.tool.id);
          },
          get error() {
            return Reflect.get(input, 'error');
          },
        });
      },
      reportFault(error: unknown, input: Omit<DiagnosticEventInput, 'level' | 'error'>): void {
        assertWritable();
        if ((typeof input !== 'object' && typeof input !== 'function') || input === null) {
          diagnostics.reportFault(error, input);
          return;
        }
        diagnostics.reportFault(error, {
          get name() {
            return Reflect.get(input, 'name') as DiagnosticEventInput['name'];
          },
          get attributes() {
            return tagToolAttributes(Reflect.get(input, 'attributes'), entry.tool.id);
          },
        });
      },
    });
    const context: InteractionToolContext = Object.freeze({
      kernel,
      session,
      commands,
      ports,
      diagnostics: toolDiagnostics,
      setProjection(nextProjection: InteractionProjection | null): void {
        assertWritable();
        const captured = captureInteractionProjection(nextProjection);
        assertWritable();
        const writeGeneration = ++activation.projectionGeneration;
        const previousProjection = activation.currentProjection;
        activation.currentProjection = captured;
        try {
          projection.update(captured);
        } catch (error) {
          if (
            !activation.revoked &&
            activeActivation === activation &&
            activation.projectionGeneration === writeGeneration
          ) {
            activation.currentProjection = previousProjection;
          }
          throw error;
        }
        if (
          captured !== null &&
          !activation.revoked &&
          activeActivation === activation &&
          activation.projectionGeneration === writeGeneration
        ) {
          onActiveGesture?.();
        }
      },
      capturePointer(pointerId: number): void {
        assertWritable();
        renderer.capturePointer(pointerId);
        capturedPointerIds.add(pointerId);
        if (!activation.revoked && activeActivation === activation) {
          onActiveGesture?.();
        }
      },
      releasePointer(pointerId: number): void {
        assertWritable();
        renderer.releasePointer(pointerId);
        capturedPointerIds.delete(pointerId);
      },
      hitTest(point: ScreenPoint): HitResult | null {
        assertWritable();
        return renderer.hitTest(point);
      },
      focus(): void {
        assertWritable();
        renderer.focus();
      },
    });
    const activation: ActiveToolActivation = {
      entry,
      context,
      capturedPointerIds,
      revoked: false,
      currentProjection: null,
      projectionGeneration: 0,
    };
    return activation;
  };

  const cleanupActivationResources = (
    activation: ActiveToolActivation,
    clearProjection: boolean,
    errors: unknown[],
  ): void => {
    const shouldClearProjection = clearProjection && activation.currentProjection !== null;
    const capturedPointers = Array.from(activation.capturedPointerIds);
    activation.currentProjection = null;
    activation.capturedPointerIds.clear();
    if (shouldClearProjection) attemptInto(errors, () => projection.update(null));
    for (const pointerId of capturedPointers) {
      attemptInto(errors, () => renderer.releasePointer(pointerId));
    }
  };

  const teardownActiveTool = (reason: InteractionToolCancelReason, clearProjection: boolean): unknown[] => {
    const activation = activeActivation;
    if (!activation) return [];
    const hadGesture = activation.currentProjection !== null || activation.capturedPointerIds.size > 0;
    activation.revoked = true;
    activeActivation = undefined;
    activeToolId = DEFAULT_INTERACTION_TOOL_ID;
    syncSnapshot();
    const errors: unknown[] = [];
    cleanupActivationResources(activation, clearProjection, errors);
    attemptInto(errors, () => activation.entry.tool.onCancel?.(reason));
    attemptInto(errors, () => activation.entry.tool.onDeactivate?.());
    if (hadGesture) {
      attemptInto(errors, () =>
        diagnostics.emit({
          name: interactionDiagnosticEvents.gestureCancelled,
          level: 'info',
          attributes: { gestureType: 'tool', toolId: activation.entry.tool.id, reason },
        }),
      );
    }
    return errors;
  };

  const activateEntry = (entry: RegisteredToolEntry): void => {
    const activation = createActivation(entry);
    activeActivation = activation;
    activeToolId = entry.tool.id;
    syncSnapshot();
    try {
      entry.tool.onActivate?.(activation.context);
    } catch (error) {
      if (activeActivation === activation) {
        activation.revoked = true;
        activeActivation = undefined;
        activeToolId = DEFAULT_INTERACTION_TOOL_ID;
        syncSnapshot();
        const cleanupErrors: unknown[] = [];
        cleanupActivationResources(activation, !isEnded(), cleanupErrors);
        if (cleanupErrors.length > 0) {
          throw new AggregateError([error, ...cleanupErrors], 'Interaction Tool activation and cleanup failed.');
        }
      }
      throw error;
    }
  };

  const hasActiveGesture = (): boolean =>
    activeActivation !== undefined &&
    (activeActivation.capturedPointerIds.size > 0 || activeActivation.currentProjection !== null);

  const service: InteractionToolService = Object.freeze({
    register(tool: InteractionTool): InteractionToolRegistration {
      assertActiveService();
      const captured = captureTool(tool);
      if (registeredTools.has(captured.id)) {
        throw new InteractionError(
          'TOOL_ALREADY_REGISTERED',
          `Interaction Tool "${captured.id}" is already registered.`,
          { toolId: captured.id },
        );
      }
      const entry: RegisteredToolEntry = { tool: captured, disposed: false };
      registeredTools.set(captured.id, entry);
      notifySnapshot();
      return Object.freeze({
        dispose(): void {
          if (entry.disposed) return;
          entry.disposed = true;
          if (registeredTools.get(captured.id) === entry) {
            registeredTools.delete(captured.id);
          }
          if (activeActivation?.entry === entry) {
            transitionGeneration += 1;
            const errors = withTransition(() => teardownActiveTool('dispose', !isEnded()));
            throwCollectedErrors(errors, 'Interaction Tool disposal cleanup failed.');
            return;
          }
          notifySnapshot();
        },
      });
    },
    setActiveTool(toolId: string): void {
      assertActiveService();
      if (typeof toolId !== 'string' || toolId.length === 0) {
        throw new InteractionError('INVALID_TOOL', 'Interaction Tool id must be a non-empty string.');
      }
      if (toolId !== DEFAULT_INTERACTION_TOOL_ID && !registeredTools.has(toolId)) {
        throw new InteractionError('TOOL_NOT_FOUND', `Interaction Tool "${toolId}" is not registered.`, { toolId });
      }
      if (toolId === activeToolId) {
        if (transitionDepth > 0) {
          transitionGeneration += 1;
        }
        return;
      }
      const myGeneration = ++transitionGeneration;
      withTransition(() => {
        if (activeToolId === DEFAULT_INTERACTION_TOOL_ID) {
          onBeforeLeaveSelect();
          if (isEnded() || transitionGeneration !== myGeneration) return;
          const target = registeredTools.get(toolId);
          if (!target || target.disposed) {
            throw new InteractionError('TOOL_NOT_FOUND', `Interaction Tool "${toolId}" is not registered.`, { toolId });
          }
          activateEntry(target);
          return;
        }
        const teardownErrors = teardownActiveTool('switch', true);
        if (teardownErrors.length > 0) {
          throwCollectedErrors(teardownErrors, 'Interaction Tool switch cleanup failed.');
        }
        if (isEnded() || transitionGeneration !== myGeneration) return;
        if (toolId === DEFAULT_INTERACTION_TOOL_ID) return;
        const target = registeredTools.get(toolId);
        if (!target || target.disposed) {
          throw new InteractionError('TOOL_NOT_FOUND', `Interaction Tool "${toolId}" is not registered.`, { toolId });
        }
        activateEntry(target);
      });
    },
    getSnapshot(): InteractionToolSnapshot {
      assertActiveService();
      return snapshot;
    },
    subscribe(listener: () => void): () => void {
      assertActiveService();
      if (typeof listener !== 'function') {
        throw new TypeError('Interaction Tool subscriber must be a function.');
      }
      const notify = () => listener();
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
  });

  return {
    service,
    isCustomToolActive(): boolean {
      return activeActivation !== undefined;
    },
    hasActiveGesture,
    getActiveGestureType(): string | undefined {
      return hasActiveGesture() ? 'tool' : undefined;
    },
    handleInput(input: RendererInput): void | InputDisposition {
      const activation = activeActivation;
      if (!activation) return undefined;
      const endsPointer = input.type === 'pointer.up' || input.type === 'pointer.cancel';
      const toolId = activation.entry.tool.id;
      let result: void | InputDisposition = undefined;
      let inputError: unknown;
      let failed = false;
      try {
        result = normalizeToolDisposition(
          activation.entry.tool.onInput?.(input, activation.context),
          toolId,
          'onInput',
        );
      } catch (error) {
        failed = true;
        inputError = error;
      }
      if (endsPointer && activation.capturedPointerIds.has(input.pointerId)) {
        activation.capturedPointerIds.delete(input.pointerId);
        try {
          renderer.releasePointer(input.pointerId);
        } catch (cleanupError) {
          const reportedError = failed
            ? new AggregateError(
                [inputError, cleanupError],
                'Interaction Tool input handling and pointer cleanup failed.',
              )
            : cleanupError;
          diagnostics.reportFault(reportedError, {
            name: interactionDiagnosticEvents.toolFault,
            attributes: { toolId, phase: 'onInput' },
          });
          return undefined;
        }
      }
      if (failed) {
        diagnostics.reportFault(inputError, {
          name: interactionDiagnosticEvents.toolFault,
          attributes: { toolId, phase: 'onInput' },
        });
        return undefined;
      }
      return result;
    },
    decideDisposition(input: RendererInput): void | InputDisposition {
      const activation = activeActivation;
      const decide = activation?.entry.tool.decideDisposition;
      if (!activation || !decide) return undefined;
      try {
        return normalizeToolDisposition(decide(input), activation.entry.tool.id, 'decideDisposition');
      } catch (error) {
        diagnostics.reportFault(error, {
          name: interactionDiagnosticEvents.toolFault,
          attributes: { toolId: activation.entry.tool.id, phase: 'decideDisposition' },
        });
        return undefined;
      }
    },
    cancelActiveTool(reason: InteractionToolCancelReason): void {
      if (!activeActivation) return;
      transitionGeneration += 1;
      const errors = withTransition(() => teardownActiveTool(reason, !isEnded()));
      throwCollectedErrors(errors, 'Interaction Tool cancellation failed.');
    },
    reapplyProjection(): void {
      const current = activeActivation?.currentProjection;
      if (!current) return;
      projection.update(current);
    },
    dispose(disposeOptions: { readonly clearProjection: boolean }): readonly unknown[] {
      disposed = true;
      transitionGeneration += 1;
      const errors = withTransition(() => teardownActiveTool('dispose', disposeOptions.clearProjection));
      for (const entry of registeredTools.values()) {
        entry.disposed = true;
      }
      registeredTools.clear();
      listeners.clear();
      pendingNotifications.length = 0;
      return errors;
    },
  };
}

function attemptInto(errors: unknown[], operation: () => void): void {
  try {
    operation();
  } catch (error) {
    errors.push(error);
  }
}

function throwCollectedErrors(errors: readonly unknown[], message: string): void {
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, message);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInputDisposition(value: unknown): value is InputDisposition {
  if (!isObjectRecord(value)) return false;
  const keys = Reflect.ownKeys(value);
  return keys.length === 1 && keys[0] === 'defaultAction' && Reflect.get(value, 'defaultAction') === 'prevent';
}

function normalizeToolDisposition(
  received: unknown,
  toolId: string,
  phase: 'onInput' | 'decideDisposition',
): InputDisposition | undefined {
  if (received === undefined) return undefined;
  if (!isInputDisposition(received)) {
    throw new InteractionError('INVALID_TOOL', `Interaction Tool ${phase} returned an invalid disposition.`, {
      toolId,
      phase,
      receivedType: received === null ? 'null' : typeof received,
    });
  }
  return PREVENT_DISPOSITION;
}

function tagToolAttributes(attributes: unknown, toolId: string): DiagnosticAttributes {
  if (attributes === undefined || attributes === null) return Object.freeze({ toolId });
  if (typeof attributes !== 'object' || Array.isArray(attributes)) {
    const details: DiagnosticAttributes = Array.isArray(attributes)
      ? { path: 'attributes', issue: 'NON_PLAIN_OBJECT', receivedClass: 'Array' }
      : { path: 'attributes', issue: 'NON_PLAIN_OBJECT', receivedType: typeof attributes };
    throw new DiagnosticsError('INVALID_DIAGNOSTIC_VALUE', 'Diagnostic Event attributes must be JSON-safe.', details);
  }
  try {
    const normalized = normalizeDiagnosticAttributes(attributes as DiagnosticAttributes);
    return Object.freeze({ ...normalized, toolId });
  } catch (error) {
    if (error instanceof DiagnosticValueError) {
      throw new DiagnosticsError(
        'INVALID_DIAGNOSTIC_VALUE',
        'Diagnostic Event attributes must be JSON-safe.',
        error.details,
        { cause: error },
      );
    }
    throw error;
  }
}

function captureTool(value: unknown): CapturedTool {
  if (!isObjectRecord(value)) {
    throw new InteractionError('INVALID_TOOL', 'Interaction Tool must be an object.');
  }
  const id: unknown = Reflect.get(value, 'id');
  if (typeof id !== 'string' || id.trim().length === 0 || id.trim() !== id) {
    throw new InteractionError('INVALID_TOOL', 'Interaction Tool id must be a non-empty trimmed string.');
  }
  if (id === DEFAULT_INTERACTION_TOOL_ID) {
    throw new InteractionError(
      'RESERVED_TOOL_ID',
      `Interaction Tool id "${DEFAULT_INTERACTION_TOOL_ID}" is reserved for the built-in default tool.`,
      { toolId: id },
    );
  }
  const onActivate = captureOptionalCallback(value, 'onActivate', id);
  const onDeactivate = captureOptionalCallback(value, 'onDeactivate', id);
  const onInput = captureOptionalCallback(value, 'onInput', id);
  const decideDisposition = captureOptionalCallback(value, 'decideDisposition', id);
  const onCancel = captureOptionalCallback(value, 'onCancel', id);
  return Object.freeze({
    id,
    ...(onActivate === undefined ? {} : { onActivate }),
    ...(onDeactivate === undefined ? {} : { onDeactivate }),
    ...(onInput === undefined ? {} : { onInput }),
    ...(decideDisposition === undefined ? {} : { decideDisposition }),
    ...(onCancel === undefined ? {} : { onCancel }),
  });
}

function captureOptionalCallback<Field extends keyof Omit<CapturedTool, 'id'>>(
  source: object,
  field: Field,
  toolId: string,
): CapturedTool[Field] {
  const candidate: unknown = Reflect.get(source, field);
  if (candidate === undefined) return undefined;
  if (typeof candidate !== 'function') {
    throw new InteractionError('INVALID_TOOL', `Interaction Tool ${field} must be a function.`, {
      toolId,
      field,
    });
  }
  return candidate as CapturedTool[Field];
}

function createToolSnapshot(
  activeToolId: string,
  registeredTools: ReadonlyMap<string, RegisteredToolEntry>,
): InteractionToolSnapshot {
  const customIds = Array.from(registeredTools.keys()).sort(compareIds);
  return Object.freeze({
    activeToolId,
    toolIds: Object.freeze([DEFAULT_INTERACTION_TOOL_ID, ...customIds]),
  });
}

function snapshotsEqual(left: InteractionToolSnapshot, right: InteractionToolSnapshot): boolean {
  return (
    left.activeToolId === right.activeToolId &&
    left.toolIds.length === right.toolIds.length &&
    left.toolIds.every((id, index) => id === right.toolIds[index])
  );
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
