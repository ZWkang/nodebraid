import { test } from 'bun:test';

import type { Plugin } from '@nodebraid/runtime-cordis';

import {
  createEdgeCommand,
  deleteSelectionCommand,
  gridSnapService,
  interactionPlugin,
  interactionShortcutService,
  moveNodesCommand,
  nodePlacementService,
  reconnectEdgeCommand,
  type CreateEdgeInput,
  type CreateEdgeResult,
  type DeleteSelectionInput,
  type DeleteSelectionResult,
  type GridSnap,
  type GridSnapService,
  type InteractionConfig,
  type InteractionShortcutService,
  type MoveNodesInput,
  type MoveNodesResult,
  type NodeMaterializer,
  type NodePlacement,
  type NodePlacementResult,
  type NodePlacementService,
  type ReconnectEdgeInput,
  type ReconnectEdgeResult,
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
  const placementToken: typeof nodePlacementService = nodePlacementService;
  const verifyPlacement = (service: NodePlacementService, materializeNode: NodeMaterializer): NodePlacement =>
    service.begin(materializeNode);
  const verifyResult = (request: NodePlacement): Promise<NodePlacementResult> => request.result;
  const snapToken: typeof gridSnapService = gridSnapService;
  const verifyGridSnap = (service: GridSnapService, next: GridSnap): GridSnap => {
    service.set(next);
    return service.getSnapshot();
  };
  void placementToken;
  void verifyPlacement;
  void verifyResult;
  void snapToken;
  void verifyGridSnap;
});

function expectCommand(id: string): void {
  if (
    id !== 'interaction.nodes.move' &&
    id !== 'interaction.edge.create' &&
    id !== 'interaction.edge.reconnect' &&
    id !== 'interaction.selection.delete'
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
