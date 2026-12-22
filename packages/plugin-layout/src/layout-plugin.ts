import {
  assertLayoutCapabilities,
  createLayoutInput,
  LayoutError,
  validateLayoutProposal,
  type LayoutCapabilities,
  type LayoutInputOptions,
  type LayoutInputPort,
} from '@nodebraid/layout-api';
import { commandService } from '@nodebraid/plugin-command';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { definePlugin } from '@nodebraid/runtime-cordis';

import type {
  CreateLayoutPluginOptions,
  LayoutCommandInput,
  LayoutCommandResult,
  LayoutPluginNodePortsResolver,
  LayoutPortServiceLike,
} from './contracts';

type LayoutCanvasView = ReturnType<KernelService['read']>;
type LayoutNodeId = LayoutInputOptions['fixedNodeIds'][number];

export function createLayoutPlugin<Config>(options: CreateLayoutPluginOptions<Config>) {
  if (typeof options !== 'object' || options === null || Array.isArray(options)) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout plugin options must be an object.',
      Object.freeze({
        issue: 'INVALID_OPTIONS',
        receivedType: describeInputType(options),
      }),
    );
  }
  const engine = options.engine;
  if (typeof engine !== 'object' || engine === null || Array.isArray(engine)) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout plugin engine must be an object.',
      Object.freeze({
        issue: 'INVALID_ENGINE',
        receivedType: describeInputType(engine),
      }),
    );
  }
  const engineId = engine.id;
  const resolveCapabilities = engine.resolveCapabilities;
  if (resolveCapabilities !== undefined && typeof resolveCapabilities !== 'function') {
    throw new TypeError('Layout Engine resolveCapabilities must be a function.');
  }
  const command = options.command;
  const rawConcurrency = options.concurrency;
  const concurrency = rawConcurrency === undefined ? 'first-commit-wins' : rawConcurrency;
  if (concurrency !== 'first-commit-wins' && concurrency !== 'cancel-previous') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout concurrency must be first-commit-wins or cancel-previous.',
      Object.freeze({
        issue: 'INVALID_CONCURRENCY',
        ...(typeof concurrency === 'string' ? { concurrency } : { receivedType: describeInputType(concurrency) }),
      }),
    );
  }
  const getNodePorts = options.getNodePorts;
  if (getNodePorts !== undefined && typeof getNodePorts !== 'function') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout getNodePorts must be a function.',
      Object.freeze({
        issue: 'INVALID_PORT_RESOLVER',
        receivedType: describeInputType(getNodePorts),
      }),
    );
  }
  const getPortService = options.getPortService;
  if (getPortService !== undefined && typeof getPortService !== 'function') {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout getPortService must be a function.',
      Object.freeze({
        issue: 'INVALID_PORT_SERVICE_RESOLVER',
        receivedType: describeInputType(getPortService),
      }),
    );
  }
  if (getNodePorts !== undefined && getPortService !== undefined) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Specify either getNodePorts or getPortService, not both.',
      Object.freeze({ issue: 'CONFLICTING_PORT_OPTIONS' }),
    );
  }

  return definePlugin({
    name: typeof engineId === 'string' ? `@nodebraid/plugin-layout:${engineId}` : '@nodebraid/plugin-layout',
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      let disposed = false;
      let inFlightController: AbortController | undefined;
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

          const view = context.services.kernel.read();
          let validatedFixedNodeIds: LayoutInputOptions['fixedNodeIds'] = [];
          let validatedNodeIds: LayoutInputOptions['nodeIds'] | undefined;
          let portOptions: Pick<LayoutInputOptions, 'ports' | 'getNodePorts'> | undefined;
          if (mode === 'full' || mode === 'incremental') {
            const fixedNodeIds = input.fixedNodeIds;
            execution.signal.throwIfAborted();
            validatedFixedNodeIds = wrapIterableNodeIds(
              fixedNodeIds,
              execution.signal,
              'INVALID_FIXED_NODES',
              'Layout fixedNodeIds must be an iterable of Node IDs.',
            );
            const rawNodeIds = input.nodeIds;
            execution.signal.throwIfAborted();
            if (rawNodeIds !== undefined) {
              validatedNodeIds = wrapIterableNodeIds(
                rawNodeIds,
                execution.signal,
                'INVALID_SUBSET',
                'Layout subset nodeIds must be an iterable of Node IDs.',
              );
            }
            const portAware = input.portAware;
            execution.signal.throwIfAborted();
            if (portAware !== undefined && typeof portAware !== 'boolean') {
              throw new LayoutError(
                'INVALID_REQUEST',
                'Layout portAware must be a boolean.',
                Object.freeze({
                  issue: 'INVALID_PORT_AWARE',
                  receivedType: describeInputType(portAware),
                }),
              );
            }
            if (portAware === true) {
              portOptions = buildPortProjectionOptions(view, getNodePorts, getPortService, execution.signal);
              execution.signal.throwIfAborted();
            }
          }

          const layoutInput = createLayoutInput(view, {
            mode,
            fixedNodeIds: validatedFixedNodeIds,
            ...(validatedNodeIds === undefined ? {} : { nodeIds: validatedNodeIds }),
            ...portOptions,
          });
          execution.signal.throwIfAborted();

          let effectiveConfig: Config;
          if (resolveCapabilities !== undefined) {
            const rawConfig = input.config;
            execution.signal.throwIfAborted();
            effectiveConfig = memoizeObjectForSingleCall(rawConfig, execution.signal);
            const capabilities = Reflect.apply(resolveCapabilities, engine, [effectiveConfig]);
            execution.signal.throwIfAborted();
            assertLayoutCapabilities(engineId, wrapCapabilities(capabilities, execution.signal), layoutInput);
            execution.signal.throwIfAborted();
          } else {
            const capabilities = engine.capabilities;
            execution.signal.throwIfAborted();
            assertLayoutCapabilities(engineId, wrapCapabilities(capabilities, execution.signal), layoutInput);
            execution.signal.throwIfAborted();
            effectiveConfig = input.config;
            execution.signal.throwIfAborted();
          }

          const compute = engine.compute;
          execution.signal.throwIfAborted();

          let runController: AbortController | undefined;
          let previousController: AbortController | undefined;
          let onExecutionAbort: (() => void) | undefined;
          let activeSignal = execution.signal;
          if (concurrency === 'cancel-previous') {
            if (disposed) {
              throw new DOMException('Layout plugin activation disposed.', 'AbortError');
            }
            runController = new AbortController();
            previousController = inFlightController;
            inFlightController = runController;
            activeSignal = runController.signal;
            onExecutionAbort = () => runController!.abort(execution.signal.reason);
            execution.signal.addEventListener('abort', onExecutionAbort, { once: true });
          }

          try {
            if (previousController !== undefined) {
              previousController.abort(
                new DOMException('Layout computation was cancelled by a newer request.', 'AbortError'),
              );
            }
            execution.signal.throwIfAborted();
            runController?.signal.throwIfAborted();
            const computed = await Reflect.apply(compute, engine, [
              layoutInput,
              effectiveConfig,
              { signal: activeSignal },
            ]);
            execution.signal.throwIfAborted();
            runController?.signal.throwIfAborted();
            const proposal = validateLayoutProposal(layoutInput, computed);
            execution.signal.throwIfAborted();
            runController?.signal.throwIfAborted();
            const currentRevision = context.services.kernel.read().snapshot.revision;
            if (currentRevision !== proposal.sourceRevision) {
              throw new LayoutError(
                'STALE_PROPOSAL',
                'Layout Proposal was computed from an older Kernel revision.',
                Object.freeze({ sourceRevision: proposal.sourceRevision, currentRevision }),
              );
            }
            const positions = new Map(proposal.positions.map((position) => [position.id, position.position]));
            const sizes =
              proposal.sizes === undefined ? undefined : new Map(proposal.sizes.map((entry) => [entry.id, entry.size]));
            const edgeWaypoints =
              proposal.edgeWaypoints === undefined
                ? undefined
                : new Map(proposal.edgeWaypoints.map((entry) => [entry.id, entry.waypoints]));

            if (onExecutionAbort) {
              execution.signal.removeEventListener('abort', onExecutionAbort);
              onExecutionAbort = undefined;
            }
            if (runController !== undefined && inFlightController === runController) {
              inFlightController = undefined;
            }

            return context.services.kernel.transact(
              (transaction) => {
                for (const node of layoutInput.nodes) {
                  const position = positions.get(node.id);
                  if (!position) {
                    throw new Error(`Validated Layout Proposal is missing Node "${node.id}" during commit.`);
                  }
                  const nextSize = sizes?.get(node.id);
                  const positionChanged = position.x !== node.position.x || position.y !== node.position.y;
                  const sizeChanged =
                    nextSize !== undefined &&
                    (nextSize.width !== node.size.width || nextSize.height !== node.size.height);
                  if (!positionChanged && !sizeChanged) continue;
                  const currentNode = transaction.query.getNode(node.id);
                  if (!currentNode) {
                    throw new Error(`Kernel Node "${node.id}" disappeared before the Layout Transaction.`);
                  }
                  transaction.nodes.replace(node.id, {
                    ...currentNode,
                    ...(positionChanged ? { position } : {}),
                    ...(sizeChanged ? { size: nextSize } : {}),
                  });
                }
                for (const edge of layoutInput.edges) {
                  const currentEdge = transaction.query.getEdge(edge.id);
                  if (!currentEdge) {
                    throw new Error(`Kernel Edge "${edge.id}" disappeared before the Layout Transaction.`);
                  }
                  if (edgeWaypoints !== undefined && edgeWaypoints.has(edge.id)) {
                    const nextWaypoints = edgeWaypoints.get(edge.id)!;
                    if (waypointsEqual(currentEdge.waypoints, nextWaypoints)) continue;
                    if (nextWaypoints.length === 0) {
                      transaction.edges.replace(edge.id, {
                        id: currentEdge.id,
                        type: currentEdge.type,
                        source: currentEdge.source,
                        target: currentEdge.target,
                        data: currentEdge.data,
                      });
                    } else {
                      transaction.edges.replace(edge.id, {
                        id: currentEdge.id,
                        type: currentEdge.type,
                        source: currentEdge.source,
                        target: currentEdge.target,
                        waypoints: nextWaypoints,
                        data: currentEdge.data,
                      });
                    }
                  } else if (layoutInput.mode === 'full') {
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
          } finally {
            if (onExecutionAbort) execution.signal.removeEventListener('abort', onExecutionAbort);
            if (runController !== undefined && inFlightController === runController) {
              inFlightController = undefined;
            }
          }
        },
      );
      context.own(() => {
        disposed = true;
        const disposal = registration.dispose();
        if (inFlightController !== undefined) {
          const controller = inFlightController;
          inFlightController = undefined;
          if (!controller.signal.aborted) {
            controller.abort(new DOMException('Layout plugin activation disposed.', 'AbortError'));
          }
        }
        return disposal;
      });
    },
  });
}

