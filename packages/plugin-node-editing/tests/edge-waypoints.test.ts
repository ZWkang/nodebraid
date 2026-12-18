import { describe, expect, it } from 'bun:test';
import { edgeId, nodeId } from '@nodebraid/kernel';
import { commandPlugin, commandService, type CommandService } from '@nodebraid/plugin-command';
import { kernelPlugin, kernelService, type KernelService } from '@nodebraid/plugin-kernel';
import { createPluginHost, definePlugin } from '@nodebraid/runtime-cordis';

import { nodeEditingPlugin, updateEdgeDataCommand } from '../src';

describe('plugin-node-editing waypoint preservation', () => {
  it('preserves edge waypoints when updating opaque edge data', async () => {
    const host = createPluginHost();
    const deps = [host.install(kernelPlugin), host.install(commandPlugin), host.install(nodeEditingPlugin)];
    let services: { kernel: KernelService; commands: CommandService } | undefined;
    const consumer = host.install(
      definePlugin({
        requires: { kernel: kernelService, commands: commandService },
        setup(context) {
          services = context.services;
        },
      }),
    );
    await Promise.all([...deps, consumer].map((installation) => installation.whenActive()));
    const { kernel, commands } = services!;

    kernel.transact(({ nodes, edges }) => {
      nodes.add({ id: nodeId('n1'), type: 'task', position: { x: 0, y: 0 }, data: null });
      nodes.add({ id: nodeId('n2'), type: 'task', position: { x: 100, y: 0 }, data: null });
      edges.add({
        id: edgeId('e1'),
        type: 'flow',
        source: { nodeId: nodeId('n1') },
        target: { nodeId: nodeId('n2') },
        waypoints: [{ x: 50, y: 25 }],
        data: { label: 'old' },
      });
    });

    const before = kernel.read().query.getEdge(edgeId('e1'))!;
    await commands.execute(updateEdgeDataCommand, {
      expectedEdge: before,
      data: { label: 'new' },
    });

    const after = kernel.read().query.getEdge(edgeId('e1'))!;
    expect(after.data).toEqual({ label: 'new' });
    expect(after.waypoints).toEqual([{ x: 50, y: 25 }]);

    await host.dispose();
  });
});
