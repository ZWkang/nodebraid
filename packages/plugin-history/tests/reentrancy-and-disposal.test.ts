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
  historySavepointService,
  historyService,
  undoCommand,
  type HistoryConfig,
  type HistoryGroupService,
  type HistorySavepointService,
  type HistoryService,
  type HistorySnapshot,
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

  const { commands, host } = await activateHistoryWithKernel(stubKernel);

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

test('does not leak unhandledRejection when kernel.transact observes synchronously before returning null or throwing', async () => {
  const realKernel = createCanvasKernel();
  let observer: ((commit: CanvasCommit) => void) | undefined;
  let mode: 'normal' | 'null-after-observe' | 'throw-after-observe' = 'normal';
  const txFailure = new Error('tx-failed-after-observe');
  const stubKernel: KernelService = {
    read: () => realKernel.read(),
    transact(update, metadata) {
      const commit = realKernel.transact(update, metadata);
      if (commit) observer?.(commit);
      if (mode === 'null-after-observe' && metadata?.origin === 'history') return null;
      if (mode === 'throw-after-observe' && metadata?.origin === 'history') throw txFailure;
      return commit;
    },
    observeCommits(listener) {
      observer = listener;
      return () => {
        if (observer === listener) observer = undefined;
      };
    },
  };

  const { commands, history, host } = await activateHistoryWithKernel(stubKernel);
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', onUnhandled);

  try {
    stubKernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));

    // 1. Replay observes synchronously then transact returns null -> CONTRACT_VIOLATION, zero unhandledRejection.
    mode = 'null-after-observe';
    const nullReplayError = await commands.execute(undoCommand, undefined).catch((error: unknown) => error);
    expect(nullReplayError).toBeInstanceOf(HistoryError);
    expect(nullReplayError).toMatchObject({ domain: 'plugin.history', code: 'CONTRACT_VIOLATION' });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unhandled).toEqual([]);

    // 2. Replay observes synchronously then transact throws -> original error, zero unhandledRejection.
    mode = 'normal';
    stubKernel.transact((tx) => tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    mode = 'throw-after-observe';
    const throwReplayError = await commands.execute(undoCommand, undefined).catch((error: unknown) => error);
    expect(throwReplayError).toBe(txFailure);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unhandled).toEqual([]);

    // 3. Baseline observes synchronously then transact throws -> original error, zero unhandledRejection.
    mode = 'normal';
    stubKernel.transact((tx) => tx.nodes.add({ id: nodeId('n3'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    mode = 'throw-after-observe';
    const throwBaselineError = await commands
      .execute(establishHistoryBaselineCommand, (tx) =>
        tx.nodes.add({ id: nodeId('n4'), type: 'task', position: { x: 0, y: 0 }, data: null }),
      )
      .catch((error: unknown) => error);
    expect(throwBaselineError).toBe(txFailure);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unhandled).toEqual([]);

    // 4. Baseline observes synchronously then transact returns null -> throws CONTRACT_VIOLATION with
    //    observed-before-return details and does not enter the net-zero branch to wipe reentrant post-baseline commits.
    mode = 'normal';
    stubKernel.transact((tx) => tx.nodes.add({ id: nodeId('n5'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    expect(history.getSnapshot().undoCount).toBe(1);
    let injectedReentrantCommit = false;
    const stopSub = history.subscribe(() => {
      if (!injectedReentrantCommit && history.getSnapshot().undoCount === 0) {
        injectedReentrantCommit = true;
        stubKernel.transact((tx) =>
          tx.nodes.add({ id: nodeId('n-reentrant'), type: 'task', position: { x: 10, y: 0 }, data: null }),
        );
      }
    });
    mode = 'null-after-observe';
    const nullBaselineError = await commands
      .execute(establishHistoryBaselineCommand, (tx) =>
        tx.nodes.add({ id: nodeId('n6'), type: 'task', position: { x: 0, y: 0 }, data: null }),
      )
      .catch((error: unknown) => error);
    stopSub();
    expect(nullBaselineError).toBeInstanceOf(HistoryError);
    expect(nullBaselineError).toMatchObject({
      domain: 'plugin.history',
      code: 'CONTRACT_VIOLATION',
      details: {
        commandId: establishHistoryBaselineCommand.id,
        phase: 'observed-before-return',
      },
    });
    expect(injectedReentrantCommit).toBe(true);
    expect(history.getSnapshot().undoCount).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(unhandled).toEqual([]);
  } finally {
    process.off('unhandledRejection', onUnhandled);
    await host.dispose();
  }
});

async function activateHistoryWithKernel(stubKernel: KernelService) {
  let commands!: CommandService;
  let history!: HistoryService;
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
      requires: { commands: commandService, history: historyService },
      setup(context) {
        commands = context.services.commands;
        history = context.services.history;
      },
    }),
  );
  await Promise.all([kernelProvider, commandProvider, historyInst, consumer].map((inst) => inst.whenActive()));
  return { commands, history, host };
}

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

test('history.subscribe gives each registration independent identity and idempotent unsubscribe', async () => {
  const { history, host, kernel } = await activateHistory();
  try {
    let calls = 0;
    const listener = () => {
      calls += 1;
    };
    const u1 = history.subscribe(listener);
    const u2 = history.subscribe(listener);

    // Unsubscribing the first registration leaves the second active.
    u1();
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    expect(calls).toBe(1);

    // Repeated calls to an already-unsubscribed handle must not cancel a newer registration of the same function.
    const u3 = history.subscribe(listener);
    u2();
    u1();
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 10, y: 0 }, data: null }));
    expect(calls).toBe(2);

    u3();
    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n3'), type: 'task', position: { x: 20, y: 0 }, data: null }));
    expect(calls).toBe(2);
  } finally {
    await host.dispose();
  }
});

