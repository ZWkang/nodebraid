import type { NodeId } from '@nodebraid/kernel';
import { commandService, defineCommand } from '@nodebraid/plugin-command';
import { interactionModeService, moveNodesCommand, type InteractionModeService } from '@nodebraid/plugin-interaction';
import { kernelService } from '@nodebraid/plugin-kernel';
import { sessionService, type SessionService } from '@nodebraid/plugin-session';
import { definePlugin } from '@nodebraid/runtime-cordis';

import { ArrangeError } from './arrange-error';
import { captureNodeIds, isNodeArrangeOperation, planNodeArrangement } from './arrange-planner';
import type { ArrangeNodesInput, ArrangeNodesResult, NodeArrangeOperation } from './contracts';

export const arrangeNodesCommand = defineCommand<ArrangeNodesInput, ArrangeNodesResult>('arrange.nodes');

export const arrangePlugin = definePlugin({
  name: '@nodebraid/plugin-arrange',
  requires: {
    commands: commandService,
    kernel: kernelService,
  },
  setup(context) {
    const { commands, kernel } = context.services;
    let activeSession: SessionService | undefined;
    let activeMode: InteractionModeService | undefined;

    context.install(
      definePlugin({
        name: '@nodebraid/plugin-arrange:session-observer',
        requires: { session: sessionService },
        setup(childContext) {
          activeSession = childContext.services.session;
          childContext.own(() => {
            if (activeSession === childContext.services.session) activeSession = undefined;
          });
        },
      }),
    );

    context.install(
      definePlugin({
        name: '@nodebraid/plugin-arrange:mode-observer',
        requires: { mode: interactionModeService },
        setup(childContext) {
          activeMode = childContext.services.mode;
          childContext.own(() => {
            if (activeMode === childContext.services.mode) activeMode = undefined;
          });
        },
      }),
    );

    const registration = commands.register(arrangeNodesCommand, (input, execution) => {
      execution.signal.throwIfAborted();
      const captured = captureArrangeInput(input);
      execution.signal.throwIfAborted();

      if (activeMode !== undefined && activeMode.getSnapshot() === 'read-only') {
        throw new ArrangeError('READ_ONLY', 'Cannot arrange Nodes while interaction mode is read-only.');
      }

      let targetNodeIds: readonly NodeId[];
      if (captured.nodeIds !== undefined) {
        targetNodeIds = captured.nodeIds;
      } else if (activeSession !== undefined) {
        targetNodeIds = activeSession.getSnapshot().selection.nodeIds;
      } else {
        throw new ArrangeError(
          'INVALID_INPUT',
          'Arrange Nodes Command requires explicit nodeIds when Session Service is unavailable.',
        );
      }

      const view = kernel.read();
      const moves = planNodeArrangement(view, targetNodeIds, captured.operation);
      if (moves.length === 0) return null;
      return commands.execute(moveNodesCommand, { moves }, { signal: execution.signal });
    });
    context.own(() => registration.dispose());
  },
});

function captureArrangeInput(
  value: unknown,
): Readonly<{ operation: NodeArrangeOperation; nodeIds: readonly NodeId[] | undefined }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ArrangeError('INVALID_INPUT', 'Arrange Nodes Command input must be an object.');
  }
  for (const key of Reflect.ownKeys(value)) {
    if (key !== 'operation' && key !== 'nodeIds') {
      throw new ArrangeError('INVALID_INPUT', 'Arrange Nodes Command input contains an unknown field.', {
        field: typeof key === 'string' ? key : '[symbol]',
      });
    }
  }
  const operation: unknown = Reflect.get(value, 'operation');
  if (!isNodeArrangeOperation(operation)) {
    throw new ArrangeError('INVALID_INPUT', 'Arrange Nodes Command operation is not supported.');
  }
  const rawNodeIds: unknown = Reflect.get(value, 'nodeIds');
  const nodeIds = rawNodeIds === undefined ? undefined : captureNodeIds(rawNodeIds, 'Arrange Nodes Command');
  return Object.freeze({ operation, nodeIds });
}