function wrapCapabilities(capabilities: LayoutCapabilities, signal: AbortSignal): LayoutCapabilities {
  if (typeof capabilities !== 'object' || capabilities === null || Array.isArray(capabilities)) {
    throw new LayoutError(
      'INVALID_REQUEST',
      'Layout Engine capabilities must be an object.',
      Object.freeze({
        issue: 'INVALID_CAPABILITIES',
        receivedType: describeInputType(capabilities),
      }),
    );
  }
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
    get nested() {
      return readFlag('nested');
    },
    get subset() {
      return readFlag('subset');
    },
    get ports() {
      return readFlag('ports');
    },
    get edgeRouting() {
      return readFlag('edgeRouting');
    },
  };
}

function wrapIterableNodeIds(
  value: unknown,
  signal: AbortSignal,
  issue: string,
  message: string,
): LayoutInputOptions['fixedNodeIds'] {
  function throwInvalid(): never {
    throw new LayoutError(
      'INVALID_REQUEST',
      message,
      Object.freeze({
        issue,
        receivedType: describeInputType(value),
      }),
    );
  }
  if ((typeof value !== 'object' || value === null) && typeof value !== 'function') {
    throwInvalid();
  }
  const iteratorMethod = (value as { readonly [Symbol.iterator]?: unknown })[Symbol.iterator];
  signal.throwIfAborted();
  if (typeof iteratorMethod !== 'function') {
    throwInvalid();
  }
  return {
    [Symbol.iterator]() {
      const iterator = Reflect.apply(iteratorMethod, value, []) as unknown;
      signal.throwIfAborted();
      if ((typeof iterator !== 'object' || iterator === null) && typeof iterator !== 'function') {
        throwInvalid();
      }
      const nextMethod = (iterator as { readonly next?: unknown }).next;
      signal.throwIfAborted();
      if (typeof nextMethod !== 'function') {
        throwInvalid();
      }
      return {
        next() {
          signal.throwIfAborted();
          const step = Reflect.apply(nextMethod, iterator, []) as unknown;
          signal.throwIfAborted();
          if ((typeof step !== 'object' || step === null) && typeof step !== 'function') {
            throwInvalid();
          }
          const done = Boolean((step as { readonly done?: unknown }).done);
          signal.throwIfAborted();
          if (done) {
            return { done: true as const, value: undefined };
          }
          const item = (step as { readonly value?: unknown }).value as LayoutNodeId;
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

function memoizeObjectForSingleCall<T>(value: T, signal?: AbortSignal): T {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  const plainTop = isPlainObject(value);
  signal?.throwIfAborted();
  if (!plainTop) {
    return value;
  }
  const wrapped = new WeakMap<object, object>();
  const wrap = (target: object): object => {
    const existing = wrapped.get(target);
    if (existing) return existing;
    const cache = new Map<PropertyKey, unknown>();
    const proxy = new Proxy(target, {
      get(obj, key) {
        if (cache.has(key)) return cache.get(key);
        const raw = Reflect.get(obj, key, obj);
        signal?.throwIfAborted();
        const descriptor = Object.getOwnPropertyDescriptor(obj, key);
        signal?.throwIfAborted();
        const immutableOwn = descriptor !== undefined && !descriptor.configurable && descriptor.writable === false;
        let shouldWrap = false;
        if (!immutableOwn && typeof raw === 'object' && raw !== null && !Array.isArray(raw)) {
          shouldWrap = isPlainObject(raw);
          signal?.throwIfAborted();
        }
        const result = shouldWrap ? wrap(raw as object) : raw;
        cache.set(key, result);
        return result;
      },
    });
    wrapped.set(target, proxy);
    return proxy;
  };
  return wrap(value) as T;
}

function isPlainObject(value: object): boolean {
  try {
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
  } catch {
    return false;
  }
}

function forEachDenseArrayElement(
  value: unknown,
  label: string,
  signal: AbortSignal,
  visit: (element: unknown) => void,
): void {
  if (!Array.isArray(value)) {
    throw new LayoutError(
      'INVALID_INPUT',
      `${label} must be an array.`,
      Object.freeze({
        issue: 'INVALID_PORT_SNAPSHOT',
        receivedType: describeInputType(value),
      }),
    );
  }
  const length: unknown = Reflect.get(value, 'length');
  signal.throwIfAborted();
  if (typeof length !== 'number' || !Number.isSafeInteger(length) || length < 0 || length > 0xffff_ffff) {
    throw new LayoutError(
      'INVALID_INPUT',
      `${label} must have a valid array length.`,
      Object.freeze({ issue: 'INVALID_PORT_SNAPSHOT' }),
    );
  }
  for (let index = 0; index < length; index += 1) {
    signal.throwIfAborted();
    const hasElement = Object.hasOwn(value, index);
    signal.throwIfAborted();
    if (!hasElement) {
      throw new LayoutError(
        'INVALID_INPUT',
        `${label} must not contain sparse holes.`,
        Object.freeze({ issue: 'INVALID_PORT_SNAPSHOT' }),
      );
    }
    const element = value[index] as unknown;
    signal.throwIfAborted();
    visit(element);
  }
}

function buildPortProjectionOptions(
  view: LayoutCanvasView,
  getNodePorts: LayoutPluginNodePortsResolver | undefined,
  getPortService: (() => LayoutPortServiceLike | undefined) | undefined,
  signal: AbortSignal,
): Pick<LayoutInputOptions, 'ports' | 'getNodePorts'> {
  if (getNodePorts !== undefined) {
    return {
      getNodePorts: (nodeId) => {
        signal.throwIfAborted();
        const ports = getNodePorts(nodeId, view);
        signal.throwIfAborted();
        return ports;
      },
    };
  }
  if (getPortService !== undefined) {
    let initialized = false;
    let portsByNode: Map<LayoutNodeId, readonly LayoutInputPort[]> | undefined;
    return {
      getNodePorts: (nodeId) => {
        signal.throwIfAborted();
        if (!initialized) {
          initialized = true;
          const service = getPortService();
          signal.throwIfAborted();
          if (service !== undefined) {
            if (typeof service !== 'object' || service === null || Array.isArray(service)) {
              throw new LayoutError(
                'INVALID_INPUT',
                'Layout port service must be an object.',
                Object.freeze({
                  issue: 'INVALID_PORT_SERVICE',
                  receivedType: describeInputType(service),
                }),
              );
            }
            const snapshotMethod = Reflect.get(service, 'snapshot');
            signal.throwIfAborted();
            if (typeof snapshotMethod !== 'function') {
              throw new LayoutError(
                'INVALID_INPUT',
                'Layout port service must provide a snapshot function.',
                Object.freeze({
                  issue: 'INVALID_PORT_SERVICE',
                  receivedType: describeInputType(snapshotMethod),
                }),
              );
            }
            const portSnapshot = Reflect.apply(snapshotMethod, service, [view.snapshot]) as unknown;
            signal.throwIfAborted();
            if (typeof portSnapshot !== 'object' || portSnapshot === null || Array.isArray(portSnapshot)) {
              throw new LayoutError(
                'INVALID_INPUT',
                'Layout port snapshot must be an object.',
                Object.freeze({
                  issue: 'INVALID_PORT_SNAPSHOT',
                  receivedType: describeInputType(portSnapshot),
                }),
              );
            }
            const rawNodes = Reflect.get(portSnapshot, 'nodes');
            signal.throwIfAborted();
            portsByNode = new Map<LayoutNodeId, readonly LayoutInputPort[]>();
            forEachDenseArrayElement(rawNodes, 'Layout port snapshot nodes', signal, (entry) => {
              if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
                throw new LayoutError(
                  'INVALID_INPUT',
                  'Layout port snapshot entry must be an object.',
                  Object.freeze({
                    issue: 'INVALID_PORT_SNAPSHOT',
                    receivedType: describeInputType(entry),
                  }),
                );
              }
              const entryNodeId = Reflect.get(entry, 'nodeId') as unknown;
              signal.throwIfAborted();
              if (typeof entryNodeId !== 'string' || entryNodeId.length === 0) {
                throw new LayoutError(
                  'INVALID_INPUT',
                  'Layout port snapshot entry requires a non-empty nodeId.',
                  Object.freeze({ issue: 'INVALID_PORT_SNAPSHOT' }),
                );
              }
              const rawPorts = Reflect.get(entry, 'ports');
              signal.throwIfAborted();
              const mapped: LayoutInputPort[] = [];
              forEachDenseArrayElement(rawPorts, 'Layout port snapshot entry ports', signal, (port) => {
                if (typeof port !== 'object' || port === null || Array.isArray(port)) {
                  throw new LayoutError(
                    'INVALID_INPUT',
                    'Layout port definition must be an object.',
                    Object.freeze({
                      issue: 'INVALID_PORT_SNAPSHOT',
                      receivedType: describeInputType(port),
                    }),
                  );
                }
                const id = Reflect.get(port, 'id') as LayoutInputPort['id'];
                signal.throwIfAborted();
                const rawSide = Reflect.get(port, 'side') as LayoutInputPort['side'];
                signal.throwIfAborted();
                let side = rawSide;
                if (side === undefined) {
                  const role = Reflect.get(port, 'role');
                  signal.throwIfAborted();
                  side = role === 'target' ? 'left' : role === 'source' ? 'right' : undefined;
                }
                const order = Reflect.get(port, 'order') as LayoutInputPort['order'];
                signal.throwIfAborted();
                const offset = Reflect.get(port, 'offset') as LayoutInputPort['offset'];
                signal.throwIfAborted();
                mapped.push({
                  id,
                  ...(side === undefined ? {} : { side }),
                  ...(order === undefined ? {} : { order }),
                  ...(offset === undefined ? {} : { offset }),
                });
              });
              if (mapped.length > 0) {
                portsByNode!.set(entryNodeId as LayoutNodeId, mapped);
              }
            });
          }
        }
        return portsByNode?.get(nodeId);
      },
    };
  }
  return { ports: {} };
}

function waypointsEqual(
  current: ReadonlyArray<{ readonly x: number; readonly y: number }> | undefined,
  next: ReadonlyArray<{ readonly x: number; readonly y: number }>,
): boolean {
  const existing = current ?? [];
  if (existing.length !== next.length) return false;
  for (let i = 0; i < existing.length; i += 1) {
    if (existing[i]!.x !== next[i]!.x || existing[i]!.y !== next[i]!.y) return false;
  }
  return true;
}
