import { describe, expect, test } from 'bun:test';

import type { DiagnosticEvent, DiagnosticFault } from '@nodebraid/diagnostics';
import { edgeId, KernelError, nodeId, type CanvasCommit, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  establishHistoryBaselineCommand,
  HistoryError,
  historyDiagnosticEvents,
  historyGroupService,
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryConfig,
  type HistoryGroupService,
  type HistoryService,
} from '../src';

test('reports invalid change weights and counts each failed estimate as one', async () => {
  const events: DiagnosticEvent[] = [];
  const invalid = [0, -1, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER + 1, '1', null];
  const { host, history, kernel } = await activateHistory(
    {
      maxChanges: 2,
      changeWeight() {
        if (!invalid.length) throw new Error('weight unavailable');
        return invalid.shift() as number;
      },
    },
    { sink: (event) => events.push(event), faultReporter: () => {} },
  );
  try {
    const count = invalid.length + 1;
    for (let i = 0; i < count; i++) {
      kernel.transact((tx) =>
        tx.nodes.add({ id: nodeId(String(i)), type: 'task', position: { x: 0, y: 0 }, data: null }),
      );
    }
    expect(events.filter((event) => event.name === historyDiagnosticEvents.changeWeightFault)).toHaveLength(count);
    expect(history.getSnapshot().undoCount).toBe(2);
  } finally {
    await host.dispose();
  }
});