test('publishSnapshot preserves current-round recipient snapshot while omitting unsubscribed listeners from subsequent BFS rounds', async () => {
  const { history, historySavepoint, host, kernel } = await activateHistory();
  try {
    const sub2Snapshots: HistorySnapshot[] = [];
    let unsub2!: () => void;
    let saved = false;
    history.subscribe(() => {
      if (!saved) {
        saved = true;
        unsub2();
        historySavepoint.markSaved();
      }
    });
    unsub2 = history.subscribe(() => {
      sub2Snapshots.push(history.getSnapshot());
    });

    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
    // Current round still delivers once to the snapshotted recipient; next BFS round and future commits omit it.
    expect(sub2Snapshots).toHaveLength(1);
    expect(sub2Snapshots[0]?.isDirty).toBe(false);

    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 10, y: 0 }, data: null }));
    expect(sub2Snapshots).toHaveLength(1);
  } finally {
    await host.dispose();
  }
});

test('publishSnapshot drains reentrant markSaved breadth-first without duplicate identical-snapshot delivery', async () => {
  const { history, historySavepoint, host, kernel } = await activateHistory();
  try {
    const events: string[] = [];
    const sub1Snapshots: HistorySnapshot[] = [];
    const sub2Snapshots: HistorySnapshot[] = [];
    let addedAfterSaveCalls = 0;
    let saved = false;

    history.subscribe(() => {
      const current = history.getSnapshot();
      sub1Snapshots.push(current);
      events.push(`sub1:${current.undoCount}:${current.isDirty}`);
      if (!saved && current.isDirty) {
        saved = true;
        historySavepoint.markSaved();
        history.subscribe(() => {
          addedAfterSaveCalls += 1;
        });
      }
    });
    history.subscribe(() => {
      const current = history.getSnapshot();
      sub2Snapshots.push(current);
      events.push(`sub2:${current.undoCount}:${current.isDirty}`);
    });

    kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));

    // sub1 sees dirty -> marks saved -> sub2 sees latest clean snapshot once -> next BFS round notifies sub1 of clean snapshot.
    expect(events).toEqual(['sub1:1:true', 'sub2:1:false', 'sub1:1:false']);
    expect(sub1Snapshots).toHaveLength(2);
    expect(sub1Snapshots[0]).not.toBe(sub1Snapshots[1]);
    expect(sub2Snapshots).toHaveLength(1);
    expect(sub2Snapshots[0]).toBe(sub1Snapshots[1]);
    // Listener registered after markSaved already starts at that snapshot and is not spuriously notified.
    expect(addedAfterSaveCalls).toBe(0);
  } finally {
    await host.dispose();
  }
});

