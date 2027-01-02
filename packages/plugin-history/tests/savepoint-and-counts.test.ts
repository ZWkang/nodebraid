import { describe, expect, test } from 'bun:test';

import { nodeId, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  establishHistoryBaselineCommand,
  HistoryError,
  historyGroupService,
  historyPlugin,
  historySavepointService,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryConfig,
  type HistoryGroupService,
  type HistorySavepointService,
  type HistoryService,
} from '../src';

describe('@nodebraid/plugin-history savepoint tracking and stack counts', () => {
  test('tracks undoCount, redoCount, and isDirty relative to baseline and markSaved()', async () => {
    const { commands, history, host, kernel, savepoint } = await activateHistory();
    try {
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });

      kernel.transact((tx) => addNode(tx, 'n1'));
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });

      // Undo back to initial baseline restores clean state.
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 1,
        isDirty: false,
      });

      // Redo moves away from baseline -> dirty again.
      await commands.execute(redoCommand, undefined);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });

      // Mark saved at n1 -> publishes clean snapshot once; repeated markSaved() is a stable no-op.
      const observed: unknown[] = [];
      const unsubscribe = history.subscribe(() => observed.push(history.getSnapshot()));
      savepoint.markSaved();
      const savedSnapshot = history.getSnapshot();
      savepoint.markSaved();
      unsubscribe();

      expect(savedSnapshot).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: false,
      });
      expect(history.getSnapshot()).toBe(savedSnapshot);
      expect(observed).toEqual([savedSnapshot]);

      // Edit after savepoint -> dirty; undo back -> clean; undo past -> dirty; redo back -> clean.
      kernel.transact((tx) => addNode(tx, 'n2'));
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: false,
      });

      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 2,
        isDirty: true,
      });

      await commands.execute(redoCommand, undefined);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: false,
      });

      await commands.execute(redoCommand, undefined);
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

  test('keeps isDirty true when a diverging edit discards the savepoint in redo', async () => {
    const { commands, history, host, kernel, savepoint } = await activateHistory();
    try {
      kernel.transact((tx) => addNode(tx, 'n1'));
      kernel.transact((tx) => addNode(tx, 'n2'));
      savepoint.markSaved();

      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot().isDirty).toBeTrue();

      // Diverging edit clears redo (where the savepoint lived).
      kernel.transact((tx) => addNode(tx, 'n3'));
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });

      // Undoing back through every remaining entry never falsely becomes clean.
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot().isDirty).toBeTrue();
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 2,
        isDirty: true,
      });

      // Explicitly saving again restores clean state.
      savepoint.markSaved();
      expect(history.getSnapshot().isDirty).toBeFalse();
    } finally {
      await host.dispose();
    }
  });

  test('keeps isDirty accurate across maxEntries FIFO eviction', async () => {
    // Case 1: baseline savepoint becomes unreachable after eviction.
    {
      const { commands, history, host, kernel } = await activateHistory({ maxEntries: 2 });
      try {
        kernel.transact((tx) => addNode(tx, 'n1'));
        kernel.transact((tx) => addNode(tx, 'n2'));
        kernel.transact((tx) => addNode(tx, 'n3')); // evicts n1 -> baseline unreachable

        await commands.execute(undoCommand, undefined);
        await commands.execute(undoCommand, undefined);
        expect(history.getSnapshot()).toEqual({
          canUndo: false,
          canRedo: true,
          undoCount: 0,
          redoCount: 2,
          isDirty: true,
        });
      } finally {
        await host.dispose();
      }
    }

    // Case 2: savepoint at entry 1 survives single eviction (becoming the new stack floor),
    // then becomes unreachable once entry 2 is evicted.
    {
      const { commands, history, host, kernel, savepoint } = await activateHistory({ maxEntries: 2 });
      try {
        kernel.transact((tx) => addNode(tx, 'n1'));
        savepoint.markSaved();
        kernel.transact((tx) => addNode(tx, 'n2'));
        kernel.transact((tx) => addNode(tx, 'n3')); // evicts n1; floor is now post-n1 (the saved state)

        await commands.execute(undoCommand, undefined);
        expect(history.getSnapshot().isDirty).toBeTrue();
        await commands.execute(undoCommand, undefined);
        expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('n1')]);
        expect(history.getSnapshot()).toEqual({
          canUndo: false,
          canRedo: true,
          undoCount: 0,
          redoCount: 2,
          isDirty: false,
        });

        await commands.execute(redoCommand, undefined);
        await commands.execute(redoCommand, undefined);
        kernel.transact((tx) => addNode(tx, 'n4')); // evicts n2; post-n1 is now unreachable

        await commands.execute(undoCommand, undefined);
        await commands.execute(undoCommand, undefined);
        expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('n1'), nodeId('n2')]);
        expect(history.getSnapshot()).toEqual({
          canUndo: false,
          canRedo: true,
          undoCount: 0,
          redoCount: 2,
          isDirty: true,
        });
      } finally {
        await host.dispose();
      }
    }
  });

  test('markSaved() seals the top entry so auto-coalescing does not mutate the saved entry', async () => {
    let clock = 100;
    const { commands, history, host, kernel, savepoint } = await activateHistory({
      now: () => clock,
      shouldCoalesce: () => true,
    });
    try {
      const base: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(base));

      kernel.transact((tx) => tx.nodes.replace(base.id, { ...base, position: { x: 10, y: 0 } }));
      savepoint.markSaved();
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: false,
      });

      // Next edit within coalesce window must NOT fold into the saved x=10 entry.
      clock = 120;
      kernel.transact((tx) => tx.nodes.replace(base.id, { ...base, position: { x: 20, y: 0 } }));
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });

      // Undo returns precisely to saved x=10 and restores clean state.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(base.id)?.position).toEqual({ x: 10, y: 0 });
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: false,
      });
    } finally {
      await host.dispose();
    }
  });

  test('handles net-zero folding and mid-group markSaved() accurately', async () => {
    const { commands, history, historyGroup, host, kernel, savepoint } = await activateHistory({
      now: () => 100,
      shouldCoalesce: () => true,
    });
    try {
      const base: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(base));

      // Net-zero coalesce back to baseline restores clean state.
      kernel.transact((tx) => tx.nodes.replace(base.id, { ...base, position: { x: 10, y: 0 } }));
      expect(history.getSnapshot().isDirty).toBeTrue();
      kernel.transact((tx) => tx.nodes.replace(base.id, { ...base, position: { x: 0, y: 0 } }));
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });

      // Mid-group markSaved() invalidated when a later commit in the same group folds into that entry.
      const group = historyGroup.begin();
      kernel.transact((tx) => tx.nodes.replace(base.id, { ...base, position: { x: 10, y: 0 } }));
      savepoint.markSaved();
      expect(history.getSnapshot().isDirty).toBeFalse();
      kernel.transact((tx) => tx.nodes.replace(base.id, { ...base, position: { x: 20, y: 0 } }));
      group.close();

      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot().isDirty).toBeTrue();
      await commands.execute(redoCommand, undefined);
      expect(history.getSnapshot().isDirty).toBeTrue();
    } finally {
      await host.dispose();
    }
  });

  test('establishHistoryBaselineCommand resets savepoint to clean for both committing and net-zero baselines', async () => {
    const { commands, history, host, kernel, savepoint } = await activateHistory();
    try {
      kernel.transact((tx) => addNode(tx, 'n1'));
      savepoint.markSaved();
      await commands.execute(undoCommand, undefined);
      kernel.transact((tx) => addNode(tx, 'diverge'));
      expect(history.getSnapshot().isDirty).toBeTrue();

      // Committing baseline resets unreachable savepoint to clean.
      await commands.execute(establishHistoryBaselineCommand, (tx) => addNode(tx, 'imported'));
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });

      // Net-zero baseline also resets dirty state to clean.
      kernel.transact((tx) => addNode(tx, 'dirty-edit'));
      expect(history.getSnapshot().isDirty).toBeTrue();
      const result = await commands.execute(establishHistoryBaselineCommand, () => {});
      expect(result).toBeNull();
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });
    } finally {
      await host.dispose();
    }
  });

  test('anchors reentrant markSaved() from an earlier Kernel observer to the causal revision', async () => {
    let commands!: CommandService;
    let history!: HistoryService;
    let savepoint!: HistorySavepointService;
    let kernel!: KernelService;
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const commandProvider = host.install(commandPlugin);

    let savedOnRev1 = false;
    const earlierObserver = host.install(
      definePlugin({
        requires: { kernel: kernelService },
        setup(context) {
          context.own(
            context.services.kernel.observeCommits((commit) => {
              if (savedOnRev1 || commit.changeSet.revision !== 1) return;
              savedOnRev1 = true;
              savepoint.markSaved();
              context.services.kernel.transact((tx) => addNode(tx, 'after-save'));
            }),
          );
        },
      }),
    );
    await Promise.all([kernelProvider.whenActive(), commandProvider.whenActive(), earlierObserver.whenActive()]);

    const historyInstallation = host.install(historyPlugin);
    const consumer = host.install(
      definePlugin({
        requires: {
          commands: commandService,
          history: historyService,
          savepoint: historySavepointService,
          kernel: kernelService,
        },
        setup(context) {
          commands = context.services.commands;
          history = context.services.history;
          savepoint = context.services.savepoint;
          kernel = context.services.kernel;
        },
      }),
    );
    await Promise.all([historyInstallation.whenActive(), consumer.whenActive()]);

    try {
      kernel.transact((tx) => addNode(tx, 'saved-node'));
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });

      // Undoing after-save returns cleanly to saved-node!
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('saved-node')]);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: false,
      });
    } finally {
      await host.dispose();
    }
  });

  test('filtered commits do not change isDirty or stack counts', async () => {
    const { history, host, kernel } = await activateHistory({
      shouldRecord: (commit) => commit.changeSet.origin !== 'remote',
    });
    try {
      const initial = history.getSnapshot();
      kernel.transact((tx) => addNode(tx, 'remote-1'), { origin: 'remote' });
      expect(history.getSnapshot()).toBe(initial);
      expect(history.getSnapshot().isDirty).toBeFalse();
    } finally {
      await host.dispose();
    }
  });

  test('throws HistoryError SERVICE_DISPOSED on markSaved() after disposal and resets on fresh Activation', async () => {
    const savepoints: HistorySavepointService[] = [];
    const histories: HistoryService[] = [];
    const kernels: KernelService[] = [];
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const firstCommand = host.install(commandPlugin);
    const historyInstallation = host.install(historyPlugin);
    const consumer = host.install(
      definePlugin({
        requires: {
          history: historyService,
          savepoint: historySavepointService,
          kernel: kernelService,
        },
        setup(context) {
          histories.push(context.services.history);
          savepoints.push(context.services.savepoint);
          kernels.push(context.services.kernel);
        },
      }),
    );
    try {
      await Promise.all([
        kernelProvider.whenActive(),
        firstCommand.whenActive(),
        historyInstallation.whenActive(),
        consumer.whenActive(),
      ]);
      kernels[0]!.transact((tx) => addNode(tx, 'n1'));
      expect(histories[0]!.getSnapshot().isDirty).toBeTrue();

      await firstCommand.dispose();
      expect(() => savepoints[0]!.markSaved()).toThrow(HistoryError);
      try {
        savepoints[0]!.markSaved();
      } catch (error) {
        expect(error).toMatchObject({ domain: 'plugin.history', code: 'SERVICE_DISPOSED' });
      }

      const nextHistory = historyInstallation.whenActive();
      const nextConsumer = consumer.whenActive();
      const secondCommand = host.install(commandPlugin);
      await Promise.all([secondCommand.whenActive(), nextHistory, nextConsumer]);

      expect(savepoints[1]).not.toBe(savepoints[0]);
      expect(histories[1]!.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });
    } finally {
      await host.dispose();
    }
  });
});

