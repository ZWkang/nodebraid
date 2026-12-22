import { expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasCommit } from '@nodebraid/kernel';
import { defineLayoutEngine, type LayoutError } from '@nodebraid/layout-api';
import { commandPlugin, commandService, defineCommand, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createLayoutPlugin, type LayoutCommandInput } from '../src';

test('a Node without Size rejects the Layout Request before the Provider runs', async () => {
  const taskId = nodeId('task');
  const layout = defineCommand<LayoutCommandInput<Record<string, never>>, CanvasCommit | null>('layout.test');
  let providerCalls = 0;
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'test',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    compute(input) {
      providerCalls += 1;
      return { sourceRevision: input.revision, positions: [] };
    },
  });
  const layoutPlugin = createLayoutPlugin({ engine, command: layout });
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(layoutPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !commands) throw new Error('Expected Runtime Services to activate.');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: taskId,
      type: 'task',
      position: { x: 0, y: 0 },
      data: null,
    });
  });

  let error: LayoutError | undefined;
  try {
    await commands.execute(layout, { mode: 'full', fixedNodeIds: [], config: {} });
  } catch (reason) {
    error = reason as LayoutError;
  }

  expect({
    error: error && { name: error.name, code: error.code, details: error.details },
    providerCalls,
    revision: kernel.read().snapshot.revision,
  }).toEqual({
    error: {
      name: 'LayoutError',
      code: 'INVALID_INPUT',
      details: { issue: 'MISSING_SIZE', nodeId: taskId },
    },
    providerCalls: 0,
    revision: 1,
  });

  await host.dispose();
});

test('unsupported incremental, Fixed Node, and self-loop capabilities fail before the Provider runs', async () => {
  const taskId = nodeId('task');
  const layout = defineCommand<LayoutCommandInput<Record<string, never>>, CanvasCommit | null>('layout.test');
  let providerCalls = 0;
  const engine = defineLayoutEngine<Record<string, never>>({
    id: 'test',
    capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
    compute(input) {
      providerCalls += 1;
      return {
        sourceRevision: input.revision,
        positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
      };
    },
  });
  const layoutPlugin = createLayoutPlugin({ engine, command: layout });
  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
    },
  });
  const host = createPluginHost();
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    host.install(layoutPlugin),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  if (!kernel || !commands) throw new Error('Expected Runtime Services to activate.');
  kernel.transact((transaction) => {
    transaction.nodes.add({
      id: taskId,
      type: 'task',
      position: { x: 0, y: 0 },
      size: { width: 80, height: 40 },
      data: null,
    });
    transaction.edges.add({
      id: edgeId('self'),
      type: 'flow',
      source: { nodeId: taskId },
      target: { nodeId: taskId },
      data: null,
    });
  });

  const requests: LayoutCommandInput<Record<string, never>>[] = [
    { mode: 'incremental', fixedNodeIds: [], config: {} },
    { mode: 'full', fixedNodeIds: [taskId], config: {} },
    { mode: 'full', fixedNodeIds: [], config: {} },
  ];
  const errors: Array<{ code: string; details: Readonly<Record<string, unknown>> | undefined } | undefined> = [];
  for (const request of requests) {
    try {
      await commands.execute(layout, request);
      errors.push(undefined);
    } catch (reason) {
      const error = reason as LayoutError;
      errors.push({ code: error.code, details: error.details });
    }
  }

  expect({ errors, providerCalls }).toEqual({
    errors: [
      { code: 'UNSUPPORTED_FEATURE', details: { feature: 'incremental', providerId: 'test' } },
      { code: 'UNSUPPORTED_FEATURE', details: { feature: 'fixedNodes', providerId: 'test' } },
      { code: 'UNSUPPORTED_FEATURE', details: { feature: 'selfLoops', providerId: 'test' } },
    ],
    providerCalls: 0,
  });

  await host.dispose();
});

