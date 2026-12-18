import {
  assertLayoutCapabilities,
  createLayoutInput,
  LayoutError,
  validateLayoutProposal,
  type LayoutCapabilities,
  type LayoutInputOptions,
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
    name: typeof engineId === 'string' ? `@nodebraid/plugin-layout:${engineId}` : '@nodebraid/plugin-layout',
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      const registration = context.services.commands.register(
        command,
        async (input: LayoutCommandInput<Config>, execution): Promise<LayoutCommandResult> => {
          execution.signal.throwIfAborted();
          if (typeof input !== 'object' || input === null || Array.isArray(input)) {
            throw new LayoutError(
              'INVALID_REQUEST',
              'Layout Command input must be an object.',
              Object.freeze({
                issue: 'INVALID_INPUT_OBJECT',
                receivedType: describeInputType(input),
              }),
            );
          }
          const mode = input.mode;
          execution.signal.throwIfAborted();
          const validatedFixedNodeIds =
            mode === 'full' || mode === 'incremental'
              ? (() => {
                  const fixedNodeIds = input.fixedNodeIds;
                  execution.signal.throwIfAborted();
                  return wrapIterableFixedNodeIds(fixedNodeIds, execution.signal);
                })()
              : [];
          const layoutInput = createLayoutInput(context.services.kernel.read(), {
            mode,
            fixedNodeIds: validatedFixedNodeIds,
          });
          execution.signal.throwIfAborted();
          const capabilities = engine.capabilities;
          execution.signal.throwIfAborted();
          assertLayoutCapabilities(engineId, wrapCapabilities(capabilities, execution.signal), layoutInput);
          execution.signal.throwIfAborted();
          const config = input.config;
          execution.signal.throwIfAborted();
          const compute = engine.compute;
          execution.signal.throwIfAborted();
          const computed = await Reflect.apply(compute, engine, [layoutInput, config, { signal: execution.signal }]);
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

function wrapCapabilities(capabilities: LayoutCapabilities, signal: AbortSignal): LayoutCapabilities {
  const readFlag = <Key extends keyof LayoutCapabilities>(key: Key): LayoutCapabilities[Key] => {
    const value = capabilities[key];
    signal.throwIfAborted();
    return value;
  };
  return {
    get incremental() {
      return readFlag('incremental');
    },
    get fixedNodes() {
      return readFlag('fixedNodes');
    },
    get selfLoops() {
      return readFlag('selfLoops');
    },
  };
}

function throwInvalidFixedNodes(value: unknown): never {
  throw new LayoutError(
    'INVALID_REQUEST',
    'Layout fixedNodeIds must be an iterable of Node IDs.',
    Object.freeze({
      issue: 'INVALID_FIXED_NODES',
      receivedType: describeInputType(value),
    }),
  );
}

function wrapIterableFixedNodeIds(value: unknown, signal: AbortSignal): LayoutInputOptions['fixedNodeIds'] {
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
    throwInvalidFixedNodes(value);
  }
  const iteratorMethod = (value as { readonly [Symbol.iterator]?: unknown })[Symbol.iterator];
  signal.throwIfAborted();
  if (typeof iteratorMethod !== 'function') {
    throwInvalidFixedNodes(value);
  }
  return {
    [Symbol.iterator]() {
      const iterator = Reflect.apply(iteratorMethod, value, []) as unknown;
      signal.throwIfAborted();
      if ((typeof iterator !== 'object' || iterator === null) && typeof iterator !== 'function') {
        throwInvalidFixedNodes(value);
      }
      const nextMethod = (iterator as { readonly next?: unknown }).next;
      signal.throwIfAborted();
      if (typeof nextMethod !== 'function') {
        throwInvalidFixedNodes(value);
      }
      return {
        next() {
          signal.throwIfAborted();
          const step = Reflect.apply(nextMethod, iterator, []) as unknown;
          signal.throwIfAborted();
          if ((typeof step !== 'object' || step === null) && typeof step !== 'function') {
            throwInvalidFixedNodes(value);
          }
          const done = Boolean((step as { readonly done?: unknown }).done);
          signal.throwIfAborted();
          if (done) {
            return { done: true as const, value: undefined };
          }
          const item = (step as { readonly value?: unknown }).value as LayoutInputOptions['fixedNodeIds'][number];
          signal.throwIfAborted();
          return { done: false as const, value: item };
        },
        return() {
          const returnMethod = (iterator as { readonly return?: unknown }).return;
          if (typeof returnMethod === 'function') {
            Reflect.apply(returnMethod, iterator, []);
          }
          return { done: true as const, value: undefined };
        },
      };
    },
  } as LayoutInputOptions['fixedNodeIds'];
}

function describeInputType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}
