import { test } from 'bun:test';

import type { Command } from '@nodebraid/plugin-command';
import type { SelectionSnapshot } from '@nodebraid/plugin-session';
import type { Plugin } from '@nodebraid/runtime-cordis';

import {
  createEdgeCommand,
  deleteSelectionCommand,
  gridSnapService,
  interactionHoverService,
  interactionModeService,
  interactionPlugin,
  interactionShortcutService,
  interactionToolService,
  moveNodesCommand,
  nodePlacementService,
  reconnectEdgeCommand,
  selectAllCommand,
  type AutoPanConfig,
  type BoxSelectionConfig,
  type BoxSelectionMode,
  type CreateEdgeInput,
  type CreateEdgeResult,
  type DeleteSelectionInput,
  type DeleteSelectionResult,
  type GridSnap,
  type GridSnapService,
  type HoverSnapshot,
  type InteractionConfig,
  type InteractionErrorCode,
  type InteractionHoverService,
  type InteractionMode,
  type InteractionModeService,
  type InteractionShortcutBinding,
  type InteractionShortcutService,
  type InteractionTool,
  type InteractionToolCancelReason,
  type InteractionToolContext,
  type InteractionToolRegistration,
  type InteractionToolService,
  type InteractionToolSnapshot,
  type InteractionWheelMode,
  type KeyboardActivationTarget,
  type KeyboardNavigationConfig,
  type MoveNodesInput,
  type MoveNodesResult,
  type NodeMaterializer,
  type NodePlacement,
  type NodePlacementResult,
  type NodePlacementService,
  type ReconnectEdgeInput,
  type ReconnectEdgeResult,
  type ZoomShortcutsConfig,
} from '../src';

