import { describe, expect, test } from 'bun:test';

import { nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  HistoryError,
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryConfig,
  type HistoryService,
} from '../src';

describe('@nodebraid/plugin-history config and maxEntries', () => {
  test('enforces maxEntries with FIFO eviction from the oldest entry', async () => {
    const { commands, history, host, kernel } = await activateHistory({ maxEntries: 2 });
    try {
      for (const id of ['n1', 'n2', 'n3']) {
        kernel.transact((transaction) => {
          transaction.nodes.add({ id: nodeId(id), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
      }

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('n3'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('n2'))).toBeDefined();
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('n2'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('n1'))).toBeDefined();
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 2,
        isDirty: true,
      });

      await expect(commands.execute(undoCommand, undefined)).rejects.toMatchObject({ code: 'UNDO_EMPTY' });

      await commands.execute(redoCommand, undefined);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('n1'), nodeId('n2'), nodeId('n3')]);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });
    } finally {
      await host.dispose();
    }
  });

  test('supports maxEntries: 1 keeping only the latest entry', async () => {
    const { commands, history, host, kernel } = await activateHistory({ maxEntries: 1 });
    try {
      kernel.transact((transaction) => {
        transaction.nodes.add({ id: nodeId('first'), type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      const atCapacitySnapshot = history.getSnapshot();
      let notifications = 0;
      const unsubscribe = history.subscribe(() => {
        notifications += 1;
      });
      kernel.transact((transaction) => {
        transaction.nodes.add({ id: nodeId('second'), type: 'task', position: { x: 1, y: 1 }, data: null });
      });
      unsubscribe();
      expect(notifications).toBe(0);
      expect(history.getSnapshot()).toBe(atCapacitySnapshot);

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('first')]);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 1,
        isDirty: true,
      });
      await expect(commands.execute(undoCommand, undefined)).rejects.toMatchObject({ code: 'UNDO_EMPTY' });
    } finally {
      await host.dispose();
    }
  });

  test('accepts empty config and explicit undefined optional fields', async () => {
    for (const config of [
      undefined,
      {},
      { maxEntries: undefined, shouldCoalesce: undefined, shouldRecord: undefined, now: undefined },
    ]) {
      const { host, history, kernel } = await activateHistory(config);
      try {
        kernel.transact((transaction) => {
          transaction.nodes.add({ id: nodeId('a'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        expect(history.getSnapshot()).toEqual({
          canUndo: true,
          canRedo: false,
          undoCount: 1,
          redoCount: 0,
          isDirty: true,
        });
      } finally {
        await host.dispose();
      }
    }
  });

  test('rejects invalid config values and unknown keys with HistoryError INVALID_CONFIG', async () => {
    const host = createPluginHost();
    const kernelInstallation = host.install(kernelPlugin);
    const commandInstallation = host.install(commandPlugin);
    await Promise.all([kernelInstallation.whenActive(), commandInstallation.whenActive()]);

    const invalidConfigs: unknown[] = [
      null,
      [],
      'bad',
      42,
      { maxEntries: 0 },
      { maxEntries: -1 },
      { maxEntries: 1.5 },
      { maxEntries: Number.NaN },
      { maxChanges: 0 },
      { maxChanges: -1 },
      { maxChanges: 1.5 },
      { maxChanges: Number.NaN },
      { maxChanges: Infinity },
      { maxChanges: Number.MAX_SAFE_INTEGER + 1 },
      { changeWeight: null },
      { changeWeight: 2 },
      { maxEntries: Number.POSITIVE_INFINITY },
      { maxEntries: Number.NEGATIVE_INFINITY },
      { maxEntries: Number.MAX_SAFE_INTEGER + 1 },
      { maxEntries: '2' },
      { maxEntries: null },
      { shouldCoalesce: true },
      { shouldCoalesce: null },
      { now: 123 },
      { now: null },
      { maxEntries: 2, unexpected: true },
      Object.defineProperty({ maxEntries: 2 }, 'hidden', { value: true, enumerable: false }),
      { [Symbol('unknown')]: true },
      {
        get maxEntries(): never {
          throw new Error('Unknown fields must be rejected before reading maxEntries.');
        },
        unexpected: true,
      },
    ];

    try {
      for (const config of invalidConfigs) {
        const installation = host.install(historyPlugin, config as never);
        const error = await installation.whenActive().catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(HistoryError);
        expect(error).toMatchObject({ domain: 'plugin.history', code: 'INVALID_CONFIG' });
        expect(installation.getSnapshot()).toEqual({ status: 'failed', error });
        await installation.dispose();
      }
    } finally {
      await host.dispose();
    }
  });

  test.each(['enumerable', 'non-enumerable', 'inherited'] as const)(
    'captures %s config fields once at install and retains them across mutation and dependency recovery',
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
      const config: HistoryConfig =
        kind === 'inherited'
          ? Object.create(Object.defineProperty({}, 'maxEntries', descriptor))
          : Object.defineProperty({}, 'maxEntries', descriptor);

      const host = createPluginHost();
      const kernelInstallation = host.install(kernelPlugin);
      const firstCommandInstallation = host.install(commandPlugin);
      const historyInstallation = host.install(historyPlugin, config);
      expect(maxEntriesReads).toBe(1);
      currentMaxEntries = 0;

      let commands!: CommandService;
      let kernel!: KernelService;
      let history!: HistoryService;
      const consumer = host.install(
        definePlugin({
          requires: { commands: commandService, kernel: kernelService, history: historyService },
          setup(context) {
            commands = context.services.commands;
            kernel = context.services.kernel;
            history = context.services.history;
          },
        }),
      );

      try {
        await Promise.all([
          kernelInstallation.whenActive(),
          firstCommandInstallation.whenActive(),
          historyInstallation.whenActive(),
          consumer.whenActive(),
        ]);

        // Lose and restore Command Service: History re-activates without re-reading caller config.
        await firstCommandInstallation.dispose();
        const secondCommandInstallation = host.install(commandPlugin);
        await Promise.all([
          secondCommandInstallation.whenActive(),
          historyInstallation.whenActive(),
          consumer.whenActive(),
        ]);
        expect(maxEntriesReads).toBe(1);

        kernel.transact((transaction) => {
          transaction.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
        });
        kernel.transact((transaction) => {
          transaction.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 1, y: 1 }, data: null });
        });
        await commands.execute(undoCommand, undefined);
        expect(history.getSnapshot()).toEqual({
          canUndo: false,
          canRedo: true,
          undoCount: 0,
          redoCount: 1,
          isDirty: true,
        });
      } finally {
        await host.dispose();
      }
    },
  );
});

async function activateHistory(config?: HistoryConfig) {
  let commands!: CommandService;
  let history!: HistoryService;
  let kernel!: KernelService;
  const host = createPluginHost();
  const consumer = definePlugin({
    requires: { commands: commandService, history: historyService, kernel: kernelService },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      kernel = context.services.kernel;
    },
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    config === undefined ? host.install(historyPlugin) : host.install(historyPlugin, config),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { commands, history, host, kernel };
}
