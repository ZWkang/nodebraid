import type { CanvasCommit } from '@nodebraid/kernel';
import { commandService, type CommandRegistration } from '@nodebraid/plugin-command';
import { kernelService } from '@nodebraid/plugin-kernel';
import { portService } from '@nodebraid/plugin-port';
import { rendererService } from '@nodebraid/plugin-renderer';
import { sessionService } from '@nodebraid/plugin-session';
import { RendererError, type RendererInput } from '@nodebraid/renderer-api';
import type { PluginContext } from '@nodebraid/runtime-cordis';

import { createAlignmentSnap, type AlignmentSnapService } from './alignment-snap';
import { createConnectionFeedback, type ConnectionFeedbackService } from './connection-feedback';
import { ConnectionRules } from './connection-rule';
import type { EffectiveInteractionConfig } from './contracts';
import { createEdgeCommand, createEdgeHandler } from './create-edge-command';
import { createDeleteSelectionHandler, deleteSelectionCommand } from './delete-selection-command';
import { interactionDiagnosticEvents } from './diagnostic-events';
import { createGridSnap, type GridSnapService } from './grid-snap';
import { createHoverTracker, type InteractionHoverService } from './hover-service';
import { InteractionError } from './interaction-error';
import { createInteractionMode, type InteractionModeService } from './interaction-mode';
import { createMoveNodesHandler, moveNodesCommand } from './move-nodes-command';
import { createResizeNodeHandler, resizeNodeCommand } from './resize-node-command';
import { createUpdateEdgeWaypointsHandler, updateEdgeWaypointsCommand } from './update-edge-waypoints-command';
import type { NodePlacementService } from './node-placement';
import { createReconnectEdgeHandler, reconnectEdgeCommand } from './reconnect-edge-command';
import { createSelectAllHandler, selectAllCommand } from './select-all-command';
import { createSelectModeHandler } from './select-mode';
import type { InteractionShortcutService } from './shortcut-contracts';
import { createShortcutRuntime } from './shortcut-runtime';
import type { InteractionToolService } from './tool-contracts';
import { createInteractionToolHost } from './tool-host';

type InteractionRequirements = {
  readonly renderer: typeof rendererService;
  readonly session: typeof sessionService;
  readonly commands: typeof commandService;
  readonly kernel: typeof kernelService;
  readonly ports: typeof portService;
};