test('publishes Interaction as a Runtime Plugin with a narrow Shortcut contribution Service', () => {
  const plugin: Plugin<InteractionConfig | undefined> = interactionPlugin;
  const shortcutService: typeof interactionShortcutService = interactionShortcutService;
  const verifyShortcutService = (service: InteractionShortcutService) => service;
  const verifyCommand = (input: MoveNodesInput): MoveNodesResult | PromiseLike<MoveNodesResult> => {
    void input;
    return Promise.resolve(null);
  };
  expectCommand(moveNodesCommand.id);
  void plugin;
  void shortcutService;
  void verifyShortcutService;
  void verifyCommand;
  const verifyCreateEdge = (input: CreateEdgeInput): CreateEdgeResult | PromiseLike<CreateEdgeResult> => {
    void input;
    return Promise.reject(new Error('type-only'));
  };
  expectCommand(createEdgeCommand.id);
  void verifyCreateEdge;
  const verifyReconnectEdge = (input: ReconnectEdgeInput): ReconnectEdgeResult | PromiseLike<ReconnectEdgeResult> => {
    void input;
    return Promise.resolve(null);
  };
  expectCommand(reconnectEdgeCommand.id);
  void verifyReconnectEdge;
  const verifyDeleteSelection = (
    input: DeleteSelectionInput,
  ): DeleteSelectionResult | PromiseLike<DeleteSelectionResult> => {
    void input;
    return Promise.resolve(null);
  };
  expectCommand(deleteSelectionCommand.id);
  void verifyDeleteSelection;
  const typedSelectAll: Command<void, SelectionSnapshot> = selectAllCommand;
  expectCommand(typedSelectAll.id);
  const placementToken: typeof nodePlacementService = nodePlacementService;
  const verifyPlacement = (service: NodePlacementService, materializeNode: NodeMaterializer): NodePlacement =>
    service.begin(materializeNode);
  const verifyResult = (request: NodePlacement): Promise<NodePlacementResult> => request.result;
  const snapToken: typeof gridSnapService = gridSnapService;
  const verifyGridSnap = (service: GridSnapService, next: GridSnap): GridSnap => {
    service.set(next);
    return service.getSnapshot();
  };
  const toolToken: typeof interactionToolService = interactionToolService;
  const hoverToken: typeof interactionHoverService = interactionHoverService;
  const modeToken: typeof interactionModeService = interactionModeService;
  const verifyModeService = (service: InteractionModeService, next: InteractionMode): InteractionMode => {
    const unsubscribe: () => void = service.subscribe(() => {});
    service.set(next);
    unsubscribe();
    return service.getSnapshot();
  };
  const modeErrorCodes: readonly InteractionErrorCode[] = [
    'INVALID_INTERACTION_MODE',
    'INTERACTION_MODE_DISPOSED',
    'READ_ONLY',
  ];
  const verifyShortcutBinding = (binding: InteractionShortcutBinding): readonly (boolean | undefined)[] => [
    binding.allowInReadOnly,
    binding.allowRepeat,
  ];
  const verifyInvalidRepeat = (command: Command<void, void>) => {
    const invalid: InteractionShortcutBinding<void> = {
      shortcut: {
        code: 'ArrowRight',
        modifierAlternatives: [{ alt: false, control: false, meta: false, shift: false }],
      },
      command,
      // @ts-expect-error allowRepeat must be boolean | undefined.
      allowRepeat: 'yes',
    };
    return invalid;
  };
  void verifyInvalidRepeat;
  void modeToken;
  void verifyModeService;
  void modeErrorCodes;
  void verifyShortcutBinding;
  const verifyHoverService = (service: InteractionHoverService): HoverSnapshot => {
    const unsubscribe: () => void = service.subscribe(() => {});
    unsubscribe();
    return service.getSnapshot();
  };
  void hoverToken;
  void verifyHoverService;
  const verifyToolService = (service: InteractionToolService, tool: InteractionTool): InteractionToolSnapshot => {
    const registration: InteractionToolRegistration = service.register(tool);
    service.setActiveTool(tool.id);
    const snapshot = service.getSnapshot();
    registration.dispose();
    return snapshot;
  };
  const verifyToolContext = (context: InteractionToolContext, reason: InteractionToolCancelReason): void => {
    context.setProjection({
      type: 'transient-overlay',
      paths: [{ kind: 'lasso', closed: true, points: [{ x: 0, y: 0 }] }],
    });
    void reason;
  };
  const verifyConfig = (
    wheelMode: InteractionWheelMode,
    mode: InteractionMode,
    autoPan: AutoPanConfig,
    boxSelectionMode: BoxSelectionMode,
    boxSelection: BoxSelectionConfig,
    keyboardNavigation: KeyboardNavigationConfig,
    zoomShortcuts: ZoomShortcutsConfig,
  ): InteractionConfig => ({
    wheelMode,
    touchGestures: true,
    mode,
    autoPan,
    boxSelection: { ...boxSelection, mode: boxSelectionMode },
    keyboardNavigation,
    zoomShortcuts,
  });
  const verifyActivationTarget = (target: KeyboardActivationTarget): string =>
    target.kind === 'node' ? target.id : target.id;
  const verifyInvalidNewConfig = (): readonly InteractionConfig[] => [
    {
      // @ts-expect-error autoPan.enabled is required and must be boolean.
      autoPan: { edgeMargin: 36 },
    },
    {
      // @ts-expect-error boxSelection.mode must be a supported BoxSelectionMode.
      boxSelection: { mode: 'overlap' },
    },
    {
      // @ts-expect-error keyboardNavigation.enabled must be boolean.
      keyboardNavigation: { enabled: 'yes' },
    },
    {
      // @ts-expect-error zoomShortcuts.zoomStep must be numeric.
      zoomShortcuts: { zoomStep: '1.25' },
    },
  ];
  void verifyConfig;
  void verifyActivationTarget;
  void verifyInvalidNewConfig;
  void placementToken;
  void verifyPlacement;
  void verifyResult;
  void snapToken;
  void verifyGridSnap;
  void toolToken;
  void verifyToolService;
  void verifyToolContext;
});

function expectCommand(id: string): void {
  if (
    id !== 'interaction.nodes.move' &&
    id !== 'interaction.edge.create' &&
    id !== 'interaction.edge.reconnect' &&
    id !== 'interaction.selection.delete' &&
    id !== 'interaction.selection.select-all'
  ) {
    throw new Error('Unexpected Interaction Command ID.');
  }
}

test('rule and invalid feedback declarations require synchronous complete decisions', () => {
  // @ts-expect-error Asynchronous decisions cannot validate a synchronous transaction.
  const asyncRule: InteractionConfig['connectionRule'] = async () => ({ type: 'allow' });
  // @ts-expect-error Rejections must carry an application reason.
  const incomplete: InteractionConfig['connectionRule'] = () => ({ type: 'deny' });
  void asyncRule;
  void incomplete;
});

function feedbackTypes(service: import('../src').ConnectionFeedbackService) {
  const state = service.getSnapshot();
  if (state.type === 'preview' && state.target.type === 'invalid') {
    const endpoint: 'source' | 'target' | undefined = state.endpoint;
    const message: string = state.target.reason.message;
    void endpoint;
    // @ts-expect-error Feedback values are read-only.
    state.target.reason.code = message;
  } else if (state.type === 'rejected') {
    const endpoint: 'source' | 'target' | undefined = state.endpoint;
    void endpoint;
  }
}
void feedbackTypes;