test('createLayoutPlugin handles Symbol and null-prototype engine.id and rejects malformed command input cleanly', async () => {
  const taskId = nodeId('task');
  const layout = defineCommand<LayoutCommandInput<Record<string, never>>, CanvasCommit | null>('layout.malformed');
  const seenFixed: boolean[][] = [];
  const symbolPlugin = createLayoutPlugin({
    engine: {
      id: Symbol('eng') as unknown as string,
      capabilities: { incremental: false, fixedNodes: true, selfLoops: false },
      async compute(input) {
        seenFixed.push(input.nodes.map((node) => node.fixed));
        return {
          sourceRevision: input.revision,
          positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
        };
      },
    },
    command: layout,
  });
  expect(symbolPlugin.name).toBe('@nodebraid/plugin-layout');

  const nullProtoPlugin = createLayoutPlugin({
    engine: {
      id: Object.create(null) as unknown as string,
      capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
      async compute(input) {
        return { sourceRevision: input.revision, positions: [] };
      },
    },
    command: layout,
  });
  expect(nullProtoPlugin.name).toBe('@nodebraid/plugin-layout');

  let kernel: KernelService | undefined;
  let commands: CommandService | undefined;
  const consumer = definePlugin({
    requires: { kernel: kernelService, commands: commandService },
    setup(context) {
      kernel = context.services.kernel;
      commands = context.services.commands;
    },
  });
  const host = createPluginHost();
  try {
    await Promise.all(
      [host.install(kernelPlugin), host.install(commandPlugin), host.install(symbolPlugin), host.install(consumer)].map(
        (installation) => installation.whenActive(),
      ),
    );
    if (!kernel || !commands) throw new Error('Expected Kernel and Command Services.');
    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: taskId,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });

    for (const [badInput, receivedType] of [
      [null, 'null'],
      [undefined, 'undefined'],
      [42, 'number'],
      ['full', 'string'],
      [[], 'array'],
    ] as const) {
      await expect(commands.execute(layout, badInput as never)).rejects.toMatchObject({
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_INPUT_OBJECT', receivedType },
      });
    }

    let fixedReadsOnInvalidMode = 0;
    await expect(
      commands.execute(layout, {
        mode: 'invalid' as never,
        get fixedNodeIds(): never {
          fixedReadsOnInvalidMode += 1;
          throw new Error('must not read fixedNodeIds for invalid mode');
        },
        config: {},
      }),
    ).rejects.toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_REQUEST',
      details: { issue: 'INVALID_MODE', mode: 'invalid' },
    });
    expect(fixedReadsOnInvalidMode).toBe(0);

    for (const [badFixed, receivedType] of [
      [null, 'null'],
      [undefined, 'undefined'],
      [42, 'number'],
      ['abc', 'string'],
      [{}, 'object'],
      [{ [Symbol.iterator]: () => null }, 'object'],
      [{ [Symbol.iterator]: () => ({ next: 42 }) }, 'object'],
      [{ [Symbol.iterator]: () => ({ next: () => null }) }, 'object'],
    ] as const) {
      await expect(
        commands.execute(layout, { mode: 'full', fixedNodeIds: badFixed as never, config: {} }),
      ).rejects.toMatchObject({
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_FIXED_NODES', receivedType },
      });
    }

    await expect(
      commands.execute(layout, { mode: 'full', fixedNodeIds: new Set([taskId]) as never, config: {} }),
    ).resolves.toBeNull();

    let iteratorReads = 0;
    let receiverMatched = false;
    const singleReadIterable = {
      item: taskId,
      get [Symbol.iterator]() {
        iteratorReads += 1;
        return function (this: { item: typeof taskId }) {
          receiverMatched = this === singleReadIterable;
          const item = this.item;
          let emitted = false;
          return {
            next() {
              if (emitted) return { done: true as const, value: undefined };
              emitted = true;
              return { done: false as const, value: item };
            },
          };
        };
      },
    };
    await expect(
      commands.execute(layout, { mode: 'full', fixedNodeIds: singleReadIterable as never, config: {} }),
    ).resolves.toBeNull();
    expect(iteratorReads).toBe(1);
    expect(receiverMatched).toBe(true);
    expect(seenFixed).toEqual([[true], [true]]);
  } finally {
    await host.dispose();
  }
});

