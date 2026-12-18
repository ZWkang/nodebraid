import { expect, test } from 'bun:test';

import type { DiagnosticFault } from '@nodebraid/diagnostics';
import { createCanvasKernel, nodeId, type CanvasCommit, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  establishHistoryBaselineCommand,
  HistoryError,
  historyGroupService,
  historyPlugin,
  historyService,
  undoCommand,
  type HistoryConfig,
  type HistoryGroupService,
  type HistoryService,
} from '../src';

test('historyGroup.seal() called inside config.now() seals the top entry and skips shouldCoalesce', async () => {
  let groupRef!: HistoryGroupService;
  let nowCalls = 0;
  let shouldCoalesceCalls = 0;
  const { commands, historyGroup, host, kernel } = await activateHistory({
    now() {
      nowCalls += 1;
      if (nowCalls === 2) groupRef.seal();
      return 100 + nowCalls * 10;
    },
    shouldCoalesce() {
      shouldCoalesceCalls += 1;
      return true;
    },
  });
  groupRef = historyGroup;
  try {
    const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
    await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

    // Entry 1: 0 -> 10
    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
    // Entry 2: 10 -> 20, now() calls seal() -> must seal Entry 1, skip shouldCoalesce, and seal Entry 2.
    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
    // Entry 3: 20 -> 30 -> Entry 2 was also sealed at revision 3, so Entry 3 stays separate too.
    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));

    expect(shouldCoalesceCalls).toBe(0);

    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 20, y: 0 });
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 10, y: 0 });
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
  } finally {
    await host.dispose();
  }
});

test('historyGroup.seal() inside a faulting config.now() resets coalescing state for later commits', async () => {
  let groupRef!: HistoryGroupService;
  let nowCalls = 0;
  const faults: DiagnosticFault[] = [];
  const { commands, historyGroup, host, kernel } = await activateHistory(
    {
      now() {
        nowCalls += 1;
        if (nowCalls === 2) {
          groupRef.seal();
          return Number.NaN;
        }
        return 100;
      },
      shouldCoalesce: () => true,
    },
    (fault) => faults.push(fault),
  );
  groupRef = historyGroup;
  try {
    const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
    await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));

    // Verify evaluatingCoalesce and pendingSealRevisions reset cleanly after seal() + clock fault:
    // rev 4 queues rev 5 & rev 6 before seal() and rev 7 after; if evaluatingCoalesce stayed stuck true,
    // seal() would prematurely split rev 4 from rev 5.
    let queued = false;
    const unsubscribe = kernel.observeCommits((commit) => {
      if (queued || commit.changeSet.revision !== 4) return;
      queued = true;
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 35, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 40, y: 0 } }));
      historyGroup.seal();
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 45, y: 0 } }));
    });
    try {
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
    } finally {
      unsubscribe();
    }

    expect(faults).toHaveLength(1);
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 40, y: 0 });
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 20, y: 0 });
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 10, y: 0 });
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
  } finally {
    await host.dispose();
  }
});

for (const trigger of ['host', 'history', 'kernel', 'command'] as const) {
  test(`disposing ${trigger} inside a history.subscribe() listener stops remaining subscriber notifications`, async () => {
    const faults: DiagnosticFault[] = [];
    const { history, host, kernel, installations } = await activateHistory(undefined, (fault) => faults.push(fault));
    let firstCalls = 0;
    let secondCalls = 0;
    let disposePromise: Promise<void> | undefined;

    history.subscribe(() => {
      firstCalls += 1;
      if (trigger === 'host') disposePromise = host.dispose();
      else if (trigger === 'history') disposePromise = installations.history.dispose();
      else if (trigger === 'kernel') disposePromise = installations.kernel.dispose();
      else disposePromise = installations.command.dispose();
    });
    history.subscribe(() => {
      secondCalls += 1;
      history.getSnapshot();
    });

    try {
      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
      await disposePromise;
      expect({ firstCalls, secondCalls, faults: faults.length }).toEqual({
        firstCalls: 1,
        secondCalls: 0,
        faults: 0,
      });
    } finally {
      await host.dispose();
    }
  });
}

test('a throwing subscriber that also disposes still reports its own fault without running later subscribers', async () => {
  const faults: DiagnosticFault[] = [];
  const { history, host, kernel } = await activateHistory(undefined, (fault) => faults.push(fault));
  const failure = new Error('subscriber-1-failed');
  let secondCalls = 0;
  let disposePromise: Promise<void> | undefined;

  history.subscribe(() => {
    disposePromise = host.dispose();
    throw failure;
  });
  history.subscribe(() => {
    secondCalls += 1;
  });

  try {
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    await disposePromise;
    expect(secondCalls).toBe(0);
    expect(faults).toHaveLength(1);
    expect(faults[0]?.error).toBe(failure);
  } finally {
    await host.dispose();
  }
});

