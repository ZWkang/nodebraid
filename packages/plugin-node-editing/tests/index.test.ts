import { describe, expect, test } from 'bun:test';

import { edgeId, nodeId, type CanvasEdge, type CanvasNode } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import {
  historyPlugin,
  historyService,
  redoCommand,
  undoCommand,
  type HistoryService,
} from '@nodebraid/plugin-history';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import {
  createNodeCommand,
  nodeEditingPlugin,
  NodeEditingError,
  updateEdgeDataCommand,
  updateNodeDataCommand,
} from '../src';

async function setup() {
  const host = createPluginHost();
  const dependencies = [host.install(kernelPlugin), host.install(commandPlugin), host.install(historyPlugin)];
  const editing = host.install(nodeEditingPlugin);
  let services: { kernel: KernelService; commands: CommandService; history: HistoryService } | undefined;
  const consumer = host.install(
    definePlugin({
      requires: { kernel: kernelService, commands: commandService, history: historyService },
      setup(context) {
        services = context.services;
      },
    }),
  );
  await Promise.all([...dependencies, editing, consumer].map((installation) => installation.whenActive()));
  if (!services) throw new Error('Expected real Node editing services.');
  return { host, editing, ...services };
}

function node(name = 'one'): CanvasNode {
  return {
    id: nodeId(name),
    type: 'card',
    position: { x: 10, y: 20 },
    size: { width: 140, height: 60 },
    data: { label: name },
  };
}

function edge(
  name = 'flow-1',
  sourceNode = 'one',
  targetNode = 'two',
  data: unknown = { label: name },
  ports = true,
): CanvasEdge {
  return {
    id: edgeId(name),
    type: 'sequence',
    source: ports ? { nodeId: nodeId(sourceNode), portId: 'out' } : { nodeId: nodeId(sourceNode) },
    target: ports ? { nodeId: nodeId(targetNode), portId: 'in' } : { nodeId: nodeId(targetNode) },
    data,
  };
}