/** @internal */
export function activateInteractionRuntime(
  context: PluginContext<InteractionRequirements>,
  config: EffectiveInteractionConfig,
): {
  readonly feedback: ConnectionFeedbackService;
  readonly shortcuts: InteractionShortcutService;
  readonly placement: NodePlacementService;
  readonly gridSnap: GridSnapService;
  readonly alignmentSnap: AlignmentSnapService;
  readonly hover: InteractionHoverService;
  readonly mode: InteractionModeService;
  readonly tools: InteractionToolService;
} {
  const renderer = context.services.renderer;
  const session = context.services.session;
  const kernel = context.services.kernel;
  const commands = context.services.commands;
  const ports = context.services.ports;
  const rules = config.connectionRule && new ConnectionRules(kernel, ports, config.connectionRule, context.signal);

  let closing = false;
  let moveRegistration: CommandRegistration | undefined;
  let resizeRegistration: CommandRegistration | undefined;
  let updateEdgeWaypointsRegistration: CommandRegistration | undefined;
  let createEdgeRegistration: CommandRegistration | undefined;
  let reconnectEdgeRegistration: CommandRegistration | undefined;
  let deleteSelectionRegistration: CommandRegistration | undefined;
  let selectAllRegistration: CommandRegistration | undefined;
  let stopKernel = (): void => undefined;
  let stopSession = (): void => undefined;
  let stopPorts = (): void => undefined;
  let stopInput = (): void => undefined;

  const feedback = createConnectionFeedback(context.signal, (error) =>
    context.diagnostics.reportFault(error, { name: interactionDiagnosticEvents.connectionFeedbackFault }),
  );
  const gridSnap = createGridSnap(config.gridSnap, context.signal, (error) =>
    context.diagnostics.reportFault(error, { name: interactionDiagnosticEvents.gridSnapFault }),
  );
  const alignmentSnap = createAlignmentSnap(config.alignmentSnap, context.signal, (error) =>
    context.diagnostics.reportFault(error, { name: interactionDiagnosticEvents.alignmentSnapFault }),
  );
  const hover = createHoverTracker(context.signal, (error) =>
    context.diagnostics.reportFault(error, { name: interactionDiagnosticEvents.hoverFault }),
  );
  // Sole InteractionProjection binding for this Renderer Activation (ADR-0064 / ADR-0097).
  const projection = renderer.bindInteractionProjection();

  let selectMode!: ReturnType<typeof createSelectModeHandler>;
  let toolHost!: ReturnType<typeof createInteractionToolHost>;

  const mode = createInteractionMode(
    config.mode,
    context.signal,
    (error) => context.diagnostics.reportFault(error, { name: interactionDiagnosticEvents.modeFault }),
    () => selectMode.cancelEditingForReadOnly(),
  );

  const shortcutRuntime = createShortcutRuntime({
    commands,
    diagnostics: context.diagnostics,
    signal: context.signal,
    getActiveGestureType: () =>
      toolHost.isCustomToolActive() ? toolHost.getActiveGestureType() : selectMode.getActiveGestureType(),
    getMode: mode.current,
  });
  context.own(() => shortcutRuntime.dispose());

  selectMode = createSelectModeHandler({
    renderer,
    session,
    kernel,
    commands,
    ports,
    projection,
    diagnostics: context.diagnostics,
    config,
    rules,
    publishFeedback: feedback.publish,
    getGridSnap: gridSnap.current,
    getAlignmentSnap: alignmentSnap.current,
    getHoverTarget: hover.getTarget,
    getMode: mode.current,
    handleShortcutInput: shortcutRuntime.handleInput,
    isClosing: () => closing,
    isSelectModeActive: () => !closing && !toolHost.isCustomToolActive(),
    beforePlacementBegin: () => {
      if (toolHost.hasActiveGesture()) {
        throw new InteractionError(
          'PLACEMENT_BUSY',
          'An active Interaction Tool gesture must finish before Node placement.',
        );
      }
      if (toolHost.isCustomToolActive()) {
        toolHost.cancelActiveTool('switch');
      }
      if (closing) {
        throw new InteractionError('PLACEMENT_DISPOSED', 'Node Placement Service is disposed.');
      }
      if (toolHost.isCustomToolActive()) {
        throw new InteractionError(
          'PLACEMENT_BUSY',
          'An active Interaction Tool must deactivate before Node placement.',
        );
      }
    },
  });

  toolHost = createInteractionToolHost({
    projection,
    renderer,
    kernel,
    session,
    commands,
    ports,
    diagnostics: context.diagnostics,
    signal: context.signal,
    onBeforeLeaveSelect: () => selectMode.cancelForToolSwitch(),
    onActiveGesture: () => hover.clear(),
  });

  context.signal.addEventListener('abort', () => {
    closing = true;
  });

  context.own(async () => {
    closing = true;
    const cleanupErrors: unknown[] = [];
    const attempt = (cleanup: () => void): void => {
      try {
        cleanup();
      } catch (error) {
        cleanupErrors.push(error);
      }
    };
    attempt(stopInput);
    attempt(stopSession);
    attempt(stopPorts);
    attempt(stopKernel);
    attempt(() => hover.dispose());
    attempt(() => mode.dispose());
    attempt(() => projection.dispose());
    cleanupErrors.push(...toolHost.dispose({ clearProjection: false }));
    selectMode.dispose(cleanupErrors);
    for (const registration of [
      moveRegistration,
      resizeRegistration,
      updateEdgeWaypointsRegistration,
      createEdgeRegistration,
      reconnectEdgeRegistration,
      deleteSelectionRegistration,
      selectAllRegistration,
    ]) {
      if (!registration) continue;
      try {
        await registration.dispose();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(cleanupErrors, 'Interaction Runtime cleanup failed.');
    }
  });

  moveRegistration = commands.register(moveNodesCommand, createMoveNodesHandler(kernel));
  resizeRegistration = commands.register(resizeNodeCommand, createResizeNodeHandler(kernel, config.minNodeSize));
  updateEdgeWaypointsRegistration = commands.register(
    updateEdgeWaypointsCommand,
    createUpdateEdgeWaypointsHandler(kernel),
  );
  createEdgeRegistration = commands.register(createEdgeCommand, createEdgeHandler(kernel, ports, rules));
  reconnectEdgeRegistration = commands.register(reconnectEdgeCommand, createReconnectEdgeHandler(kernel, ports, rules));
  deleteSelectionRegistration = commands.register(deleteSelectionCommand, createDeleteSelectionHandler(kernel));
  selectAllRegistration = commands.register(selectAllCommand, createSelectAllHandler(kernel, session));

  const reapplyToolProjectionSafely = (): void => {
    try {
      toolHost.reapplyProjection();
    } catch (error) {
      if (error instanceof RendererError && error.code === 'INTERACTION_OUT_OF_SYNC') {
        toolHost.cancelActiveTool('reset');
        return;
      }
      throw error;
    }
  };

  stopKernel = kernel.observeCommits((commit) => {
    if (closing) return;
    if (isDocumentResetCommit(commit)) {
      hover.clear();
      if (closing) return;
    }
    if (toolHost.isCustomToolActive()) {
      if (isDocumentResetCommit(commit)) {
        toolHost.cancelActiveTool('reset');
      } else {
        reapplyToolProjectionSafely();
      }
      return;
    }
    selectMode.onKernelCommit(commit);
  });

  stopPorts = ports.subscribe(() => {
    if (closing) return;
    selectMode.onPortsChanged();
    if (toolHost.isCustomToolActive()) {
      reapplyToolProjectionSafely();
    }
  });

  stopSession = session.subscribe(() => {
    if (closing) return;
    if (toolHost.isCustomToolActive()) {
      reapplyToolProjectionSafely();
      return;
    }
    selectMode.onSessionChanged();
  });

  const hasActiveGesture = (): boolean =>
    toolHost.isCustomToolActive() ? toolHost.hasActiveGesture() : selectMode.getActiveGestureType() !== undefined;

  const routeCustomToolInput = (input: RendererInput, phase: 'dispatch' | 'disposition') => {
    if ((input.type === 'key.down' || input.type === 'key.up') && input.isComposing === true) {
      return undefined;
    }
    if (input.type === 'key.down' && input.code === 'Escape') {
      if (phase === 'dispatch') toolHost.cancelActiveTool('escape');
      return { defaultAction: 'prevent' as const };
    }
    if (input.type === 'key.down' || input.type === 'key.up') {
      const shortcutDisposition =
        phase === 'dispatch' ? shortcutRuntime.handleInput(input) : shortcutRuntime.decideDisposition(input);
      if (shortcutDisposition) return shortcutDisposition;
    }
    return phase === 'dispatch' ? toolHost.handleInput(input) : toolHost.decideDisposition(input);
  };

  // Sole Renderer Input consumer for this Renderer Activation (ADR-0064 / ADR-0097).
  stopInput = renderer.subscribeInput(
    (input) => {
      if (closing) return;
      if (input.type === 'pointer.leave' || input.type === 'focus.lost') {
        hover.clear();
        if (closing) return;
      }
      const result = toolHost.isCustomToolActive()
        ? routeCustomToolInput(input, 'dispatch')
        : selectMode.handleInput(input);
      if (closing) return result;
      if (hasActiveGesture()) {
        hover.clear();
      } else if (input.type === 'pointer.move') {
        const { screenPoint } = input;
        const point = Object.freeze({ x: screenPoint.x, y: screenPoint.y });
        hover.update(renderer.hitTest(point), point);
      }
      return result;
    },
    (input) => {
      if (closing) return undefined;
      if (toolHost.isCustomToolActive()) return routeCustomToolInput(input, 'disposition');
      const selectDisposition = selectMode.decideDisposition(input);
      if (selectDisposition) return selectDisposition;
      return input.type === 'key.down' || input.type === 'key.up'
        ? shortcutRuntime.decideDisposition(input)
        : undefined;
    },
  );

  return {
    feedback: feedback.service,
    shortcuts: shortcutRuntime.service,
    placement: selectMode.placement,
    gridSnap: gridSnap.service,
    alignmentSnap: alignmentSnap.service,
    hover: hover.service,
    mode: mode.service,
    tools: toolHost.service,
  };
}

function isDocumentResetCommit(commit: CanvasCommit): boolean {
  return commit.changeSet.commandId === 'history.establish-baseline' || commit.changeSet.origin === 'reset';
}