test('createLayoutPlugin validates options and options.engine upfront with LayoutError(INVALID_REQUEST)', () => {
  const layout = defineCommand<LayoutCommandInput<Record<string, never>>, CanvasCommit | null>('layout.options-guard');
  for (const [badOptions, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['bad', 'string'],
    [[], 'array'],
  ] as const) {
    expect(() => createLayoutPlugin(badOptions as never)).toThrow(
      expect.objectContaining({
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_OPTIONS', receivedType },
      }),
    );
  }
  for (const [badEngine, receivedType] of [
    [null, 'null'],
    [undefined, 'undefined'],
    [42, 'number'],
    ['engine', 'string'],
    [[], 'array'],
  ] as const) {
    expect(() => createLayoutPlugin({ engine: badEngine as never, command: layout })).toThrow(
      expect.objectContaining({
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_ENGINE', receivedType },
      }),
    );
  }
});

test('plugin-layout preserves non-plain config, rejects non-object capabilities, and validates getPortService boundaries', async () => {
  class PrivateConfig {
    #scale: number;
    constructor(scale: number) {
      this.#scale = scale;
    }
    read(): number {
      return this.#scale;
    }
  }

  const taskId = nodeId('task');
  const layoutNonPlain = defineCommand<LayoutCommandInput<unknown>, CanvasCommit | null>('layout.non-plain');
  const layoutBadCaps = defineCommand<LayoutCommandInput<unknown>, CanvasCommit | null>('layout.bad-caps');
  const layoutBadResolvedCaps = defineCommand<LayoutCommandInput<unknown>, CanvasCommit | null>(
    'layout.bad-resolved-caps',
  );
  const layoutPortService = defineCommand<LayoutCommandInput<Record<string, never>>, CanvasCommit | null>(
    'layout.port-service-guard',
  );

  const privateConfig = new PrivateConfig(9);
  const mapConfig = new Map([['k', 2]]);
  const throwingProto = new Proxy(
    { ok: true },
    {
      getPrototypeOf() {
        throw new Error('getPrototypeOf trap');
      },
    },
  );
  let nonPlainReads: unknown[] = [];
  let badCapsComputeCalls = 0;
  let badResolvedCapsComputeCalls = 0;
  let nextPortService: unknown = undefined;

  const host = createPluginHost();
  let kernel!: KernelService;
  let commands!: CommandService;
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(
          createLayoutPlugin<unknown>({
            command: layoutNonPlain,
            engine: {
              id: 'non-plain',
              capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
              resolveCapabilities(config) {
                if (config === privateConfig) expect((config as PrivateConfig).read()).toBe(9);
                if (config === mapConfig) expect((config as Map<string, number>).get('k')).toBe(2);
                return { incremental: false, fixedNodes: false, selfLoops: false };
              },
              async compute(input, config) {
                if (config === privateConfig) nonPlainReads.push((config as PrivateConfig).read());
                else if (config === mapConfig) nonPlainReads.push((config as Map<string, number>).get('k'));
                else nonPlainReads.push(Reflect.get(config as object, 'ok'));
                return {
                  sourceRevision: input.revision,
                  positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
                };
              },
            },
          }),
        ),
        host.install(
          createLayoutPlugin<unknown>({
            command: layoutBadCaps,
            engine: {
              id: 'bad-caps',
              capabilities: null as never,
              async compute(input) {
                badCapsComputeCalls += 1;
                return { sourceRevision: input.revision, positions: [] };
              },
            },
          }),
        ),
        host.install(
          createLayoutPlugin<unknown>({
            command: layoutBadResolvedCaps,
            engine: {
              id: 'bad-resolved-caps',
              capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
              resolveCapabilities: () => [] as never,
              async compute(input) {
                badResolvedCapsComputeCalls += 1;
                return { sourceRevision: input.revision, positions: [] };
              },
            },
          }),
        ),
        host.install(
          createLayoutPlugin<Record<string, never>>({
            command: layoutPortService,
            engine: {
              id: 'port-guard',
              capabilities: { incremental: false, fixedNodes: false, selfLoops: false, ports: true },
              async compute(input) {
                return {
                  sourceRevision: input.revision,
                  positions: input.nodes.map((node) => ({ id: node.id, position: node.position })),
                };
              },
            },
            getPortService: () => nextPortService as never,
          }),
        ),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup({ services }) {
              kernel = services.kernel;
              commands = services.commands;
            },
          }),
        ),
      ].map((installation) => installation.whenActive()),
    );

    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: taskId,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });

    // Non-plain config instances & throwing getPrototypeOf Proxy
    await expect(
      commands.execute(layoutNonPlain, { mode: 'full', fixedNodeIds: [], config: privateConfig }),
    ).resolves.toBeNull();
    await expect(
      commands.execute(layoutNonPlain, { mode: 'full', fixedNodeIds: [], config: mapConfig }),
    ).resolves.toBeNull();
    await expect(
      commands.execute(layoutNonPlain, { mode: 'full', fixedNodeIds: [], config: throwingProto }),
    ).resolves.toBeNull();
    expect(nonPlainReads).toEqual([9, 2, true]);

    // Non-object static & resolved capabilities
    await expect(commands.execute(layoutBadCaps, { mode: 'full', fixedNodeIds: [], config: {} })).rejects.toMatchObject(
      {
        name: 'LayoutError',
        code: 'INVALID_REQUEST',
        details: { issue: 'INVALID_CAPABILITIES', receivedType: 'null' },
      },
    );
    await expect(
      commands.execute(layoutBadResolvedCaps, { mode: 'full', fixedNodeIds: [], config: {} }),
    ).rejects.toMatchObject({
      name: 'LayoutError',
      code: 'INVALID_REQUEST',
      details: { issue: 'INVALID_CAPABILITIES', receivedType: 'array' },
    });
    expect({ badCapsComputeCalls, badResolvedCapsComputeCalls }).toEqual({
      badCapsComputeCalls: 0,
      badResolvedCapsComputeCalls: 0,
    });

    // Malformed getPortService, snapshot, nodes, entries, ports, and sparse arrays
    const sparseNodes: unknown[] = [];
    sparseNodes.length = 1;
    const sparsePorts: unknown[] = [];
    sparsePorts.length = 1;
    Object.setPrototypeOf(sparsePorts, Object.assign(Object.create(Array.prototype), { 0: { id: 'proto-port' } }));
    const malformedServices: unknown[] = [
      null,
      42,
      [],
      { snapshot: 'not-fn' },
      { snapshot: () => null },
      { snapshot: () => ({ nodes: 'not-array' }) },
      { snapshot: () => ({ nodes: sparseNodes }) },
      { snapshot: () => ({ nodes: [null] }) },
      { snapshot: () => ({ nodes: [{ nodeId: '', ports: [] }] }) },
      { snapshot: () => ({ nodes: [{ nodeId: taskId, ports: 'not-array' }] }) },
      { snapshot: () => ({ nodes: [{ nodeId: taskId, ports: sparsePorts }] }) },
      { snapshot: () => ({ nodes: [{ nodeId: taskId, ports: [null] }] }) },
    ];
    for (const candidate of malformedServices) {
      nextPortService = candidate;
      await expect(
        commands.execute(layoutPortService, { mode: 'full', fixedNodeIds: [], portAware: true, config: {} }),
      ).rejects.toMatchObject({
        name: 'LayoutError',
        code: 'INVALID_INPUT',
      });
    }

    // Abort inside config getPrototypeOf trap stops before resolveCapabilities
    const protoAbort = new AbortController();
    const abortingProtoConfig = new Proxy(
      { ok: true },
      {
        getPrototypeOf() {
          protoAbort.abort(new DOMException('aborted-in-proto-trap', 'AbortError'));
          throw new Error('swallowed-proto-error');
        },
      },
    );
    await expect(
      commands.execute(
        layoutNonPlain,
        { mode: 'full', fixedNodeIds: [], config: abortingProtoConfig },
        { signal: protoAbort.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });

    // Abort inside port-snapshot Proxy getOwnPropertyDescriptor trap (Object.hasOwn) preserves AbortError
    const hasOwnAbort = new AbortController();
    const abortingPortsArray = new Proxy([{ id: 'p1' }], {
      getOwnPropertyDescriptor(target, prop) {
        if (prop === '0') {
          hasOwnAbort.abort(new DOMException('aborted-in-has-own', 'AbortError'));
          return undefined;
        }
        return Reflect.getOwnPropertyDescriptor(target, prop);
      },
    });
    nextPortService = {
      snapshot: () => ({ nodes: [{ nodeId: taskId, ports: abortingPortsArray }] }),
    };
    await expect(
      commands.execute(
        layoutPortService,
        { mode: 'full', fixedNodeIds: [], portAware: true, config: {} },
        { signal: hasOwnAbort.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });

    // Abort mid-port-read throws AbortError promptly
    const abortController = new AbortController();
    nextPortService = {
      snapshot() {
        return {
          nodes: [
            {
              nodeId: taskId,
              ports: [
                {
                  get id() {
                    abortController.abort(new DOMException('aborted-during-port-read', 'AbortError'));
                    return 'p1';
                  },
                },
              ],
            },
          ],
        };
      },
    };
    await expect(
      commands.execute(
        layoutPortService,
        { mode: 'full', fixedNodeIds: [], portAware: true, config: {} },
        { signal: abortController.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  } finally {
    await host.dispose();
  }
});

test('cancel-previous clears inFlightController before kernel.transact so post-commit observers do not abort completed requests', async () => {
  const taskId = nodeId('task');
  const layout = defineCommand<LayoutCommandInput<{ x: number }>, CanvasCommit | null>('layout.cancel-previous-commit');
  const capturedSignals: AbortSignal[] = [];

  const host = createPluginHost();
  let kernel!: KernelService;
  let commands!: CommandService;
  try {
    await Promise.all(
      [
        host.install(kernelPlugin),
        host.install(commandPlugin),
        host.install(
          createLayoutPlugin<{ x: number }>({
            command: layout,
            concurrency: 'cancel-previous',
            engine: {
              id: 'cancel-previous-test',
              capabilities: { incremental: false, fixedNodes: false, selfLoops: false },
              async compute(input, config, context) {
                capturedSignals.push(context.signal);
                return {
                  sourceRevision: input.revision,
                  positions: input.nodes.map((node) => ({
                    id: node.id,
                    position: { x: config.x, y: node.position.y },
                  })),
                };
              },
            },
          }),
        ),
        host.install(
          definePlugin({
            requires: { kernel: kernelService, commands: commandService },
            setup({ services }) {
              kernel = services.kernel;
              commands = services.commands;
            },
          }),
        ),
      ].map((installation) => installation.whenActive()),
    );

    kernel.transact((transaction) => {
      transaction.nodes.add({
        id: taskId,
        type: 'task',
        position: { x: 0, y: 0 },
        size: { width: 80, height: 40 },
        data: null,
      });
    });

    let secondRequest: Promise<CanvasCommit | null> | undefined;
    let firstAbortedAtObserverTime: boolean | undefined;
    const unsubscribe = kernel.observeCommits((commit) => {
      if (commit.changeSet.revision === 2 && !secondRequest) {
        secondRequest = commands.execute(layout, { mode: 'full', fixedNodeIds: [], config: { x: 200 } });
        firstAbortedAtObserverTime = capturedSignals[0]?.aborted;
      }
    });

    const firstCommit = await commands.execute(layout, { mode: 'full', fixedNodeIds: [], config: { x: 100 } });
    expect(firstCommit).not.toBeNull();
    expect(secondRequest).toBeDefined();
    await secondRequest;
    unsubscribe();

    expect(firstAbortedAtObserverTime).toBe(false);
    expect(capturedSignals[0]?.aborted).toBe(false);
    expect(capturedSignals[1]?.aborted).toBe(false);
    expect(kernel.read().query.getNode(taskId)?.position.x).toBe(200);
  } finally {
    await host.dispose();
  }
});