describe('@nodebraid/plugin-history shouldRecord filtering', () => {
  test('skips non-recordable commits without clearing redo and keeps observedRevision caught up', async () => {
    const inspectedCommits: CanvasCommit[] = [];
    const { commands, history, host, kernel } = await activateHistory({
      shouldRecord(commit) {
        inspectedCommits.push(commit);
        return commit.changeSet.origin !== 'remote';
      },
    });
    try {
      kernel.transact(
        (tx) => tx.nodes.add({ id: nodeId('local-1'), type: 'task', position: { x: 0, y: 0 }, data: null }),
        { origin: 'local' },
      );
      kernel.transact(
        (tx) => tx.nodes.add({ id: nodeId('local-2'), type: 'task', position: { x: 10, y: 0 }, data: null }),
        { origin: 'local' },
      );
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot().canUndo).toBeTrue();
      expect(history.getSnapshot().canRedo).toBeTrue();

      const snapshotBeforeRemote = history.getSnapshot();
      let notifications = 0;
      const unsubscribe = history.subscribe(() => {
        notifications += 1;
      });

      const remoteCommit = kernel.transact(
        (tx) => tx.nodes.add({ id: nodeId('remote-1'), type: 'task', position: { x: 20, y: 0 }, data: null }),
        { origin: 'remote' },
      );
      unsubscribe();

      expect(remoteCommit).not.toBeNull();
      expect(inspectedCommits.at(-1)).toBe(remoteCommit!);
      expect(notifications).toBe(0);
      expect(history.getSnapshot()).toBe(snapshotBeforeRemote);

      // Redo stack is preserved and History is caught up at remote revision, so redo succeeds.
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('local-2'))).toBeDefined();
      expect(kernel.read().query.getNode(nodeId('remote-1'))).toBeDefined();

      // Undo reverses only local-2, leaving remote-1 intact.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('local-2'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('remote-1'))).toBeDefined();
    } finally {
      await host.dispose();
    }
  });

  test('never invokes shouldRecord for Replay or Baseline commits', async () => {
    const origins: Array<string | undefined> = [];
    const { commands, host, kernel } = await activateHistory({
      shouldRecord(commit) {
        origins.push(commit.changeSet.origin);
        return true;
      },
    });
    try {
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.nodes.add({ id: nodeId('base'), type: 'task', position: { x: 0, y: 0 }, data: null });
      });
      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 10, y: 0 }, data: null }), {
        origin: 'user',
      });
      await commands.execute(undoCommand, undefined);
      await commands.execute(redoCommand, undefined);
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.nodes.add({ id: nodeId('base-2'), type: 'task', position: { x: 20, y: 0 }, data: null });
      });

      expect(origins).toEqual(['user']);
    } finally {
      await host.dispose();
    }
  });

  test('reports recordFilterFault and defaults to recording when shouldRecord throws or returns non-boolean', async () => {
    const events: DiagnosticEvent[] = [];
    const faults: DiagnosticFault[] = [];
    const thrown = new Error('filter failed');
    let mode: 'throw' | 'non-boolean' | 'skip' = 'throw';
    const { commands, host, kernel } = await activateHistory(
      {
        shouldRecord() {
          if (mode === 'throw') throw thrown;
          if (mode === 'non-boolean') return Promise.resolve(false) as unknown as boolean;
          return false;
        },
      },
      {
        sink: (event) => events.push(event),
        faultReporter: (fault) => faults.push(fault),
      },
    );
    try {
      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
      mode = 'non-boolean';
      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 1, y: 0 }, data: null }));
      mode = 'skip';
      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n3'), type: 'task', position: { x: 2, y: 0 }, data: null }));

      const filterEvents = events.filter((event) => event.name === historyDiagnosticEvents.recordFilterFault);
      expect(filterEvents).toHaveLength(2);
      expect(filterEvents[0]!.error).toBe(thrown);
      expect(filterEvents[0]!.attributes).toEqual({ beforeRevision: 0, revision: 1 });
      expect(filterEvents[1]!.attributes).toEqual({ beforeRevision: 1, revision: 2 });
      expect(faults).toHaveLength(2);

      // n2 and n1 were recorded (safe default true); n3 was skipped.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('n2'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('n3'))).toBeDefined();
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('n1'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('n3'))).toBeDefined();
      await expect(commands.execute(undoCommand, undefined)).rejects.toMatchObject({ code: 'UNDO_EMPTY' });
    } finally {
      await host.dispose();
    }
  });

  test('does not advance observedRevision while shouldRecord is running and handles disposal cleanly', async () => {
    let commandsRef!: CommandService;
    let hostRef!: ReturnType<typeof createPluginHost>;
    let attempt: Promise<CanvasCommit> | undefined;
    let disposePromise: Promise<void> | undefined;
    let step = 0;

    const { commands, host, kernel } = await activateHistory({
      shouldRecord() {
        step += 1;
        if (step === 1) {
          attempt = commandsRef.execute(undoCommand, undefined);
          void attempt.catch(() => {});
          return true;
        }
        disposePromise = hostRef.dispose();
        return true;
      },
    });
    commandsRef = commands;
    hostRef = host;

    try {
      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null }));
      await expect(attempt).rejects.toMatchObject({ code: 'HISTORY_NOT_CAUGHT_UP' });

      kernel.transact((tx) => tx.nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 1, y: 0 }, data: null }));
      await disposePromise;
    } finally {
      await host.dispose();
    }
  });

  test('skips non-recordable commits inside HistoryGroup and seals auto-coalescing across skipped commits', async () => {
    let clock = 100;
    const { commands, history, historyGroup, host, kernel } = await activateHistory({
      now: () => clock,
      shouldCoalesce: () => true,
      shouldRecord: (commit) => commit.changeSet.origin !== 'remote',
    });
    try {
      const n1: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      await commands.execute(establishHistoryBaselineCommand, (tx) => tx.nodes.add(n1));

      // Auto-coalesce broken by skipped remote commit to preserve sequential ChangeSet folding invariants.
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 10, y: 0 } }), { origin: 'local' });
      kernel.transact(
        (tx) => tx.nodes.add({ id: nodeId('remote-a'), type: 'task', position: { x: 0, y: 0 }, data: null }),
        {
          origin: 'remote',
        },
      );
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 20, y: 0 } }), { origin: 'local' });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(n1.id)?.position).toEqual({ x: 10, y: 0 });
      expect(history.getSnapshot().canRedo).toBeTrue();

      // Group containing only skipped commits does not clear redo or add an entry.
      const emptyFilteredGroup = historyGroup.begin();
      kernel.transact(
        (tx) => tx.nodes.add({ id: nodeId('remote-b'), type: 'task', position: { x: 1, y: 0 }, data: null }),
        {
          origin: 'remote',
        },
      );
      emptyFilteredGroup.close();
      expect(history.getSnapshot().canRedo).toBeTrue();

      // Group with local + remote + local folds only local edits into one entry.
      const mixedGroup = historyGroup.begin();
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 30, y: 0 } }), { origin: 'local' });
      kernel.transact(
        (tx) => tx.nodes.add({ id: nodeId('remote-c'), type: 'task', position: { x: 2, y: 0 }, data: null }),
        {
          origin: 'remote',
        },
      );
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 40, y: 0 } }), { origin: 'local' });
      mixedGroup.close();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(n1.id)?.position).toEqual({ x: 10, y: 0 });
      expect(kernel.read().query.getNode(nodeId('remote-c'))).toBeDefined();
    } finally {
      await host.dispose();
    }
  });

  test('does not fold across an ignored commit touching the same entity inside an open HistoryGroup', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory({
      shouldRecord: (commit) => commit.changeSet.origin !== 'remote',
    });
    try {
      const n1: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: 'v0' };
      const n2: CanvasNode = { id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null };
      const e1: CanvasEdge = {
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: n1.id },
        target: { nodeId: n2.id },
        data: 'e0',
      };
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.nodes.add(n1);
        tx.nodes.add(n2);
        tx.edges.add(e1);
      });

      // Case 1: Overlapping node edit inside group splits rather than absorbing remote data into undo entry.
      const group = historyGroup.begin();
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 10, y: 0 }, data: 'v0' }), {
        origin: 'local',
      });
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 10, y: 0 }, data: 'remote' }), {
        origin: 'remote',
      });
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 20, y: 0 }, data: 'remote' }), {
        origin: 'local',
      });
      group.close();

      expect(history.getSnapshot().undoCount).toBe(2);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(n1.id)).toEqual({ ...n1, position: { x: 10, y: 0 }, data: 'remote' });
      const conflictError = await commands.execute(undoCommand, undefined).catch((error: unknown) => error);
      expect(conflictError).toBeInstanceOf(KernelError);
      expect(conflictError).toMatchObject({ code: 'CHANGE_SET_CONFLICT' });
      expect(kernel.read().query.getNode(n1.id)?.data).toBe('remote');

      // Case 2: Returning to pre-group state after an ignored overlapping edit must NOT falsely collapse to net-zero.
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.nodes.replace(n1.id, n1);
      });
      const revertGroup = historyGroup.begin();
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 10, y: 0 }, data: 'v0' }), {
        origin: 'local',
      });
      kernel.transact((tx) => tx.nodes.replace(n1.id, { ...n1, position: { x: 10, y: 0 }, data: 'remote' }), {
        origin: 'remote',
      });
      kernel.transact((tx) => tx.nodes.replace(n1.id, n1), { origin: 'local' });
      revertGroup.close();

      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(n1.id)).toEqual({ ...n1, position: { x: 10, y: 0 }, data: 'remote' });

      // Case 3: Overlapping edge edit inside group also splits instead of absorbing remote edge data.
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.edges.replace(e1.id, e1);
      });
      const edgeGroup = historyGroup.begin();
      kernel.transact((tx) => tx.edges.replace(e1.id, { ...e1, data: 'e1' }), { origin: 'local' });
      kernel.transact((tx) => tx.edges.replace(e1.id, { ...e1, data: 'e-remote' }), { origin: 'remote' });
      kernel.transact((tx) => tx.edges.replace(e1.id, { ...e1, data: 'e2' }), { origin: 'local' });
      edgeGroup.close();

      expect(history.getSnapshot().undoCount).toBe(2);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getEdge(e1.id)?.data).toBe('e-remote');
    } finally {
      await host.dispose();
    }
  });

  test('prunes a queued group span ending on a filtered commit so later commits stay outside the group', async () => {
    let commands!: CommandService;
    let historyGroup!: HistoryGroupService;
    let kernel!: KernelService;
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const commandProvider = host.install(commandPlugin);
    let triggered = false;
    const earlierObserver = host.install(
      definePlugin({
        requires: { kernel: kernelService },
        setup(context) {
          context.own(
            context.services.kernel.observeCommits((commit) => {
              if (triggered || commit.changeSet.revision !== 1) return;
              triggered = true;
              const group = historyGroup.begin();
              context.services.kernel.transact(
                (tx) => tx.nodes.add({ id: nodeId('in-group'), type: 'task', position: { x: 1, y: 0 }, data: null }),
                { origin: 'local' },
              );
              context.services.kernel.transact(
                (tx) => tx.nodes.add({ id: nodeId('remote-tail'), type: 'task', position: { x: 2, y: 0 }, data: null }),
                { origin: 'remote' },
              );
              group.close();
              context.services.kernel.transact(
                (tx) => tx.nodes.add({ id: nodeId('after-group'), type: 'task', position: { x: 3, y: 0 }, data: null }),
                { origin: 'local' },
              );
            }),
          );
        },
      }),
    );
    await Promise.all([kernelProvider.whenActive(), commandProvider.whenActive(), earlierObserver.whenActive()]);

    const historyInstallation = host.install(historyPlugin, {
      shouldRecord: (commit) => commit.changeSet.origin !== 'remote',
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
      kernel.transact((tx) =>
        tx.nodes.add({ id: nodeId('trigger'), type: 'task', position: { x: 0, y: 0 }, data: null }),
      );

      // First undo removes only after-group, NOT in-group!
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('after-group'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('in-group'))).toBeDefined();
      expect(kernel.read().query.getNode(nodeId('remote-tail'))).toBeDefined();

      // Second undo removes in-group, keeping remote-tail and trigger.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('in-group'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('remote-tail'))).toBeDefined();
      expect(kernel.read().query.getNode(nodeId('trigger'))).toBeDefined();
    } finally {
      await host.dispose();
    }
  });

  test('rejects non-function shouldRecord with HistoryError INVALID_CONFIG', async () => {
    const host = createPluginHost();
    await Promise.all([host.install(kernelPlugin).whenActive(), host.install(commandPlugin).whenActive()]);
    try {
      for (const invalid of [{ shouldRecord: true }, { shouldRecord: null }, { shouldRecord: 'remote' }]) {
        const installation = host.install(historyPlugin, invalid as never);
        const error = await installation.whenActive().catch((reason: unknown) => reason);
        expect(error).toBeInstanceOf(HistoryError);
        expect(error).toMatchObject({ domain: 'plugin.history', code: 'INVALID_CONFIG' });
        await installation.dispose();
      }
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