test('throws structured HistoryError CONTRACT_VIOLATION when Kernel violates commit or replay contracts', async () => {
  const realKernel = createCanvasKernel();
  let observer: ((commit: CanvasCommit) => void) | undefined;
  let replayMode: 'null' | 'mismatch' | 'normal' = 'normal';
  const stubKernel: KernelService = {
    read: () => realKernel.read(),
    transact(update, metadata) {
      if (replayMode === 'null' && metadata?.origin === 'history') return null;
      const commit = realKernel.transact(update, metadata);
      if (commit && replayMode === 'mismatch' && metadata?.origin === 'history') {
        const fakeCommit: CanvasCommit = Object.freeze({
          before: commit.before,
          after: commit.after,
          changeSet: commit.changeSet,
        });
        observer?.(fakeCommit);
        return commit;
      }
      if (commit) observer?.(commit);
      return commit;
    },
    observeCommits(listener) {
      observer = listener;
      return () => {
        if (observer === listener) observer = undefined;
      };
    },
  };

  let commands!: CommandService;
  const host = createPluginHost();
  const kernelProvider = host.install(
    definePlugin({
      provides: { kernel: kernelService },
      setup: () => ({ kernel: stubKernel }),
    }),
  );
  const commandProvider = host.install(commandPlugin);
  const historyInst = host.install(historyPlugin);
  const consumer = host.install(
    definePlugin({
      requires: { commands: commandService },
      setup(context) {
        commands = context.services.commands;
      },
    }),
  );
  await Promise.all([kernelProvider, commandProvider, historyInst, consumer].map((inst) => inst.whenActive()));

  try {
    stubKernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));

    // 1. Replay producing null throws HistoryError('CONTRACT_VIOLATION').
    replayMode = 'null';
    const nullReplayError = await commands.execute(undoCommand, undefined).catch((error: unknown) => error);
    expect(nullReplayError).toBeInstanceOf(HistoryError);
    expect(nullReplayError).toMatchObject({ domain: 'plugin.history', code: 'CONTRACT_VIOLATION' });

    // 2. Discontinuous beforeRevision throws HistoryError('CONTRACT_VIOLATION').
    replayMode = 'normal';
    const view = realKernel.read();
    expect(() =>
      observer?.(
        Object.freeze({
          before: view,
          after: view,
          changeSet: Object.freeze({ beforeRevision: 99, revision: 100, changes: Object.freeze([]) }),
        }),
      ),
    ).toThrow(HistoryError);

    // 3. Mismatched commit identity during replay rejects with HistoryError('CONTRACT_VIOLATION').
    replayMode = 'mismatch';
    const mismatchError = await commands.execute(undoCommand, undefined).catch((error: unknown) => error);
    expect(mismatchError).toBeInstanceOf(HistoryError);
    expect(mismatchError).toMatchObject({ domain: 'plugin.history', code: 'CONTRACT_VIOLATION' });
  } finally {
    await host.dispose();
  }
});

test.each(['shouldCoalesce', 'now', 'shouldRecord'] as const)(
  'historyGroup.seal() inside %s after a reentrant commit anchors to the newer revision without splitting earlier commits',
  async (hook) => {
    let kernelRef!: KernelService;
    let groupRef!: HistoryGroupService;
    const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
    let nowCalls = 0;
    let recordCalls = 0;
    let reentered = false;
    const triggerReentrantSeal = () => {
      reentered = true;
      kernelRef.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      groupRef.seal();
      kernelRef.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 40, y: 0 } }));
    };

    const { commands, history, historyGroup, host, kernel } = await activateHistory({
      shouldRecord() {
        recordCalls += 1;
        if (hook === 'shouldRecord' && recordCalls === 2 && !reentered) {
          triggerReentrantSeal();
        }
        return true;
      },
      now() {
        nowCalls += 1;
        if (hook === 'now' && nowCalls === 2 && !reentered) {
          triggerReentrantSeal();
        }
        return 100;
      },
      shouldCoalesce() {
        if (hook === 'shouldCoalesce' && !reentered) {
          triggerReentrantSeal();
        }
        return true;
      },
    });
    kernelRef = kernel;
    groupRef = historyGroup;

    try {
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));

      // Revs 2, 3, 4 coalesce into [0 -> 30] (sealed at rev 4); rev 5 stays separate [30 -> 40].
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 30, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
      expect(history.getSnapshot().canUndo).toBeFalse();
    } finally {
      await host.dispose();
    }
  },
);

async function activateHistory(config?: HistoryConfig, faultReporter?: (fault: DiagnosticFault) => void) {
  let commands!: CommandService;
  let history!: HistoryService;
  let historyGroup!: HistoryGroupService;
  let kernel!: KernelService;
  const host = createPluginHost(faultReporter ? { diagnostics: { faultReporter } } : undefined);
  const kernelInst = host.install(kernelPlugin);
  const commandInst = host.install(commandPlugin);
  const historyInst = config === undefined ? host.install(historyPlugin) : host.install(historyPlugin, config);
  const consumerInst = host.install(
    definePlugin({
      requires: {
        commands: commandService,
        history: historyService,
        historyGroup: historyGroupService,
        kernel: kernelService,
      },
      setup(context) {
        commands = context.services.commands;
        history = context.services.history;
        historyGroup = context.services.historyGroup;
        kernel = context.services.kernel;
      },
    }),
  );
  await Promise.all([kernelInst, commandInst, historyInst, consumerInst].map((inst) => inst.whenActive()));
  return {
    commands,
    history,
    historyGroup,
    host,
    kernel,
    installations: { kernel: kernelInst, command: commandInst, history: historyInst },
  };
}
