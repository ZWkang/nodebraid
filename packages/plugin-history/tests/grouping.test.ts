import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasNode } from '@nodebraid/kernel';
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
  type HistoryGroupOptions,
  type HistoryGroupService,
  type HistorySavepointService,
  type HistoryService,
} from '../src';

describe('@nodebraid/plugin-history grouping and ChangeSet folding', () => {
  test('folds multiple commits inside a group into a single Undo and Redo step', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const parent: CanvasNode = {
        id: nodeId('parent'),
        type: 'group',
        position: { x: 0, y: 0 },
        size: { width: 200, height: 120 },
        data: { label: 'P' },
      };
      const childInitial: CanvasNode = {
        id: nodeId('child'),
        type: 'task',
        position: { x: 10, y: 10 },
        parentId: parent.id,
        data: { step: 1 },
      };
      const childFinal: CanvasNode = {
        ...childInitial,
        position: { x: 50, y: 60 },
        data: { step: 3 },
      };
      const edge = {
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: parent.id, portId: 'out' },
        target: { nodeId: childInitial.id, portId: 'in' },
        data: { weight: 2 },
      };

      const group = historyGroup.begin();
      try {
        kernel.transact((tx) => {
          tx.nodes.add(parent);
          tx.nodes.add(childInitial);
        });
        kernel.transact((tx) => {
          tx.nodes.replace(childInitial.id, { ...childInitial, position: { x: 30, y: 30 }, data: { step: 2 } });
        });
        kernel.transact((tx) => {
          tx.nodes.replace(childInitial.id, childFinal);
          tx.edges.add(edge);
        });
      } finally {
        group.close();
      }

      expect(kernel.read().snapshot.revision).toBe(3);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });

      const undoCommit = await commands.execute(undoCommand, undefined);
      expect(undoCommit.changeSet.beforeRevision).toBe(3);
      expect(undoCommit.changeSet.revision).toBe(4);
      expect(kernel.read().snapshot.nodes).toEqual([]);
      expect(kernel.read().snapshot.edges).toEqual([]);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 1,
        isDirty: false,
      });

      const redoCommit = await commands.execute(redoCommand, undefined);
      expect(redoCommit.changeSet.beforeRevision).toBe(4);
      expect(redoCommit.changeSet.revision).toBe(5);
      expect(kernel.read().query.getNode(parent.id)).toEqual(parent);
      expect(kernel.read().query.getNode(childInitial.id)).toEqual(childFinal);
      expect(kernel.read().query.getNode(childInitial.id)?.data).toBe(childFinal.data);
      expect(kernel.read().query.getEdge(edge.id)).toEqual(edge);
      expect(kernel.read().query.getEdge(edge.id)?.data).toBe(edge.data);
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
  });

  test('supports nested groups with ref-counting and idempotent handle.close()', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const outer = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'n1', 0));

      const inner = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'n2', 10));
      inner.close();
      // Repeated close on the same inner handle must NOT decrement outer's ref-count.
      inner.close();

      await expect(commands.execute(undoCommand, undefined)).rejects.toMatchObject({ code: 'HISTORY_GROUP_ACTIVE' });
      kernel.transact((tx) => addNode(tx, 'n3', 20));
      outer.close();
      outer.close();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes).toEqual([]);
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 1,
        isDirty: false,
      });

      await commands.execute(redoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('n1'), nodeId('n2'), nodeId('n3')]);
    } finally {
      await host.dispose();
    }
  });

  test('empty group adds no entry and preserves existing undo and redo stacks', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      kernel.transact((tx) => addNode(tx, 'n1', 0));
      kernel.transact((tx) => addNode(tx, 'n2', 10));
      await commands.execute(undoCommand, undefined);
      const before = history.getSnapshot();
      expect(before).toEqual({ canUndo: true, canRedo: true, undoCount: 1, redoCount: 1, isDirty: true });

      const group = historyGroup.begin();
      group.close();

      expect(history.getSnapshot()).toBe(before);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('n2'))).toBeDefined();
    } finally {
      await host.dispose();
    }
  });

  test('drops net-zero folded group entry immediately and restores accurate canUndo', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const group = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'temp', 0));
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });
      kernel.transact((tx) => tx.nodes.remove(nodeId('temp')));
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });
      group.close();

      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });
      await expect(commands.execute(undoCommand, undefined)).rejects.toMatchObject({ code: 'UNDO_EMPTY' });
    } finally {
      await host.dispose();
    }
  });

  test('respects Kernel Object.is equality for opaque data when folding net-zero vs distinct references', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const originalData = { label: 'same' };
      const nanNode: CanvasNode = { id: nodeId('nan-node'), type: 'task', position: { x: 0, y: 0 }, data: Number.NaN };
      const refNode: CanvasNode = {
        id: nodeId('ref-node'),
        type: 'task',
        position: { x: 0, y: 0 },
        data: originalData,
      };
      const zeroNode: CanvasNode = { id: nodeId('zero-node'), type: 'task', position: { x: 0, y: 0 }, data: 0 };
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.nodes.add(nanNode);
        tx.nodes.add(refNode);
        tx.nodes.add(zeroNode);
      });

      // Same reference and NaN -> NaN fold to net-zero and pop immediately.
      const netZeroGroup = historyGroup.begin();
      kernel.transact((tx) => {
        tx.nodes.replace(nanNode.id, { ...nanNode, data: 1 });
        tx.nodes.replace(refNode.id, { ...refNode, data: { label: 'temp' } });
      });
      kernel.transact((tx) => {
        tx.nodes.replace(nanNode.id, { ...nanNode, data: Number.NaN });
        tx.nodes.replace(refNode.id, { ...refNode, data: originalData });
      });
      netZeroGroup.close();
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });

      // Structurally equal but distinct object reference AND +0 -> -0 are NOT equal under Object.is.
      const distinctData = { label: 'same' };
      const nonZeroGroup = historyGroup.begin();
      kernel.transact((tx) => {
        tx.nodes.replace(refNode.id, { ...refNode, data: { label: 'mid' } });
        tx.nodes.replace(zeroNode.id, { ...zeroNode, data: 1 });
      });
      kernel.transact((tx) => {
        tx.nodes.replace(refNode.id, { ...refNode, data: distinctData });
        tx.nodes.replace(zeroNode.id, { ...zeroNode, data: -0 });
      });
      nonZeroGroup.close();
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(refNode.id)?.data).toBe(originalData);
      expect(Object.is(kernel.read().query.getNode(zeroNode.id)?.data, 0)).toBeTrue();

      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(refNode.id)?.data).toBe(distinctData);
      expect(Object.is(kernel.read().query.getNode(zeroNode.id)?.data, -0)).toBeTrue();
    } finally {
      await host.dispose();
    }
  });

  test('preserves grouped -0 to +0 Node geometry and Edge waypoint transitions without breaking Undo', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const id = nodeId('geom');
      const targetId = nodeId('geom-target');
      const eId = edgeId('geom-edge');
      const initial: CanvasNode = {
        id,
        type: 'task',
        position: { x: 5, y: 0 },
        size: { width: 10, height: 10 },
        data: null,
      };
      const initialEdge = {
        id: eId,
        type: 'flow',
        source: { nodeId: id },
        target: { nodeId: targetId },
        waypoints: [{ x: 5, y: 0 }],
        data: null,
      };
      kernel.transact((tx) => {
        tx.nodes.add(initial);
        tx.nodes.add({ id: targetId, type: 'task', position: { x: 100, y: 0 }, data: null });
        tx.edges.add(initialEdge);
      });

      // Entry 1 moves position.x, size.width, and edge waypoint x to -0.
      const negZero: CanvasNode = {
        ...initial,
        position: { x: -0, y: 0 },
        size: { width: -0, height: 10 },
      };
      kernel.transact((tx) => {
        tx.nodes.replace(id, negZero);
        tx.edges.replace(eId, { ...initialEdge, waypoints: [{ x: -0, y: 0 }] });
      });

      // Entry 2 folds through an intermediate move and lands on +0: must NOT collapse as net-zero.
      const group = historyGroup.begin();
      kernel.transact((tx) => {
        tx.nodes.replace(id, { ...initial, position: { x: 20, y: 0 }, size: { width: 30, height: 10 } });
        tx.edges.replace(eId, { ...initialEdge, waypoints: [{ x: 20, y: 0 }] });
      });
      kernel.transact((tx) => {
        tx.nodes.replace(id, { ...initial, position: { x: 0, y: 0 }, size: { width: 0, height: 10 } });
        tx.edges.replace(eId, { ...initialEdge, waypoints: [{ x: 0, y: 0 }] });
      });
      group.close();
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 3,
        redoCount: 0,
        isDirty: true,
      });

      // Undo Entry 2 restores -0, then Undo Entry 1 restores 5 without CHANGE_SET_CONFLICT.
      await commands.execute(undoCommand, undefined);
      expect(Object.is(kernel.read().query.getNode(id)?.position.x, -0)).toBeTrue();
      expect(Object.is(kernel.read().query.getNode(id)?.size?.width, -0)).toBeTrue();
      expect(Object.is(kernel.read().query.getEdge(eId)?.waypoints?.[0]?.x, -0)).toBeTrue();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(id)?.position.x).toBe(5);
      expect(kernel.read().query.getNode(id)?.size?.width).toBe(10);
      expect(kernel.read().query.getEdge(eId)?.waypoints?.[0]?.x).toBe(5);

      await commands.execute(redoCommand, undefined);
      expect(Object.is(kernel.read().query.getNode(id)?.position.x, -0)).toBeTrue();
      expect(Object.is(kernel.read().query.getEdge(eId)?.waypoints?.[0]?.x, -0)).toBeTrue();
      await commands.execute(redoCommand, undefined);
      expect(Object.is(kernel.read().query.getNode(id)?.position.x, 0)).toBeTrue();
      expect(Object.is(kernel.read().query.getNode(id)?.size?.width, 0)).toBeTrue();
      expect(Object.is(kernel.read().query.getEdge(eId)?.waypoints?.[0]?.x, 0)).toBeTrue();
    } finally {
      await host.dispose();
    }
  });

  test('folds remove-then-readd on an existing node into a minimal replace without losing prior entry', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const v1: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: 'v1' };
      const v2: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 10, y: 20 }, data: 'v2' };
      kernel.transact((tx) => tx.nodes.add(v1));

      const group = historyGroup.begin();
      kernel.transact((tx) => tx.nodes.remove(v1.id));
      kernel.transact((tx) => tx.nodes.add(v2));
      group.close();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(v1.id)).toEqual(v1);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(v1.id)).toBeUndefined();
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

  test('continues recording cleanly in the same group after an intermediate net-zero collapse', async () => {
    const { commands, historyGroup, host, kernel } = await activateHistory();
    try {
      kernel.transact((tx) => addNode(tx, 'before-group', 0));

      const group = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'transient', 10));
      kernel.transact((tx) => tx.nodes.remove(nodeId('transient')));
      kernel.transact((tx) => addNode(tx, 'kept', 20));
      kernel.transact((tx) =>
        tx.nodes.replace(nodeId('kept'), { id: nodeId('kept'), type: 'task', position: { x: 40, y: 0 }, data: null }),
      );
      group.close();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('kept'))).toBeUndefined();
      expect(kernel.read().query.getNode(nodeId('before-group'))).toBeDefined();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('before-group'))).toBeUndefined();
    } finally {
      await host.dispose();
    }
  });

  test('rejects undo, redo, and establishHistoryBaseline with HISTORY_GROUP_ACTIVE while a group is open', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      kernel.transact((tx) => addNode(tx, 'n1', 0));
      kernel.transact((tx) => addNode(tx, 'n2', 10));
      await commands.execute(undoCommand, undefined);
      const beforeGroupRevision = kernel.read().snapshot.revision;
      const beforeGroupSnapshot = history.getSnapshot();

      const group = historyGroup.begin();
      try {
        for (const attempt of [
          () => commands.execute(undoCommand, undefined),
          () => commands.execute(redoCommand, undefined),
          () => commands.execute(establishHistoryBaselineCommand, () => {}),
        ]) {
          const error = await attempt().catch((reason: unknown) => reason);
          expect(error).toBeInstanceOf(HistoryError);
          expect(error).toMatchObject({ domain: 'plugin.history', code: 'HISTORY_GROUP_ACTIVE' });
        }
        expect(kernel.read().snapshot.revision).toBe(beforeGroupRevision);
        expect(history.getSnapshot()).toBe(beforeGroupSnapshot);
      } finally {
        group.close();
      }

      // Commands succeed again once the group closes.
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(nodeId('n2'))).toBeDefined();
    } finally {
      await host.dispose();
    }
  });

  test('counts a multi-commit group as one entry toward maxEntries', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory({ maxEntries: 2 });
    try {
      kernel.transact((tx) => addNode(tx, 'e1', 0));

      const group = historyGroup.begin();
      kernel.transact((tx) => addNode(tx, 'g1', 10));
      kernel.transact((tx) => addNode(tx, 'g2', 20));
      kernel.transact((tx) => addNode(tx, 'g3', 30));
      group.close();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('e1')]);
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: true,
        undoCount: 1,
        redoCount: 1,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes).toEqual([]);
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

  test('disposes old historyGroupService on Activation loss while old group.close() remains a safe no-op', async () => {
    const groups: HistoryGroupService[] = [];
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const firstCommandProvider = host.install(commandPlugin);
    const historyInstallation = host.install(historyPlugin);
    const consumer = host.install(
      definePlugin({
        requires: { historyGroup: historyGroupService },
        setup(context) {
          groups.push(context.services.historyGroup);
        },
      }),
    );

    try {
      await Promise.all([
        kernelProvider.whenActive(),
        firstCommandProvider.whenActive(),
        historyInstallation.whenActive(),
        consumer.whenActive(),
      ]);

      const oldGroupService = groups[0]!;
      const openHandle = oldGroupService.begin();

      await firstCommandProvider.dispose();
      expect(() => oldGroupService.begin()).toThrow(HistoryError);
      expect(() => oldGroupService.seal()).toThrow(HistoryError);
      expect(() => openHandle.close()).not.toThrow();

      const secondCommandProvider = host.install(commandPlugin);
      await Promise.all([secondCommandProvider.whenActive(), historyInstallation.whenActive(), consumer.whenActive()]);
      const newGroupService = groups[1]!;
      expect(newGroupService).not.toBe(oldGroupService);

      // Closing old handle after reactivation must not touch the new Activation.
      const newHandle = newGroupService.begin();
      openHandle.close();
      newHandle.close();
    } finally {
      await host.dispose();
    }
  });

  test('folds edge portId, data (Object.is), add-remove net-zero, and remove-readd inside a group', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      const n1: CanvasNode = { id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null };
      const n2: CanvasNode = { id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null };
      const sharedData = { weight: 1 };
      const baseEdge = {
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: n1.id, portId: 'out-a' },
        target: { nodeId: n2.id, portId: 'in-a' },
        data: sharedData,
      };
      const nanEdge = {
        id: edgeId('e-nan'),
        type: 'flow',
        source: { nodeId: n1.id },
        target: { nodeId: n2.id },
        data: Number.NaN,
      };
      const zeroEdge = {
        id: edgeId('e-zero'),
        type: 'flow',
        source: { nodeId: n1.id },
        target: { nodeId: n2.id },
        data: 0,
      };
      await commands.execute(establishHistoryBaselineCommand, (tx) => {
        tx.nodes.add(n1);
        tx.nodes.add(n2);
        tx.edges.add(baseEdge);
        tx.edges.add(nanEdge);
        tx.edges.add(zeroEdge);
      });

      // Net-zero edge folding: add+update+remove transient edge, portId change+revert, Object.is same ref & NaN.
      const netZeroGroup = historyGroup.begin();
      kernel.transact((tx) => {
        tx.edges.add({
          id: edgeId('e-temp'),
          type: 'flow',
          source: { nodeId: n1.id },
          target: { nodeId: n2.id },
          data: 1,
        });
        tx.edges.replace(baseEdge.id, { ...baseEdge, source: { nodeId: n1.id, portId: 'out-b' }, data: { weight: 2 } });
        tx.edges.replace(nanEdge.id, { ...nanEdge, data: 42 });
      });
      kernel.transact((tx) => {
        tx.edges.replace(edgeId('e-temp'), {
          id: edgeId('e-temp'),
          type: 'flow',
          source: { nodeId: n1.id },
          target: { nodeId: n2.id },
          data: 2,
        });
      });
      kernel.transact((tx) => {
        tx.edges.remove(edgeId('e-temp'));
        tx.edges.replace(baseEdge.id, baseEdge);
        tx.edges.replace(nanEdge.id, { ...nanEdge, data: Number.NaN });
      });
      netZeroGroup.close();
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: false,
        undoCount: 0,
        redoCount: 0,
        isDirty: false,
      });

      // Non-zero edge folding: remove+readd with changed portId + distinct object data, plus +0 -> -0 on zeroEdge.
      const distinctData = { weight: 1 };
      const updatedEdge = {
        ...baseEdge,
        target: { nodeId: n2.id, portId: 'in-b' },
        data: distinctData,
      };
      const updateGroup = historyGroup.begin();
      kernel.transact((tx) => {
        tx.edges.remove(baseEdge.id);
        tx.edges.replace(zeroEdge.id, { ...zeroEdge, data: 1 });
      });
      kernel.transact((tx) => {
        tx.edges.add(updatedEdge);
        tx.edges.replace(zeroEdge.id, { ...zeroEdge, data: -0 });
      });
      updateGroup.close();
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: true,
      });

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getEdge(baseEdge.id)).toEqual(baseEdge);
      expect(kernel.read().query.getEdge(baseEdge.id)?.data).toBe(sharedData);
      expect(Object.is(kernel.read().query.getEdge(zeroEdge.id)?.data, 0)).toBeTrue();
      expect(history.getSnapshot()).toEqual({
        canUndo: false,
        canRedo: true,
        undoCount: 0,
        redoCount: 1,
        isDirty: false,
      });

      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getEdge(baseEdge.id)).toEqual(updatedEdge);
      expect(kernel.read().query.getEdge(baseEdge.id)?.data).toBe(distinctData);
      expect(Object.is(kernel.read().query.getEdge(zeroEdge.id)?.data, -0)).toBeTrue();
    } finally {
      await host.dispose();
    }
  });

  test('preserves queued reentrant groups opened and closed inside history.subscribe()', async () => {
    const { commands, history, historyGroup, host, kernel } = await activateHistory();
    try {
      let triggered = false;
      history.subscribe(() => {
        if (triggered) return;
        triggered = true;
        const g1 = historyGroup.begin();
        kernel.transact((tx) => addNode(tx, 'g1-a', 10));
        kernel.transact((tx) => addNode(tx, 'g1-b', 20));
        g1.close();

        const g2 = historyGroup.begin();
        kernel.transact((tx) => addNode(tx, 'g2-a', 30));
        kernel.transact((tx) => addNode(tx, 'g2-b', 40));
        g2.close();
      });

      kernel.transact((tx) => addNode(tx, 'trigger', 0));

      // Undo g2 (g2-a + g2-b) as one step.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([
        nodeId('g1-a'),
        nodeId('g1-b'),
        nodeId('trigger'),
      ]);

      // Undo g1 (g1-a + g1-b) as one step.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('trigger')]);

      // Undo trigger.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('does not pull an earlier unobserved commit into a group opened by an earlier Kernel observer', async () => {
    let commands!: CommandService;
    let historyGroup!: HistoryGroupService;
    let kernel!: KernelService;
    let triggered = false;
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const commandProvider = host.install(commandPlugin);
    const earlierObserver = host.install(
      definePlugin({
        requires: { kernel: kernelService },
        setup(context) {
          context.own(
            context.services.kernel.observeCommits((commit) => {
              if (triggered || commit.changeSet.revision !== 1) return;
              triggered = true;
              const group = historyGroup.begin();
              context.services.kernel.transact((tx) => addNode(tx, 'grouped-1', 10));
              context.services.kernel.transact((tx) => addNode(tx, 'grouped-2', 20));
              group.close();
            }),
          );
        },
      }),
    );
    await Promise.all([kernelProvider.whenActive(), commandProvider.whenActive(), earlierObserver.whenActive()]);

    const historyInstallation = host.install(historyPlugin);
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
      kernel.transact((tx) => addNode(tx, 'pre-group', 0));

      // First Undo removes only the grouped commits (grouped-1 + grouped-2), leaving pre-group intact.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('pre-group')]);

      // Second Undo removes pre-group.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('keeps an earlier unobserved commit outside a group that remains open after observer dispatch', async () => {
    let commands!: CommandService;
    let historyGroup!: HistoryGroupService;
    let kernel!: KernelService;
    let openHandle: { close(): void } | undefined;
    const host = createPluginHost();
    const kernelProvider = host.install(kernelPlugin);
    const commandProvider = host.install(commandPlugin);
    const earlierObserver = host.install(
      definePlugin({
        requires: { kernel: kernelService },
        setup(context) {
          context.own(
            context.services.kernel.observeCommits((commit) => {
              if (openHandle || commit.changeSet.revision !== 1) return;
              openHandle = historyGroup.begin();
              context.services.kernel.transact((tx) => addNode(tx, 'inside-queued', 10));
            }),
          );
        },
      }),
    );
    await Promise.all([kernelProvider.whenActive(), commandProvider.whenActive(), earlierObserver.whenActive()]);

    const historyInstallation = host.install(historyPlugin);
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
      kernel.transact((tx) => addNode(tx, 'outside-before', 0));
      kernel.transact((tx) => addNode(tx, 'inside-after', 20));
      openHandle!.close();

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes.map((node) => node.id)).toEqual([nodeId('outside-before')]);

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().snapshot.nodes).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  test('begin({ mergeRevision }) folds chained commits without holding an open group and honors seal, savepoints, external commits, and net-zero', async () => {
    const { commands, history, historyGroup, historySavepoint, host, kernel } = await activateHistory();
    try {
      const target = nodeId('target');
      const other = nodeId('other');
      kernel.transact((tx) => {
        tx.nodes.add({ id: target, type: 'task', position: { x: 0, y: 0 }, data: null });
        tx.nodes.add({ id: other, type: 'task', position: { x: 100, y: 0 }, data: null });
      });
      historySavepoint.markSaved();
      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 1,
        redoCount: 0,
        isDirty: false,
      });

      // Invalid mergeRevision options reject cleanly without raising activeGroupDepth.
      expect(() => historyGroup.begin(null as unknown as HistoryGroupOptions)).toThrow(HistoryError);
      expect(() => historyGroup.begin({ mergeRevision: -1 })).toThrow(HistoryError);
      expect(() => historyGroup.begin({ mergeRevision: 1.5 })).toThrow(HistoryError);
      expect(() => historyGroup.begin({ mergeRevision: 1, extra: true } as unknown as HistoryGroupOptions)).toThrow(
        HistoryError,
      );

      // Step 1 starts a new unsealed entry after the savepoint.
      const commit1 = kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 8, y: 0 } });
      })!;
      expect(history.getSnapshot().undoCount).toBe(2);

      // Step 2 and Step 3 fold into Step 1 via scoped begin({ mergeRevision }) and close immediately.
      const g2 = historyGroup.begin({ mergeRevision: commit1.changeSet.revision });
      const commit2 = kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 16, y: 0 } });
      })!;
      g2.close();

      const g3 = historyGroup.begin({ mergeRevision: commit2.changeSet.revision });
      const commit3 = kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 24, y: 0 } });
      })!;
      g3.close();

      expect(history.getSnapshot()).toEqual({
        canUndo: true,
        canRedo: false,
        undoCount: 2,
        redoCount: 0,
        isDirty: true,
      });

      // Undo works immediately (no open group lock) and reverts all 3 steps in one entry.
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(target)?.position).toEqual({ x: 0, y: 0 });
      expect(history.getSnapshot().isDirty).toBe(false);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(target)?.position).toEqual({ x: 24, y: 0 });

      // Redo sealed the replayed entry, so passing commit3.revision starts a fresh entry.
      const g4 = historyGroup.begin({ mergeRevision: commit3.changeSet.revision });
      const commit4 = kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 32, y: 0 } });
      })!;
      g4.close();
      expect(history.getSnapshot().undoCount).toBe(3);

      // External commit is NOT absorbed because no group is open, and prevents stale mergeRevision from folding into it.
      kernel.transact((tx) => {
        const node = tx.query.getNode(other)!;
        tx.nodes.replace(other, { ...node, data: 'external' });
      });
      expect(history.getSnapshot().undoCount).toBe(4);
      const g5 = historyGroup.begin({ mergeRevision: commit4.changeSet.revision });
      const commit5 = kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 40, y: 0 } });
      })!;
      g5.close();
      expect(history.getSnapshot().undoCount).toBe(5);

      // Explicit seal() prevents continuation on the matching revision.
      historyGroup.seal();
      const g6 = historyGroup.begin({ mergeRevision: commit5.changeSet.revision });
      const commit6 = kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 48, y: 0 } });
      })!;
      g6.close();
      expect(history.getSnapshot().undoCount).toBe(6);

      // Net-zero continuation pops the top entry cleanly.
      const g7 = historyGroup.begin({ mergeRevision: commit6.changeSet.revision });
      kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 40, y: 0 } });
      });
      g7.close();
      expect(history.getSnapshot().undoCount).toBe(5);

      // Savepoint seals the top entry so mergeRevision does not fold into a saved entry.
      historySavepoint.markSaved();
      const savedRevision = kernel.read().snapshot.revision;
      const g8 = historyGroup.begin({ mergeRevision: savedRevision });
      kernel.transact((tx) => {
        const node = tx.query.getNode(target)!;
        tx.nodes.replace(target, { ...node, position: { x: 48, y: 0 } });
      });
      g8.close();
      expect(history.getSnapshot().undoCount).toBe(6);
      expect(history.getSnapshot().isDirty).toBe(true);
      await commands.execute(undoCommand, undefined);
      expect(history.getSnapshot().isDirty).toBe(false);
    } finally {
      await host.dispose();
    }
  });
});

function addNode(
  transaction: Parameters<KernelService['transact']>[0] extends (tx: infer T) => void ? T : never,
  id: string,
  x: number,
): void {
  transaction.nodes.add({ id: nodeId(id), type: 'task', position: { x, y: 0 }, data: null });
}

async function activateHistory(config?: HistoryConfig) {
  let commands!: CommandService;
  let history!: HistoryService;
  let historyGroup!: HistoryGroupService;
  let historySavepoint!: HistorySavepointService;
  let kernel!: KernelService;
  const host = createPluginHost();
  const consumer = definePlugin({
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
  });
  const installations = [
    host.install(kernelPlugin),
    host.install(commandPlugin),
    config === undefined ? host.install(historyPlugin) : host.install(historyPlugin, config),
    host.install(consumer),
  ];
  await Promise.all(installations.map((installation) => installation.whenActive()));
  return { commands, history, historyGroup, historySavepoint, host, kernel };
}