test('setup attaches context.signal abort before kernel.read and short-circuits registrations after disposal', async () => {
  // 1. Disposal triggered during initial kernel.read() skips observeCommits and all three command registrations.
  {
    const faults: DiagnosticFault[] = [];
    let observeCalls = 0;
    let registerCalls = 0;
    let disposeHistory!: () => Promise<void>;
    let disposePromise: Promise<void> | undefined;
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const fakeKernel = host.install(
      definePlugin({
        name: 'setup-abort-kernel-read',
        provides: { kernel: kernelService },
        setup() {
          return {
            kernel: Object.freeze({
              read() {
                if (!disposePromise) disposePromise = disposeHistory();
                return { snapshot: { revision: 0, nodes: [], edges: [] } };
              },
              observeCommits() {
                observeCalls += 1;
                return () => undefined;
              },
              transact() {
                return null;
              },
            }) as unknown as KernelService,
          };
        },
      }),
    );
    const fakeCommands = host.install(
      definePlugin({
        name: 'setup-abort-commands-read',
        provides: { commands: commandService },
        setup() {
          return {
            commands: Object.freeze({
              register() {
                registerCalls += 1;
                return { dispose: async () => undefined };
              },
            }) as unknown as CommandService,
          };
        },
      }),
    );
    await Promise.all([fakeKernel.whenActive(), fakeCommands.whenActive()]);
    const historyInst = host.install(historyPlugin);
    disposeHistory = () => historyInst.dispose();
    try {
      await expect(historyInst.whenActive()).rejects.toThrow();
      expect(disposePromise).toBeDefined();
      await disposePromise;
      expect(observeCalls).toBe(0);
      expect(registerCalls).toBe(0);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  }

  // 2. Disposal triggered during observeCommits skips all command registrations.
  {
    const faults: DiagnosticFault[] = [];
    let registerCalls = 0;
    let disposeHistory!: () => Promise<void>;
    let disposePromise: Promise<void> | undefined;
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const fakeKernel = host.install(
      definePlugin({
        name: 'setup-abort-kernel-observe',
        provides: { kernel: kernelService },
        setup() {
          return {
            kernel: Object.freeze({
              read() {
                return { snapshot: { revision: 0, nodes: [], edges: [] } };
              },
              observeCommits() {
                if (!disposePromise) disposePromise = disposeHistory();
                return () => undefined;
              },
              transact() {
                return null;
              },
            }) as unknown as KernelService,
          };
        },
      }),
    );
    const fakeCommands = host.install(
      definePlugin({
        name: 'setup-abort-commands-observe',
        provides: { commands: commandService },
        setup() {
          return {
            commands: Object.freeze({
              register() {
                registerCalls += 1;
                return { dispose: async () => undefined };
              },
            }) as unknown as CommandService,
          };
        },
      }),
    );
    await Promise.all([fakeKernel.whenActive(), fakeCommands.whenActive()]);
    const historyInst = host.install(historyPlugin);
    disposeHistory = () => historyInst.dispose();
    try {
      await expect(historyInst.whenActive()).rejects.toThrow();
      expect(disposePromise).toBeDefined();
      await disposePromise;
      expect(registerCalls).toBe(0);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  }

  // 3. Disposal triggered during the first commands.register skips remaining command registrations.
  {
    const faults: DiagnosticFault[] = [];
    let registerCalls = 0;
    let disposeHistory!: () => Promise<void>;
    let disposePromise: Promise<void> | undefined;
    const host = createPluginHost({ diagnostics: { faultReporter: (fault) => faults.push(fault) } });
    const kernelInst = host.install(kernelPlugin);
    const fakeCommands = host.install(
      definePlugin({
        name: 'setup-abort-commands-first-register',
        provides: { commands: commandService },
        setup() {
          return {
            commands: Object.freeze({
              register() {
                registerCalls += 1;
                if (!disposePromise) disposePromise = disposeHistory();
                return { dispose: async () => undefined };
              },
            }) as unknown as CommandService,
          };
        },
      }),
    );
    await Promise.all([kernelInst.whenActive(), fakeCommands.whenActive()]);
    const historyInst = host.install(historyPlugin);
    disposeHistory = () => historyInst.dispose();
    try {
      await expect(historyInst.whenActive()).rejects.toThrow();
      expect(disposePromise).toBeDefined();
      await disposePromise;
      expect(registerCalls).toBe(1);
      expect(faults).toEqual([]);
    } finally {
      await host.dispose();
    }
  }
});

async function activateHistory(config?: HistoryConfig, faultReporter?: (fault: DiagnosticFault) => void) {
  let commands!: CommandService;
  let history!: HistoryService;
  let historyGroup!: HistoryGroupService;
  let historySavepoint!: HistorySavepointService;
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
        historySavepoint: historySavepointService,
        kernel: kernelService,
      },
      setup(context) {
        commands = context.services.commands;
        history = context.services.history;
        historyGroup = context.services.historyGroup;
        historySavepoint = context.services.historySavepoint;
        kernel = context.services.kernel;
      },
    }),
  );
  await Promise.all([kernelInst, commandInst, historyInst, consumerInst].map((inst) => inst.whenActive()));
  return {
    commands,
    history,
    historyGroup,
    historySavepoint,
    host,
    kernel,
    installations: { kernel: kernelInst, command: commandInst, history: historyInst },
  };
}
