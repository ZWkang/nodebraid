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
