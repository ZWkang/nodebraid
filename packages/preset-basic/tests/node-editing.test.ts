import { expect, test } from 'bun:test';

import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandService, type CommandService } from '@nodebraid/plugin-command';
import { redoCommand, undoCommand } from '@nodebraid/plugin-history';
import { nodePlacementService, type NodePlacementService } from '@nodebraid/plugin-interaction';
import { kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createNodeCommand, updateEdgeDataCommand, updateNodeDataCommand } from '@nodebraid/plugin-node-editing';
import { sessionService, type SessionService } from '@nodebraid/plugin-session';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { createBasicCanvasPlugin } from '../src';
import { TestCanvasRenderer } from './test-renderer';

test('Basic readiness includes Node and Edge data editing Commands and one-shot placement', async () => {
  const host = createPluginHost();
  const composition = host.install(
    createBasicCanvasPlugin(() => new TestCanvasRenderer()),
    undefined,
  );
  let services:
    | {
        commands: CommandService;
        kernel: KernelService;
        placement: NodePlacementService;
        session: SessionService;
      }
    | undefined;
  const consumer = host.install(
    definePlugin({
      requires: {
        commands: commandService,
        kernel: kernelService,
        placement: nodePlacementService,
        session: sessionService,
      },
      setup(context) {
        services = context.services;
      },
    }),
  );
  try {
    await Promise.all([composition.whenActive(), consumer.whenActive()]);
    if (!services) throw new Error('Expected Basic Canvas services.');
    const { kernel, commands, placement, session } = services;
    await commands.execute(createNodeCommand, {
      node: {
        id: nodeId('created'),
        type: 'card',
        position: { x: 0, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      },
    });
    const expectedNode = kernel.read().query.getNode(nodeId('created'))!;
    await commands.execute(updateNodeDataCommand, { expectedNode, data: 'edited' });
    expect(kernel.read().query.getNode(expectedNode.id)?.data).toBe('edited');

    await commands.execute(createNodeCommand, {
      node: {
        id: nodeId('target'),
        type: 'card',
        position: { x: 200, y: 0 },
        size: { width: 100, height: 50 },
        data: null,
      },
    });
    const flowEdgeId = edgeId('created-to-target');
    kernel.transact((transaction) => {
      transaction.edges.add({
        id: flowEdgeId,
        type: 'sequence',
        source: { nodeId: nodeId('created'), portId: 'out' },
        target: { nodeId: nodeId('target'), portId: 'in' },
        data: { label: 'initial' },
      });
    });
    session.setSelection({ nodeIds: [nodeId('created')], edgeIds: [] });
    const selectionBefore = session.getSnapshot().selection;
    const expectedEdge = kernel.read().query.getEdge(flowEdgeId)!;
    const nextEdgeData = { label: 'edited-edge' };
    const edgeCommit = await commands.execute(updateEdgeDataCommand, { expectedEdge, data: nextEdgeData });
    expect(edgeCommit).not.toBeNull();
    expect(kernel.read().query.getEdge(flowEdgeId)?.data).toBe(nextEdgeData);
    expect(session.getSnapshot().selection).toEqual(selectionBefore);
    await commands.execute(undoCommand, undefined);
    expect(kernel.read().query.getEdge(flowEdgeId)?.data).toBe(expectedEdge.data);
    await commands.execute(redoCommand, undefined);
    expect(kernel.read().query.getEdge(flowEdgeId)?.data).toBe(nextEdgeData);

    const request = placement.begin(() => {
      throw new Error('Cancelled materializer must not run.');
    });
    request.cancel();
    expect(await request.result).toEqual({ type: 'cancelled' });
  } finally {
    await host.dispose();
  }
});