describe('@nodebraid/plugin-node-editing', () => {
  test('creates a complete Node and updates only its data with one Undo per commit', async () => {
    const { host, kernel, commands, history } = await setup();
    try {
      const parent = node('parent');
      kernel.transact((transaction) => transaction.nodes.add(parent));
      const input = { ...node(), parentId: parent.id };
      const created = await commands.execute(createNodeCommand, { node: input });
      expect(created.after).toBe(kernel.read());
      expect(created.changeSet.changes).toHaveLength(1);
      expect(history.getSnapshot().canUndo).toBe(true);
      const source = kernel.read().query.getNode(input.id)!;
      expect(source).toEqual(input);
      expect(source.data).toBe(input.data);
      const data = { label: 'Edited' };
      const edited = await commands.execute(updateNodeDataCommand, { expectedNode: source, data });
      expect(edited?.before).toBe(created.after);
      expect(kernel.read().query.getNode(input.id)).toEqual({ ...input, data });
      expect(kernel.read().query.getNode(input.id)?.data).toBe(data);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(input.id)).toEqual(input);
      expect(kernel.read().query.getNode(input.id)?.data).toBe(input.data);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getNode(input.id)).toBeUndefined();
      expect(kernel.read().query.getNode(parent.id)).toEqual(parent);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(input.id)).toEqual(input);
      expect(kernel.read().query.getNode(input.id)?.data).toBe(input.data);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getNode(input.id)).toEqual({ ...input, data });
      expect(kernel.read().query.getNode(input.id)?.data).toBe(data);
    } finally {
      await host.dispose();
    }
  });

  test('keeps a same-data update net zero and accepts evidence across unrelated commits', async () => {
    const { host, kernel, commands, history } = await setup();
    try {
      await commands.execute(createNodeCommand, { node: node() });
      const source = kernel.read().query.getNode(nodeId('one'))!;
      const view = kernel.read(),
        snapshot = history.getSnapshot();
      expect(await commands.execute(updateNodeDataCommand, { expectedNode: source, data: source.data })).toBeNull();
      expect(kernel.read()).toBe(view);
      expect(history.getSnapshot()).toBe(snapshot);
      await commands.execute(createNodeCommand, { node: node('other') });
      await commands.execute(updateNodeDataCommand, { expectedNode: source, data: Symbol('opaque') });
      expect(typeof kernel.read().query.getNode(source.id)?.data).toBe('symbol');
    } finally {
      await host.dispose();
    }
  });

  test.each(['move', 'data', 'recreate', 'undo-redo'] as const)(
    'rejects stale evidence after %s without changing graph or History',
    async (change) => {
      const { host, kernel, commands, history } = await setup();
      try {
        await commands.execute(createNodeCommand, { node: node() });
        const source = kernel.read().query.getNode(nodeId('one'))!;
        if (change === 'undo-redo') {
          await commands.execute(undoCommand, undefined);
          await commands.execute(redoCommand, undefined);
        } else if (change === 'recreate') {
          kernel.transact((tx) => tx.nodes.remove(source.id));
          kernel.transact((tx) => tx.nodes.add(source));
        } else {
          kernel.transact((tx) =>
            tx.nodes.replace(source.id, {
              ...source,
              ...(change === 'move' ? { position: { x: 30, y: 40 } } : { data: {} }),
            }),
          );
        }
        const view = kernel.read(),
          snapshot = history.getSnapshot();
        await expect(commands.execute(updateNodeDataCommand, { expectedNode: source, data: {} })).rejects.toMatchObject(
          { code: 'STALE_NODE' },
        );
        expect(kernel.read()).toBe(view);
        expect(history.getSnapshot()).toBe(snapshot);
      } finally {
        await host.dispose();
      }
    },
  );

  test('preserves original Kernel failures, cancellation and command lifecycle', async () => {
    const { host, editing, kernel, commands, history } = await setup();
    try {
      await commands.execute(createNodeCommand, { node: node() });
      const view = kernel.read(),
        snapshot = history.getSnapshot();
      await expect(commands.execute(createNodeCommand, { node: node() })).rejects.toThrow();
      await expect(
        commands.execute(createNodeCommand, { node: { ...node('bad'), position: { x: NaN, y: 0 } } }),
      ).rejects.toThrow();
      const reason = new Error('cancelled');
      await expect(
        commands.execute(createNodeCommand, { node: node('cancelled') }, { signal: AbortSignal.abort(reason) }),
      ).rejects.toBe(reason);
      expect(kernel.read()).toBe(view);
      expect(history.getSnapshot()).toBe(snapshot);
      await editing.dispose();
      await expect(commands.execute(createNodeCommand, { node: node('disposed') })).rejects.toMatchObject({
        code: 'COMMAND_NOT_FOUND',
      });
    } finally {
      await host.dispose();
    }
  });

  test('reads declared inputs once and keeps accessor failures and opaque data identity', async () => {
    const { host, kernel, commands } = await setup();
    try {
      const value = node();
      let nodeReads = 0;
      await commands.execute(createNodeCommand, {
        get node() {
          nodeReads++;
          return value;
        },
      });
      expect(nodeReads).toBe(1);
      const source = kernel.read().query.getNode(value.id)!;
      let sourceReads = 0,
        dataReads = 0;
      const data = Object.create({ label: 'inherited' });
      const input = Object.create({
        get expectedNode() {
          sourceReads++;
          return source;
        },
        get data() {
          dataReads++;
          return data;
        },
      });
      await commands.execute(updateNodeDataCommand, input);
      expect([sourceReads, dataReads]).toEqual([1, 1]);
      expect(kernel.read().query.getNode(value.id)?.data).toBe(data);
      const failure = new Error('read failed');
      await expect(
        commands.execute(createNodeCommand, {
          get node(): CanvasNode {
            throw failure;
          },
        }),
      ).rejects.toBe(failure);
      await expect(
        commands.execute(updateNodeDataCommand, { expectedNode: { ...source }, data: null }),
      ).rejects.toBeInstanceOf(NodeEditingError);
    } finally {
      await host.dispose();
    }
  });

  test('updates only Edge data while preserving non-data fields, data identity, and one Undo/Redo step', async () => {
    const { host, kernel, commands, history } = await setup();
    try {
      const initialEdge = edge('with-ports', 'one', 'two', { label: 'Initial', tags: ['a'] }, true);
      const plainEdge = edge('without-ports', 'one', 'two', { label: 'Plain' }, false);
      kernel.transact((transaction) => {
        transaction.nodes.add(node('one'));
        transaction.nodes.add(node('two'));
        transaction.edges.add(initialEdge);
        transaction.edges.add(plainEdge);
      });
      const source = kernel.read().query.getEdge(initialEdge.id)!;
      const before = kernel.read();
      const nextData = { label: 'Edited', tags: ['a', 'b'] };
      const edited = await commands.execute(updateEdgeDataCommand, { expectedEdge: source, data: nextData });
      expect(edited?.before).toBe(before);
      expect(edited?.after).toBe(kernel.read());
      expect(edited?.changeSet.commandId).toBe('edge.data.update');
      expect(edited?.changeSet.changes).toHaveLength(1);
      expect(history.getSnapshot().canUndo).toBe(true);
      const committed = kernel.read().query.getEdge(initialEdge.id)!;
      expect(committed).toEqual({ ...source, data: nextData });
      expect(committed.data).toBe(nextData);
      expect(committed.source).toEqual({ nodeId: nodeId('one'), portId: 'out' });
      expect(committed.target).toEqual({ nodeId: nodeId('two'), portId: 'in' });

      const plainSource = kernel.read().query.getEdge(plainEdge.id)!;
      const plainNextData = { label: 'Plain edited' };
      await commands.execute(updateEdgeDataCommand, { expectedEdge: plainSource, data: plainNextData });
      const plainCommitted = kernel.read().query.getEdge(plainEdge.id)!;
      expect(plainCommitted).toEqual({ ...plainSource, data: plainNextData });
      expect('portId' in plainCommitted.source).toBe(false);
      expect('portId' in plainCommitted.target).toBe(false);

      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getEdge(plainEdge.id)?.data).toBe(plainSource.data);
      await commands.execute(undoCommand, undefined);
      expect(kernel.read().query.getEdge(initialEdge.id)).toEqual(source);
      expect(kernel.read().query.getEdge(initialEdge.id)?.data).toBe(source.data);
      await commands.execute(redoCommand, undefined);
      expect(kernel.read().query.getEdge(initialEdge.id)).toEqual({ ...source, data: nextData });
      expect(kernel.read().query.getEdge(initialEdge.id)?.data).toBe(nextData);
    } finally {
      await host.dispose();
    }
  });

  test('keeps Object.is net-zero Edge updates unchanged and accepts evidence across unrelated commits', async () => {
    const { host, kernel, commands, history } = await setup();
    try {
      kernel.transact((transaction) => {
        transaction.nodes.add(node('one'));
        transaction.nodes.add(node('two'));
        transaction.edges.add(edge('flow-1', 'one', 'two', { label: 'Initial' }));
        transaction.edges.add(edge('nan-edge', 'one', 'two', Number.NaN));
        transaction.edges.add(edge('zero-edge', 'one', 'two', 0));
      });
      const source = kernel.read().query.getEdge(edgeId('flow-1'))!;
      const nanSource = kernel.read().query.getEdge(edgeId('nan-edge'))!;
      const view = kernel.read(),
        snapshot = history.getSnapshot();
      expect(await commands.execute(updateEdgeDataCommand, { expectedEdge: source, data: source.data })).toBeNull();
      expect(await commands.execute(updateEdgeDataCommand, { expectedEdge: nanSource, data: Number.NaN })).toBeNull();
      expect(kernel.read()).toBe(view);
      expect(history.getSnapshot()).toBe(snapshot);

      const zeroSource = kernel.read().query.getEdge(edgeId('zero-edge'))!;
      const minusZeroCommit = await commands.execute(updateEdgeDataCommand, { expectedEdge: zeroSource, data: -0 });
      expect(minusZeroCommit).not.toBeNull();
      expect(Object.is(kernel.read().query.getEdge(zeroSource.id)?.data, -0)).toBe(true);

      await commands.execute(createNodeCommand, { node: node('other') });
      const one = kernel.read().query.getNode(nodeId('one'))!;
      kernel.transact((transaction) => {
        transaction.nodes.replace(one.id, { ...one, position: { x: 100, y: 200 } });
        transaction.edges.add(edge('unrelated', 'one', 'other', { label: 'Other' }));
      });
      const opaque = Symbol('opaque-edge-data');
      await commands.execute(updateEdgeDataCommand, { expectedEdge: source, data: opaque });
      expect(kernel.read().query.getEdge(source.id)?.data).toBe(opaque);
    } finally {
      await host.dispose();
    }
  });

  test.each(['data', 'reconnect', 'remove', 'recreate', 'undo-redo', 'clone'] as const)(
    'rejects stale Edge evidence after %s without changing graph or History',
    async (change) => {
      const { host, kernel, commands, history } = await setup();
      try {
        kernel.transact((transaction) => {
          transaction.nodes.add(node('one'));
          transaction.nodes.add(node('two'));
          transaction.nodes.add(node('three'));
        });
        kernel.transact((transaction) => {
          transaction.edges.add(edge('flow-1', 'one', 'two', { label: 'Initial' }));
        });
        const source = kernel.read().query.getEdge(edgeId('flow-1'))!;
        let expectedEdge: CanvasEdge = source;
        if (change === 'undo-redo') {
          await commands.execute(undoCommand, undefined);
          await commands.execute(redoCommand, undefined);
        } else if (change === 'remove') {
          kernel.transact((tx) => tx.edges.remove(source.id));
        } else if (change === 'recreate') {
          kernel.transact((tx) => tx.edges.remove(source.id));
          kernel.transact((tx) => tx.edges.add(source));
        } else if (change === 'reconnect') {
          kernel.transact((tx) =>
            tx.edges.replace(source.id, { ...source, target: { nodeId: nodeId('three'), portId: 'in' } }),
          );
        } else if (change === 'data') {
          kernel.transact((tx) => tx.edges.replace(source.id, { ...source, data: { label: 'Other' } }));
        } else {
          expectedEdge = { ...source };
        }
        const view = kernel.read(),
          snapshot = history.getSnapshot();
        const rejection = commands.execute(updateEdgeDataCommand, { expectedEdge, data: { label: 'Stale' } });
        await expect(rejection).rejects.toBeInstanceOf(NodeEditingError);
        await expect(rejection).rejects.toMatchObject({
          code: 'STALE_EDGE',
          details: { edgeId: source.id },
        });
        expect(kernel.read()).toBe(view);
        expect(history.getSnapshot()).toBe(snapshot);
      } finally {
        await host.dispose();
      }
    },
  );

  test('reads Edge data inputs once, preserves getter failures, AbortSignal, invalid input, and dispose cleanup', async () => {
    const { host, editing, kernel, commands, history } = await setup();
    try {
      kernel.transact((transaction) => {
        transaction.nodes.add(node('one'));
        transaction.nodes.add(node('two'));
        transaction.edges.add(edge('flow-1', 'one', 'two', { label: 'Initial' }));
      });
      const source = kernel.read().query.getEdge(edgeId('flow-1'))!;
      let sourceReads = 0,
        dataReads = 0;
      const data = Object.create({ label: 'inherited' });
      const input = Object.create({
        get expectedEdge() {
          sourceReads++;
          return source;
        },
        get data() {
          dataReads++;
          return data;
        },
      });
      await commands.execute(updateEdgeDataCommand, input);
      expect([sourceReads, dataReads]).toEqual([1, 1]);
      expect(kernel.read().query.getEdge(source.id)?.data).toBe(data);

      const current = kernel.read().query.getEdge(source.id)!;
      const view = kernel.read(),
        snapshot = history.getSnapshot();
      const failure = new Error('edge getter failed');
      await expect(
        commands.execute(updateEdgeDataCommand, {
          get expectedEdge(): CanvasEdge {
            throw failure;
          },
          data: null,
        }),
      ).rejects.toBe(failure);
      await expect(
        commands.execute(updateEdgeDataCommand, {
          expectedEdge: current,
          get data(): unknown {
            throw failure;
          },
        }),
      ).rejects.toBe(failure);

      for (const invalid of [
        null,
        { expectedEdge: null, data: null },
        { expectedEdge: { ...current, id: '' }, data: null },
      ]) {
        await expect(commands.execute(updateEdgeDataCommand, invalid as never)).rejects.toMatchObject({
          code: 'INVALID_INPUT',
        });
      }

      const preAbortReason = new Error('pre-aborted');
      let abortedReads = 0;
      await expect(
        commands.execute(
          updateEdgeDataCommand,
          {
            get expectedEdge(): CanvasEdge {
              abortedReads++;
              return current;
            },
            data: { label: 'never' },
          },
          { signal: AbortSignal.abort(preAbortReason) },
        ),
      ).rejects.toBe(preAbortReason);
      expect(abortedReads).toBe(0);

      const controller = new AbortController();
      const midAbortReason = new Error('aborted during read');
      await expect(
        commands.execute(
          updateEdgeDataCommand,
          {
            expectedEdge: current,
            get data(): unknown {
              controller.abort(midAbortReason);
              return { label: 'aborted' };
            },
          },
          { signal: controller.signal },
        ),
      ).rejects.toBe(midAbortReason);

      expect(kernel.read()).toBe(view);
      expect(history.getSnapshot()).toBe(snapshot);

      await editing.dispose();
      await expect(
        commands.execute(updateEdgeDataCommand, { expectedEdge: current, data: null }),
      ).rejects.toMatchObject({
        code: 'COMMAND_NOT_FOUND',
      });
    } finally {
      await host.dispose();
    }
  });

  test('rolls back createNodeCommand when an input.node getter aborts execution.signal', async () => {
    const { host, kernel, commands, history } = await setup();
    try {
      const beforeView = kernel.read();
      const beforeHistory = history.getSnapshot();
      const controller = new AbortController();
      const abortReason = new Error('abort during input.node read');
      const abortedId = nodeId('aborted-create');

      await expect(
        commands.execute(
          createNodeCommand,
          {
            node: {
              id: abortedId,
              type: 'card',
              position: { x: 10, y: 20 },
              get data() {
                controller.abort(abortReason);
                return { label: 'should-not-commit' };
              },
            },
          },
          { signal: controller.signal },
        ),
      ).rejects.toBe(abortReason);

      expect(kernel.read()).toBe(beforeView);
      expect(kernel.read().query.getNode(abortedId)).toBeUndefined();
      expect(history.getSnapshot()).toBe(beforeHistory);
    } finally {
      await host.dispose();
    }
  });

  test('rejects array, function, and malformed input.node values with NodeEditingError INVALID_INPUT', async () => {
    const { host, kernel, commands, history } = await setup();
    try {
      const beforeView = kernel.read();
      const beforeHistory = history.getSnapshot();
      const sampleNode = node('valid');
      const arrayWithNode = Object.assign([], { node: sampleNode });
      const fnWithNode = Object.assign(() => {}, { node: sampleNode });

      for (const badCreate of [
        null,
        undefined,
        [],
        arrayWithNode,
        () => {},
        fnWithNode,
        {},
        { node: null },
        { node: undefined },
        { node: [] },
        { node: Object.assign([], sampleNode) },
        { node: () => {} },
      ]) {
        const rejection = commands.execute(createNodeCommand, badCreate as never);
        await expect(rejection).rejects.toBeInstanceOf(NodeEditingError);
        await expect(rejection).rejects.toMatchObject({
          domain: 'plugin.node-editing',
          code: 'INVALID_INPUT',
        });
      }

      for (const badUpdateNode of [
        [],
        () => {},
        { expectedNode: [], data: null },
        { expectedNode: () => {}, data: null },
      ]) {
        const rejection = commands.execute(updateNodeDataCommand, badUpdateNode as never);
        await expect(rejection).rejects.toBeInstanceOf(NodeEditingError);
        await expect(rejection).rejects.toMatchObject({
          domain: 'plugin.node-editing',
          code: 'INVALID_INPUT',
        });
      }

      for (const badUpdateEdge of [
        [],
        () => {},
        { expectedEdge: [], data: null },
        { expectedEdge: () => {}, data: null },
      ]) {
        const rejection = commands.execute(updateEdgeDataCommand, badUpdateEdge as never);
        await expect(rejection).rejects.toBeInstanceOf(NodeEditingError);
        await expect(rejection).rejects.toMatchObject({
          domain: 'plugin.node-editing',
          code: 'INVALID_INPUT',
        });
      }

      expect(kernel.read()).toBe(beforeView);
      expect(history.getSnapshot()).toBe(beforeHistory);
    } finally {
      await host.dispose();
    }
  });
});
