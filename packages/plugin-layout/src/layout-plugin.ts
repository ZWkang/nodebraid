import {
  assertLayoutCapabilities,
  createLayoutInput,
  LayoutError,
  validateLayoutProposal,
} from '@nodebraid/layout-api';
import { commandService } from '@nodebraid/plugin-command';
import { kernelService } from '@nodebraid/plugin-kernel';
import { definePlugin } from '@nodebraid/runtime-cordis';

import type { CreateLayoutPluginOptions, LayoutCommandInput, LayoutCommandResult } from './contracts';

export function createLayoutPlugin<Config>(options: CreateLayoutPluginOptions<Config>) {
  const engine = options.engine;
  const engineId = engine.id;
  const command = options.command;
  return definePlugin({
    name: `@nodebraid/plugin-layout:${engineId}`,
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      const registration = context.services.commands.register(
        command,
        async (input: LayoutCommandInput<Config>, execution): Promise<LayoutCommandResult> => {
          execution.signal.throwIfAborted();
          const layoutInput = createLayoutInput(context.services.kernel.read(), {
            mode: input.mode,
            fixedNodeIds: input.fixedNodeIds,
          });
          assertLayoutCapabilities(engineId, engine.capabilities, layoutInput);
          const computed = await engine.compute(layoutInput, input.config, { signal: execution.signal });
          execution.signal.throwIfAborted();
          const proposal = validateLayoutProposal(layoutInput, computed);
          execution.signal.throwIfAborted();
          const currentRevision = context.services.kernel.read().snapshot.revision;
          if (currentRevision !== proposal.sourceRevision) {
            throw new LayoutError(
              'STALE_PROPOSAL',
              'Layout Proposal was computed from an older Kernel revision.',
              Object.freeze({ sourceRevision: proposal.sourceRevision, currentRevision }),
            );
          }
          const positions = new Map(proposal.positions.map((position) => [position.id, position.position]));
          return context.services.kernel.transact(
            (transaction) => {
              for (const node of layoutInput.nodes) {
                const position = positions.get(node.id);
                if (!position) {
                  throw new Error(`Validated Layout Proposal is missing Node "${node.id}" during commit.`);
                }
                if (position.x === node.position.x && position.y === node.position.y) continue;
                const currentNode = transaction.query.getNode(node.id);
                if (!currentNode) {
                  throw new Error(`Kernel Node "${node.id}" disappeared before the Layout Transaction.`);
                }
                transaction.nodes.replace(node.id, { ...currentNode, position });
              }
              if (layoutInput.mode === 'full') {
                for (const edge of layoutInput.edges) {
                  const currentEdge = transaction.query.getEdge(edge.id);
                  if (!currentEdge) {
                    throw new Error(`Kernel Edge "${edge.id}" disappeared before the Layout Transaction.`);
                  }
                  if (currentEdge.waypoints === undefined || currentEdge.waypoints.length === 0) continue;
                  transaction.edges.replace(edge.id, {
                    id: currentEdge.id,
                    type: currentEdge.type,
                    source: currentEdge.source,
                    target: currentEdge.target,
                    data: currentEdge.data,
                  });
                }
              }
            },
            { origin: 'layout', commandId: execution.commandId },
          );
        },
      );
      context.own(() => registration.dispose());
    },
  });
}