describe('net change budget', () => {
  test('retains a whole oversized replacement and its exact saved bottom, then evicts past it', async () => {
    const { host, kernel, commands, history, savepoint } = await activateHistory({ maxChanges: 2 });
    try {
      kernel.transact((tx) => addNode(tx, 'old'));
      savepoint.markSaved();
      kernel.transact((tx) => {
        tx.nodes.remove(nodeId('old'));
        addNode(tx, 'a');
        addNode(tx, 'b');
      });
      expect(history.getSnapshot().undoCount).toBe(1);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((n) => n.id)).toEqual([nodeId('old')]);
      expect(history.getSnapshot().isDirty).toBeFalse();
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((n) => n.id)).toEqual([nodeId('a'), nodeId('b')]);
      kernel.transact((tx) => addNode(tx, 'next'));
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot()).toMatchObject({ undoCount: 0, redoCount: 1, isDirty: true });
    } finally {
      await host.dispose();
    }
  });

  test('reaccounts folded moves and opaque data, seals, then drops redo on a branch', async () => {
    const heavy = Object.freeze(Array<number>(1024).fill(1));
    const { host, kernel, commands, history, historyGroup, savepoint } = await activateHistory({
      maxChanges: 4,
      shouldCoalesce: () => true,
      changeWeight: (change) => (change.after?.data === heavy ? 4 : 1),
    });
    try {
      kernel.transact((tx) => addNode(tx, 'a'));
      savepoint.markSaved();
      const node = kernel.read().query.getNode(nodeId('a'))!;
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 1, y: 0 } }));
      expect(history.getSnapshot().undoCount).toBe(2);
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, data: heavy }));
      expect(history.getSnapshot().undoCount).toBe(1);
      historyGroup.seal();
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.data).toBeNull();
      expect(history.getSnapshot().isDirty).toBeFalse();
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.data).toBe(heavy);
      await commands.execute(undoCommand, undefined);
      kernel.transact((tx) => addNode(tx, 'b'));
      historyGroup.seal();
      kernel.transact((tx) => addNode(tx, 'c'));
      expect(history.getSnapshot()).toMatchObject({ undoCount: 2, redoCount: 0 });
      await commands.execute(undoCommand, undefined);
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot().isDirty).toBeFalse();
    } finally {
      await host.dispose();
    }
  });

  test('charges only net group changes, releases zero, and honors both limits after baseline', async () => {
    const { host, kernel, commands, history, historyGroup } = await activateHistory({ maxChanges: 3, maxEntries: 2 });
    try {
      const group = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'temp'));
      kernel.transact((tx) => tx.nodes.remove(nodeId('temp')));
      expect(history.getSnapshot()).toMatchObject({ undoCount: 0, isDirty: false });
      kernel.transact((tx) => addNode(tx, 'a'));
      kernel.transact((tx) => addNode(tx, 'b'));
      group.close();
      kernel.transact((tx) => addNode(tx, 'c'));
      expect(history.getSnapshot().undoCount).toBe(2);
      kernel.transact((tx) => {
        addNode(tx, 'd');
        addNode(tx, 'e');
        addNode(tx, 'f');
      });
      expect(history.getSnapshot().undoCount).toBe(1);
      await commands.execute(establishHistoryBaselineCommand, () => {});
      for (const id of ['g', 'h', 'i']) kernel.transact((tx) => addNode(tx, id));
      expect(history.getSnapshot().undoCount).toBe(2);
    } finally {
      await host.dispose();
    }
  });

  test('releases weight when an oversized open group shrinks before sealing', async () => {
    const { host, kernel, commands, history, historyGroup } = await activateHistory({
      maxChanges: 2,
      changeWeight: (change) => (change.id === nodeId('heavy') ? 3 : 1),
    });
    try {
      kernel.transact((tx) => addNode(tx, 'old'));
      const group = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'a'));
      kernel.transact((tx) => addNode(tx, 'heavy'));
      expect(history.getSnapshot().undoCount).toBe(1);
      kernel.transact((tx) => tx.nodes.remove(nodeId('heavy')));
      group.close();
      kernel.transact((tx) => addNode(tx, 'b'));
      expect(history.getSnapshot().undoCount).toBe(2);
      await commands.execute(undoCommand, undefined);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((n) => n.id)).toEqual([nodeId('old')]);
      expect(history.getSnapshot().isDirty).toBeTrue();
    } finally {
      await host.dispose();
    }
  });

  test('queues estimator and observer writes and never reweighs replay', async () => {
    let calls = 0;
    const { host, kernel, commands, history, historyGroup } = await activateHistory({
      maxChanges: Number.MAX_SAFE_INTEGER,
      shouldCoalesce: () => true,
      changeWeight(change) {
        if (++calls === 1) {
          historyGroup.seal();
          kernel.transact((tx) => addNode(tx, 'nested'));
        }
        return change.id === nodeId('first') ? Number.MAX_SAFE_INTEGER : 1;
      },
    });
    try {
      const unsubscribe = kernel.observeCommits((commit) => {
        if (commit.changeSet.revision === 2) {
          historyGroup.seal();
          kernel.transact((tx) => addNode(tx, 'third'));
        }
      });
      kernel.transact((tx) => addNode(tx, 'first'));
      unsubscribe();
      expect(history.getSnapshot().undoCount).toBe(2);
      await commands.execute(undoCommand, undefined);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((n) => n.id)).toEqual([nodeId('first')]);
      expect(calls).toBe(3);
    } finally {
      await host.dispose();
    }
  });
});

function addNode(
  transaction: Parameters<KernelService['transact']>[0] extends (tx: infer T) => void ? T : never,
  id: string,
): void {
  transaction.nodes.add({ id: nodeId(id), type: 'task', position: { x: 0, y: 0 }, data: null });
}

async function activateHistory(config?: HistoryConfig) {
  let commands!: CommandService;
  let history!: HistoryService;
  let historyGroup!: HistoryGroupService;
  let savepoint!: HistorySavepointService;
  let kernel!: KernelService;
  const host = createPluginHost();
  const consumer = definePlugin({
    requires: {
      commands: commandService,
      history: historyService,
      historyGroup: historyGroupService,
      savepoint: historySavepointService,
      kernel: kernelService,
    },
    setup(context) {
      commands = context.services.commands;
      history = context.services.history;
      historyGroup = context.services.historyGroup;
      savepoint = context.services.savepoint;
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
  return { commands, history, historyGroup, savepoint, host, kernel };
}
