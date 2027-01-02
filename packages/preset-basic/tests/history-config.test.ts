import { expect, test } from 'bun:test';

import { nodeId } from '@nodebraid/kernel';
import { commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  HistoryError,
  historyGroupService,
  historySavepointService,
  historyService,
  undoCommand,
  type HistoryConfig,
  type HistoryGroupService,
  type HistorySavepointService,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('Composition forwards optional history config and exposes historyGroupService and historySavepointService', async () => {
  let weights = 0;
  let clock = 100;
  const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
    history: {
      maxEntries: 2,
      maxChanges: 4,
      changeWeight: () => {
        weights++;
        return 2;
      },
      now: () => clock,
      shouldCoalesce: ({ elapsedMs }) => elapsedMs <= 200,
      shouldRecord: (commit) => commit.changeSet.origin !== 'remote',
    },
  });
  const host = createPluginHost();
  let kernel!: KernelService;
  let commands!: CommandService;
  let history!: HistoryService;
  let historyGroup!: HistoryGroupService;
  let historySavepoint!: HistorySavepointService;
  const consumer = host.install(
    definePlugin({
      requires: {
        kernel: kernelService,
        commands: commandService,
        history: historyService,
        historyGroup: historyGroupService,
        historySavepoint: historySavepointService,
      },
      setup(context) {
        kernel = context.services.kernel;
        commands = context.services.commands;
        history = context.services.history;
        historyGroup = context.services.historyGroup;
        historySavepoint = context.services.historySavepoint;
      },
    }),
  );
  const composition = host.install(plugin);

  try {
    await Promise.all([composition.whenActive(), consumer.whenActive()]);
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    clock = 150;
    kernel.transact((tx) =>
      tx.nodes.replace(nodeId('n1'), { id: nodeId('n1'), type: 'task', position: { x: 10, y: 0 }, data: null }),
    );
    expect(weights).toBe(2);
    historySavepoint.markSaved();
    expect(history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 1,
      redoCount: 0,
      isDirty: false,
    });
    // Filtered remote commit does not enter undo stack or flip isDirty.
    kernel.transact(
      (tx) => tx.nodes.add({ id: nodeId('remote'), type: 'task', position: { x: 5, y: 0 }, data: null }),
      {
        origin: 'remote',
      },
    );
    expect(history.getSnapshot()).toEqual({
      canUndo: true,
      canRedo: false,
      undoCount: 1,
      redoCount: 0,
      isDirty: false,
    });
    historyGroup.seal();
    clock = 160;
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 20, y: 0 }, data: null }));
    clock = 500;
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n3'), type: 'task', position: { x: 30, y: 0 }, data: null }));

    // maxEntries: 2 evicted the coalesced n1 entry (the saved point is now the floor); n3 and n2 remain undoable.
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(nodeId('n3'))).toBeUndefined();
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(nodeId('n2'))).toBeUndefined();
    expect(kernel.read().query.getNode(nodeId('n1'))?.position).toEqual({ x: 10, y: 0 });
    expect(kernel.read().query.getNode(nodeId('remote'))).toBeDefined();
    expect(history.getSnapshot()).toEqual({
      canUndo: false,
      canRedo: true,
      undoCount: 0,
      redoCount: 2,
      isDirty: false,
    });
  } finally {
    await host.dispose();
  }
});

test('invalid History options fail the Composition with the original HistoryError', async () => {
  const invalidCases: unknown[] = [
    null,
    [],
    { maxEntries: 0 },
    { shouldRecord: 'remote' },
    { maxEntries: 2, unexpected: true },
    Object.defineProperty({ maxEntries: 2 }, 'hidden', { value: true, enumerable: false }),
    {
      get maxEntries(): never {
        throw new Error('Unknown History field must be rejected before reading maxEntries.');
      },
      unexpected: true,
    },
  ];
  for (const history of invalidCases) {
    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { history: history as HistoryConfig });
    const host = createPluginHost();
    const composition = host.install(plugin);
    try {
      const error = await composition.whenActive().catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(HistoryError);
      expect(error).toMatchObject({ domain: 'plugin.history', code: 'INVALID_CONFIG' });
      expect(composition.getSnapshot()).toEqual({ status: 'failed', error });
    } finally {
      await host.dispose();
    }
  }
});

test.each(['enumerable', 'non-enumerable', 'inherited'] as const)(
  'Composition captures %s History options once at creation across mutation and fresh Hosts',
  async (kind) => {
    let maxEntriesReads = 0;
    let currentMaxEntries = 1;
    const descriptor = {
      enumerable: kind === 'enumerable',
      get() {
        maxEntriesReads += 1;
        return currentMaxEntries;
      },
    };
    const history: HistoryConfig =
      kind === 'inherited'
        ? Object.create(Object.defineProperty({}, 'maxEntries', descriptor))
        : Object.defineProperty({}, 'maxEntries', descriptor);

    const plugin = createBasicCanvasPlugin(() => new TestCanvasRenderer(), { history });
    expect(maxEntriesReads).toBe(1);
    currentMaxEntries = 0;

    for (let generation = 0; generation < 2; generation += 1) {
      const host = createPluginHost();
      let kernel!: KernelService;
      let commands!: CommandService;
      let historySvc!: HistoryService;
      const composition = host.install(plugin);
      const consumer = host.install(
        definePlugin({
          requires: { kernel: kernelService, commands: commandService, history: historyService },
          setup(context) {
            kernel = context.services.kernel;
            commands = context.services.commands;
            historySvc = context.services.history;
          },
        }),
      );
      try {
        await Promise.all([composition.whenActive(), consumer.whenActive()]);
        kernel.transact((tx) => tx.nodes.add({ id: nodeId('a'), type: 'task', position: { x: 0, y: 0 }, data: null }));
        kernel.transact((tx) => tx.nodes.add({ id: nodeId('b'), type: 'task', position: { x: 1, y: 1 }, data: null }));
        await commands.execute(undoCommand, undefined);
        expect(historySvc.getSnapshot()).toEqual({
          canUndo: false,
          canRedo: true,
          undoCount: 0,
          redoCount: 1,
          isDirty: true,
        });
      } finally {
        await host.dispose();
      }
    }
    expect(maxEntriesReads).toBe(1);
  },
);

test('Composition preserves original getter failure when reading History options', () => {
  const original = new Error('history getter failed');
  let caught: unknown;
  try {
    createBasicCanvasPlugin(() => new TestCanvasRenderer(), {
      history: {
        get maxEntries(): never {
          throw original;
        },
      },
    });
  } catch (error) {
    caught = error;
  }
  expect(caught).toBe(original);
});
