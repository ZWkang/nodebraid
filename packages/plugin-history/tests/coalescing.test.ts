import { describe, expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import { nodeId, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  establishHistoryBaselineCommand,
  historyDiagnosticEvents,
  historyGroupService,
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryCoalesceContext,
  type HistoryConfig,
  type HistoryGroupService,
  type HistoryService,
} from '../src';

describe('@nodebraid/plugin-history coalescing and fault isolation', () => {
  test('merges consecutive same-node moves and data updates within the injected clock window', async () => {
    let clock = 1_000;
    const observedContexts: HistoryCoalesceContext[] = [];
    const { commands, history, host, kernel } = await activateHistory({
      now: () => clock,
      shouldCoalesce(context) {
        observedContexts.push(context);
        if (context.elapsedMs > 500) return false;
        if (context.previous.changes.length !== 1 || context.next.changes.length !== 1) return false;
        const prev = context.previous.changes[0]!;
        const next = context.next.changes[0]!;
        return (
          prev.entity === 'node' &&
          next.entity === 'node' &&
          prev.id === next.id &&
          prev.before !== null &&
          prev.after !== null &&
          next.before !== null &&
          next.after !== null &&
          context.previous.commandId === context.next.commandId
        );
      },
    });
    try {
      const baseNode: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: { text: '' } };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(baseNode));

      // Three consecutive moves within 500ms sliding window -> 1 entry.
      clock = 1_100;
      kernel.transact((tx) => tx.nodes.replace(baseNode.id, { ...baseNode, position: { x: 10, y: 0 } }), {
        origin: 'interaction',
        commandId: 'interaction.nodes.move',
      });
      clock = 1_300;
      kernel.transact((tx) => tx.nodes.replace(baseNode.id, { ...baseNode, position: { x: 20, y: 0 } }), {
        origin: 'interaction',
        commandId: 'interaction.nodes.move',
      });
      clock = 1_700;
      kernel.transact((tx) => tx.nodes.replace(baseNode.id, { ...baseNode, position: { x: 30, y: 0 } }), {
        origin: 'interaction',
        commandId: 'interaction.nodes.move',
      });

      // Pause > 500ms, then two consecutive data updates -> 2nd entry.
      clock = 2_500;
      const movedNode: CanvasNode = { ...baseNode, position: { x: 30, y: 0 } };
      kernel.transact((tx) => tx.nodes.replace(baseNode.id, { ...movedNode, data: { text: 'a' } }), {
        origin: 'command',
        commandId: 'node.data.update',
      });
      clock = 2_650;
      kernel.transact((tx) => tx.nodes.replace(baseNode.id, { ...movedNode, data: { text: 'ab' } }), {
        origin: 'command',
        commandId: 'node.data.update',
      });

      expect(observedContexts).toHaveLength(4);
      expect(Object.isFrozen(observedContexts[0]!)).toBeTrue();
      expect(observedContexts[0]).toMatchObject({ previousTimestamp: 1_100, nextTimestamp: 1_300, elapsedMs: 200 });
      expect(observedContexts[1]).toMatchObject({ previousTimestamp: 1_300, nextTimestamp: 1_700, elapsedMs: 400 });
      expect(observedContexts[1]!.previous.commandId).toBe('interaction.nodes.move');
      expect(observedContexts[2]).toMatchObject({ previousTimestamp: 1_700, nextTimestamp: 2_500, elapsedMs: 800 });
      expect(observedContexts[3]).toMatchObject({ previousTimestamp: 2_500, nextTimestamp: 2_650, elapsedMs: 150 });

      // First Undo undoes both data updates in one step.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(baseNode.id)).toEqual(movedNode);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });

      // Second Undo undoes all three moves in one step.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(baseNode.id)).toEqual(baseNode);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 2,
        isDirty: false,
      });

      // Redo steps back cleanly through both folded entries.
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(baseNode.id)).toEqual(movedNode);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(baseNode.id)?.data).toEqual({ text: 'ab' });
    } finally {
      await host.dispose();
    }
  });

  test('seal() explicitly breaks the coalescing chain without calling shouldCoalesce', async () => {
    let calls = 0;
    const { commands, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce() {
        calls += 1;
        return true;
      },
    });
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      historyGroup.seal();
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));

      expect(calls).toBe(0);

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 10, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
    } finally {
      await host.dispose();
    }
  });

  test('pops net-zero coalesced entry and does not retroactively coalesce into sealed older entries', async () => {
    let calls = 0;
    const { commands, history, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce() {
        calls += 1;
        return true;
      },
    });
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      // Entry 1: move (0 -> 5), then seal.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 5, y: 0 } }));
      historyGroup.seal();

      // Entry 2: move (5 -> 15), then move back (15 -> 5) -> net-zero, Entry 2 is popped.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 15, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 5, y: 0 } }));
      expect(calls).toBe(1);

      // Next commit moves (5 -> 25): Entry 1 underneath is sealed, so this MUST start a new Entry 2.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 25, y: 0 } }));
      expect(calls).toBe(1);

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 5, y: 0 });
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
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

  test('never coalesces Replay Commits, Baseline Commits, or commits across group boundaries', async () => {
    let calls = 0;
    const { commands, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce() {
        calls += 1;
        return true;
      },
    });
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      // Move 1 -> undo -> redo -> Move 2 must NOT coalesce into redone Move 1.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      await commands.execute(undoCommand, undefined);
      await commands.execute(redoCommand, undefined);
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
      expect(calls).toBe(0);

      // Undo Move 2 -> Move 3 must NOT coalesce into exposed Move 1.
      await commands.execute(undoCommand, undefined);
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      expect(calls).toBe(0);

      // Explicit group must NOT call shouldCoalesce and seals on close.
      const group = historyGroup.begin();
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 40, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 50, y: 0 } }));
      group.close();
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 60, y: 0 } }));
      expect(calls).toBe(0);

      // Verify exact undo stack: 60 -> 50 -> 30 -> 10 -> 0.
      const positionsAfterUndo: number[] = [];
      for (let i = 0; i < 4; i += 1) {
        await commands.execute(undoCommand, undefined);
        positionsAfterUndo.push(kernel.read().query.getNode(node.id)!.position.x);
      }
      expect(positionsAfterUndo).toEqual([50, 30, 10, 0]);
    } finally {
      await host.dispose();
    }
  });

  test('reports diagnostic fault and falls back to a separate entry when shouldCoalesce throws or returns non-boolean', async () => {
    const events: DiagnosticEvent[] = [];
    const faults: DiagnosticFault[] = [];
    const thrown = new Error('coalesce predicate failed');
    let mode: 'throw' | 'non-boolean' | 'allow' = 'throw';
    const { commands, host, kernel } = await activateHistory(
      {
        now: () => 100,
        shouldCoalesce() {
          if (mode === 'throw') throw thrown;
          if (mode === 'non-boolean') return Promise.resolve(true) as unknown as boolean;
          return true;
        },
      },
      {
        sink: (event) => events.push(event),
        faultReporter: (fault) => faults.push(fault),
      },
    );
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      // Predicate throws -> falls back to separate entry, no lost step.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
      // Predicate returns non-boolean (Promise) -> fault reported, falls back to separate entry.
      mode = 'non-boolean';
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      // Predicate recovers and coalesces the next step into the 30 entry.
      mode = 'allow';
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 40, y: 0 } }));

      const coalesceEvents = events.filter((event) => event.name === historyDiagnosticEvents.coalesceFault);
      expect(coalesceEvents).toHaveLength(2);
      expect(coalesceEvents[0]!.error).toBe(thrown);
      expect(coalesceEvents[0]!.attributes).toEqual({ beforeRevision: 2, revision: 3 });
      expect(coalesceEvents[1]!.attributes).toEqual({ beforeRevision: 3, revision: 4 });
      expect(faults).toHaveLength(2);
      expect(faults[0]!.error).toBe(thrown);

      // Undo steps: 40 -> 20 (30+40 coalesced) -> 10 -> 0.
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

  test('reports diagnostic fault and records separate entry when now() throws or returns non-finite', async () => {
    const faults: DiagnosticFault[] = [];
    const clockError = new Error('clock unavailable');
    let clockMode: 'ok' | 'throw' | 'nan' = 'ok';
    const { commands, host, kernel } = await activateHistory(
      {
        now() {
          if (clockMode === 'throw') throw clockError;
          if (clockMode === 'nan') return Number.NaN;
          return 100;
        },
        shouldCoalesce: () => true,
      },
      { faultReporter: (fault) => faults.push(fault) },
    );
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      clockMode = 'throw';
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
      clockMode = 'nan';
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));

      expect(faults).toHaveLength(2);
      expect(faults[0]!.error).toBe(clockError);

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

  test('guards reentrant undo and seal/begin calls inside shouldCoalesce', async () => {
    let commandsRef!: CommandService;
    let groupRef!: HistoryGroupService;
    let reentrantUndo: Promise<unknown> | undefined;
    let mode: 'undo' | 'seal' = 'undo';
    const { commands, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce() {
        if (mode === 'undo') {
          reentrantUndo = commandsRef.execute(undoCommand, undefined);
          void reentrantUndo.catch(() => {});
          return true;
        }
        groupRef.seal();
        return true;
      },
    });
    commandsRef = commands;
    groupRef = historyGroup;
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
      await expect(reentrantUndo).rejects.toMatchObject({ code: 'HISTORY_NOT_CAUGHT_UP' });

      // seal() inside shouldCoalesce prevents coalescing into the sealed top entry even when returning true.
      mode = 'seal';
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 20, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
    } finally {
      await host.dispose();
    }
  });

  test('coalescing into the top entry does not trigger maxEntries eviction', async () => {
    const { commands, historyGroup, host, kernel } = await activateHistory({
      maxEntries: 2,
      now: () => 100,
      shouldCoalesce: () => true,
    });
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      historyGroup.seal();
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 40, y: 0 } }));

      // Both entries (0->10 and 10->40) survive maxEntries: 2.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 10, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
    } finally {
      await host.dispose();
    }
  });

  test('stops cleanly without publishing when Activation is disposed inside shouldCoalesce', async () => {
    let hostRef: ReturnType<typeof createPluginHost> | undefined;
    let disposePromise: Promise<void> | undefined;
    const { commands, history, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce() {
        disposePromise = hostRef!.dispose();
        return true;
      },
    });
    hostRef = host;
    const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
    await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));
    const observedSnapshots: unknown[] = [];
    history.subscribe(() => observedSnapshots.push(history.getSnapshot()));

    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
    observedSnapshots.length = 0;

    kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
    await disposePromise;

    expect(observedSnapshots).toEqual([]);
    expect(() => history.getSnapshot()).toThrow();
  });

  test('isolates reentrant historyGroup.begin() called inside shouldCoalesce', async () => {
    let groupRef!: HistoryGroupService;
    let openedHandle: { close(): void } | undefined;
    let triggerBegin = false;
    const { commands, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce() {
        if (triggerBegin) {
          triggerBegin = false;
          openedHandle = groupRef.begin();
        }
        return true;
      },
    });
    groupRef = historyGroup;
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));
      triggerBegin = true;
      // This commit triggers begin() inside shouldCoalesce -> does NOT coalesce into 0->10, starts its own sealed entry.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
      // Subsequent commits inside the opened group fold together into a 3rd entry.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 40, y: 0 } }));
      openedHandle!.close();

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

  test('respects seal() called by an earlier Kernel observer before History observes the current revision', async () => {
    let commands!: CommandService;
    let historyGroup!: HistoryGroupService;
    let kernel!: KernelService;
    let sealedOnce = false;
    const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const commandProvider = host.install(commandPlugin);
    const earlierObserver = host.install(
      definePlugin({
        requires: { kernel: kernelService },
        setup(context) {
          context.own(
            context.services.kernel.observeCommits((commit) => {
              if (sealedOnce || commit.changeSet.revision !== 2) return;
              sealedOnce = true;
              historyGroup.seal();
              context.services.kernel.transact((tx) =>
                tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }),
              );
            }),
          );
        },
      }),
    );
    await Promise.all([kernelProvider.whenActive(), commandProvider.whenActive(), earlierObserver.whenActive()]);

    const historyInstallation = host.install(historyPlugin, {
      now: () => 100,
      shouldCoalesce: () => true,
    });
    const consumer = host.install(
      definePlugin({
        requires: { commands: commandService, historyGroup: historyGroupService, kernel: kernelService },
        setup(context) {
          commands = context.services.commands;
          historyGroup = context.services.historyGroup;
          kernel = context.services.kernel;
        },
      }),
    );
    await Promise.all([historyInstallation.whenActive(), consumer.whenActive()]);

    try {
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));
      // Rev 2 triggers earlierObserver -> seal() at rev 2 -> queues rev 3 (x: 20).
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));

      // Rev 3 must NOT have coalesced into rev 2.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 10, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
    } finally {
      await host.dispose();
    }
  });

  test('respects seal() between queued reentrant commits inside history.subscribe()', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce: () => true,
    });
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      let triggered = false;
      history.subscribe(() => {
        if (triggered) return;
        triggered = true;
        kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
        historyGroup.seal();
        kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      });

      // Rev 2 (x: 10) triggers subscriber -> queues rev 3 (x: 20) -> seal() at rev 3 -> queues rev 4 (x: 30).
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));

      // Rev 3 coalesced with rev 2 (0 -> 20), sealed before rev 4 (20 -> 30).
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 20, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
    } finally {
      await host.dispose();
    }
  });

  test('does not prematurely seal earlier queued commits that precede seal() during dispatch', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory({
      now: () => 100,
      shouldCoalesce: () => true,
    });
    try {
      const node: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(node));

      let triggered = false;
      history.subscribe(() => {
        if (triggered) return;
        triggered = true;
        kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 20, y: 0 } }));
        kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 25, y: 0 } }));
        historyGroup.seal();
        kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 30, y: 0 } }));
      });

      // Rev 2 (x: 10) -> queued rev 3 (x: 20) & rev 4 (x: 25) all coalesce before seal() at rev 4; rev 5 (x: 30) is separate.
      kernel.transact((tx) => tx.nodes.replace(node.id, { ...node, position: { x: 10, y: 0 } }));

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 25, y: 0 });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(node.id)?.position).toEqual({ x: 0, y: 0 });
    } finally {
      await host.dispose();
    }
  });
});

async function activateHistory(
  config?: HistoryConfig,
  diagnostics?: {
    readonly sink?: (event: DiagnosticEvent) => void;
    readonly faultReporter?: (fault: DiagnosticFault) => void;
  },
) {
  let commands!: CommandService;
  let history!: HistoryService;
  let historyGroup!: HistoryGroupService;
  let kernel!: KernelService;
  const host = createPluginHost(diagnostics ? { diagnostics } : undefined);
  const consumer = definePlugin({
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
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    config === undefined ? host.install(historyPlugin) : host.install(historyPlugin, config),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { commands, history, historyGroup, host, kernel };
}
